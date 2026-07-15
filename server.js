require("dotenv").config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { parse } = require("csv-parse/sync");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const rateLimit = require("express-rate-limit");

// ==========================================
// ⚙️ INITIALIZATIONS & CONFIG (SAFE WRAPPER)
// ==========================================

let pdfExtract;
try {
  const PDFExtractModule = require("pdf.js-extract");
  let PDFExtractConstructor;

  if (typeof PDFExtractModule === 'function') {
    PDFExtractConstructor = PDFExtractModule;
  } else if (PDFExtractModule && typeof PDFExtractModule.PDFExtract === 'function') {
    PDFExtractConstructor = PDFExtractModule.PDFExtract;
  } else if (PDFExtractModule && PDFExtractModule.default && typeof PDFExtractModule.default.PDFExtract === 'function') {
    PDFExtractConstructor = PDFExtractModule.default.PDFExtract;
  } else if (PDFExtractModule && typeof PDFExtractModule.default === 'function') {
    PDFExtractConstructor = PDFExtractModule.default;
  } else {
    throw new Error("No valid constructor found in pdf.js-extract.");
  }

  pdfExtract = new PDFExtractConstructor();
  console.log("✅ SUCCESS: PDF Extract module loaded successfully!");
} catch (err) {
  console.warn("\n⚠️ WARNING: pdf.js-extract failed to initialize.");
  console.warn(`Reason: ${err.message}`);
  console.warn("The AIS vs Bank PDF Reconciliation feature will be unavailable, but all other features (Stocks, Chat, CSV, Tax) will work perfectly!\n");

  // Fallback Mock to keep the server running smoothly
  pdfExtract = {
    extractBuffer: async () => {
      throw new Error("PDF Reconciliation is currently unavailable due to a module compatibility issue on Node v24+.");
    }
  };
}

// Ensure fetch works natively in all Node versions
const fetch = (...args) =>
  import("node-fetch").then(({ default: fetch }) => fetch(...args));

// FAIL-SAFE: CHECK FOR API KEY
if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === "undefined") {
  console.error("\n❌ ERROR: Gemini API Key is missing!");
  console.error("Make sure your file is named exactly '.env' inside the root folder.");
  process.exit(1);
} else {
  console.log("✅ SUCCESS: Gemini API Key found!");
}

const app = express();

// ==========================================
// 🛡️ MIDDLEWARE & RATE LIMITING
// ==========================================
app.use(cors());
app.use(express.json({ limit: "10mb" })); // Increased limit for JSON payloads
app.use(express.static("."));             // Serve HTML/JS from the same directory

const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 120,                // limit each IP to 120 requests per minute
  message: { error: "Too many requests, please try again later." }
});
app.use("/api/market/", apiLimiter);

// ==========================================
// 🤖 CORE AI & FILE UPLOAD ENGINE SETUP
// ==========================================
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
  fileFilter: (req, file, cb) => {
    if (!file.originalname.match(/\.(csv|pdf)$/i)) {
      return cb(new Error("Only CSV and PDF files are allowed"));
    }
    cb(null, true);
  },
});

// ==========================================
// 📈 MARKET DATA SERVICE (Advanced Cache & Fetch)
// ==========================================
// ==========================================
// 📈 PRODUCTION-GRADE DYNAMIC MARKET ENGINE
// ==========================================

class MarketDataService {
  constructor() {
    this.cache = new Map();
    this.CACHE_TTL = 15 * 60 * 1000;  // 15 mins for quotes
    this.SEARCH_TTL = 60 * 60 * 1000; // 1 hour for search queries
  }

  _getCache(key) {
    const item = this.cache.get(key);
    if (item && Date.now() - item.ts < item.ttl) return item.data;
    if (item) this.cache.delete(key);
    return null;
  }

  _setCache(key, data, ttl) {
    this.cache.set(key, { data, ts: Date.now(), ttl });
  }

  async _fetchWithRetry(url, options, retries = 2) {
    for (let i = 0; i <= retries; i++) {
      try {
        const response = await fetch(url, options);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      } catch (err) {
        if (i === retries) throw err;
        await new Promise(r => setTimeout(r, 500 * (i + 1)));
      }
    }
  }

  // 🌟 DYNAMIC DISCOVERY: Fetches real-time trending tickers across the Indian market
  async getTrendingStocks() {
    const cacheKey = "market_trending_india";
    const cached = this._getCache(cacheKey);
    if (cached) return cached;

    try {
      // 1. Hit the live trending feed for the India region (.NS / .BO)
      const trendingUrl = "https://query1.finance.yahoo.com/v1/finance/trending/IN";
      const trendingData = await this._fetchWithRetry(trendingUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
      const symbols = (trendingData?.finance?.result?.[0]?.quotes || [])
        .map(q => q.symbol)
        .filter(sym => sym && (sym.endsWith(".NS") || sym.endsWith(".BO")));

      if (!symbols.length) return [];

      // 2. Fetch rich profile metadata (Names, Full Exchange mappings) in a single batch request
      const quoteUrl = `https://query1.finance.yahoo.com/v7/finance/quote?symbols=${encodeURIComponent(symbols.join(","))}`;
      const quoteData = await this._fetchWithRetry(quoteUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
      
      const results = (quoteData?.quoteResponse?.result || []).map(q => ({
        symbol: q.symbol.replace(".NS", "").replace(".BO", ""),
        rawSymbol: q.symbol,
        name: q.longName || q.shortName || q.symbol,
        sector: "Trending Asset",
        exch: q.fullExchangeName || "NSE"
      }));

      // Cache live trending metrics for 30 minutes to reduce API latency
      this._setCache(cacheKey, results, 30 * 60 * 1000);
      return results;
    } catch (error) {
      console.error("[MarketDataService] Dynamic Trending Error:", error);
      return []; 
    }
  }

  // 🔍 Fully Maxed Stock Search Engine
  async search(query) {
    // 💡 LIVE DISCOVERY: If empty, go fetch live trending equities dynamically!
    if (!query || query.trim() === "") {
      return await this.getTrendingStocks();
    }

    const cleanQuery = query.toLowerCase().trim();
    const cacheKey = `search_${cleanQuery}`;
    const cached = this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(cleanQuery)}&quotesCount=50&country=India`;
      const data = await this._fetchWithRetry(url, { headers: { "User-Agent": "Mozilla/5.0" } });

      const results = (data.quotes || [])
        .filter(q => q.quoteType === "EQUITY" || q.quoteType === "ETF")
        .map(q => ({
          symbol: q.symbol.replace(".NS", "").replace(".BO", ""),
          rawSymbol: q.symbol,
          name: q.shortname || q.longname || q.symbol,
          sector: q.industry || (q.quoteType === "ETF" ? "Exchange Traded Fund" : "Equities"),
          exch: q.exchDisp || q.exch || "NSE"
        }))
        .filter(q => {
          const ex = q.exch.toLowerCase();
          return ex.includes("nse") || 
                 ex.includes("bse") || 
                 ex.includes("national stock") || 
                 ex.includes("bombay") ||
                 q.rawSymbol.endsWith(".NS") ||
                 q.rawSymbol.endsWith(".BO");
        });

      this._setCache(cacheKey, results, this.SEARCH_TTL);
      return results;
    } catch (error) {
      console.error("[MarketDataService] Search Error:", error);
      return [];
    }
  }

  // 2. Company Profile & Live Quotes
  async getQuoteAndProfile(symbol) {
    const cacheKey = `quote_${symbol.toUpperCase()}`;
    const cached = this._getCache(cacheKey);
    if (cached) return cached;

    try {
      const yahooSymbol = symbol.includes(".") ? symbol.toUpperCase() : `${symbol.toUpperCase()}.NS`;
      const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${yahooSymbol}?modules=price,assetProfile,summaryDetail`;
      
      const data = await this._fetchWithRetry(url, { headers: { "User-Agent": "Mozilla/5.0" } });
      const result = data?.quoteSummary?.result?.[0];

      if (!result) throw new Error("Symbol not found");

      const profile = {
        symbol: symbol.toUpperCase(),
        name: result.price?.shortName || symbol,
        price: result.price?.regularMarketPrice?.raw || 0,
        sector: result.assetProfile?.sector || "Market Asset",
        beta: result.summaryDetail?.beta?.raw || 1.0,
        isLive: true
      };

      this._setCache(cacheKey, profile, this.CACHE_TTL);
      return profile;
    } catch (error) {
      try {
        const yahooSymbol = `${symbol.toUpperCase()}.BO`;
        const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${yahooSymbol}?modules=price,assetProfile,summaryDetail`;
        const data = await this._fetchWithRetry(url, { headers: { "User-Agent": "Mozilla/5.0" } });
        const result = data?.quoteSummary?.result?.[0];
        
        const profile = {
          symbol: symbol.toUpperCase(),
          name: result.price?.shortName || symbol,
          price: result.price?.regularMarketPrice?.raw || 0,
          sector: result.assetProfile?.sector || "Market Asset",
          beta: result.summaryDetail?.beta?.raw || 1.0,
          isLive: true
        };
        
        this._setCache(cacheKey, profile, this.CACHE_TTL);
        return profile;
      } catch (nestedErr) {
        console.error(`[MarketDataService] Quote Exhaustion for ${symbol}:`, error.message);
        throw error;
      }
    }
  }
}

const marketData = new MarketDataService();

// ==========================================
// 🛣️ MARKET DATA ROUTES
// ==========================================
app.get("/api/market/search", async (req, res) => {
  const query = req.query.q;
  if (!query) return res.json({ results: [] });
  const results = await marketData.search(query);
  res.json({ results });
});

app.get("/api/market/quote/:symbol", async (req, res) => {
  try {
    const data = await marketData.getQuoteAndProfile(req.params.symbol);
    res.json(data);
  } catch (err) {
    res.status(404).json({ error: "Failed to fetch market data" });
  }
});

// Legacy backward-compatibility mapping
app.get("/price/:symbol", async (req, res) => {
  try {
    const data = await marketData.getQuoteAndProfile(req.params.symbol);
    res.json({ price: data.price, isLive: data.isLive });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch price" });
  }
});

// ==========================================
// 🤖 AI DASHBOARD ASSISTANT CHAT ROUTE
// ==========================================
app.post("/ai", async (req, res) => {
  try {
    const { message, context } = req.body;
    if (!message) return res.status(400).json({ reply: "Message is required" });

    const systemPrompt = `
You are a friendly, intelligent, and human-like AI assistant integrated into an investment dashboard.
You can handle normal chat and investment analysis.
PORTFOLIO DATA: ${context && context.hasData ? JSON.stringify(context, null, 2) : "No portfolio data provided."}`;

    const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash", systemInstruction: systemPrompt });
    const result = await model.generateContent(message);
    res.json({ reply: result?.response?.text() || "No response generated" });
  } catch (error) {
    console.error("Gemini AI Error:", error.message || error);
    res.status(500).json({ reply: "I'm having trouble connecting right now. Please try again." });
  }
});

// ==========================================
// 📊 PLANNER ANALYSIS & TAX AUDIT ROUTES
// ==========================================

// ── 1. CSV Transaction File Upload ──
app.post("/api/upload-csv", upload.single("csv"), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No CSV file uploaded" });

    const raw = req.file.buffer.toString("utf-8");
    const records = parse(raw, { columns: true, skip_empty_lines: true, trim: true });

    const transactions = records.map((row, i) => {
      const keys = Object.keys(row).map((k) => k.toLowerCase());
      const get = (candidates) => {
        for (const c of candidates) {
          const k = keys.find((k) => k.includes(c));
          if (k) return row[Object.keys(row)[keys.indexOf(k)]] || "";
        }
        return "";
      };

      const debit = parseFloat((get(["debit", "withdrawal", "dr"]) || "0").replace(/[,₹]/g, "")) || 0;
      const credit = parseFloat((get(["credit", "deposit", "cr"]) || "0").replace(/[,₹]/g, "")) || 0;
      const bal = parseFloat((get(["balance"]) || "0").replace(/[,₹]/g, "")) || 0;
      const desc = get(["description", "narration", "particulars", "remarks"]);
      const date = get(["date", "txn date", "transaction date"]);

      return {
        id: i + 1, date, desc, debit, credit, balance: bal, category: autoCategory(desc),
      };
    });

    const summary = buildSummary(transactions);
    res.json({ transactions, summary });
  } catch (err) {
    console.error("CSV parse error:", err);
    res.status(400).json({ error: err.message });
  }
});

// ── 2. Custom Tax Insights Engine ──
app.post("/api/tax-insights", async (req, res) => {
  try {
    const { summary } = req.body;
    if (!summary) return res.status(400).json({ error: "summary required" });

    const prompt = buildTaxPrompt(summary);
    const raw = await callGemini(prompt);
    res.json(safeParse(raw, { insights: extractInsightsFromText(raw) }));
  } catch (err) {
    res.status(500).json({ error: "Gemini API error", details: err.message });
  }
});

// ── 3. Investment Suggestions Engine ──
app.post("/api/investment-suggestions", async (req, res) => {
  try {
    const { summary } = req.body;
    if (!summary) return res.status(400).json({ error: "summary required" });

    const prompt = buildInvestPrompt(summary);
    const raw = await callGemini(prompt);
    res.json(safeParse(raw, { recommendations: extractRecsFromText(raw) }));
  } catch (err) {
    res.status(500).json({ error: "Gemini API error", details: err.message });
  }
});

// ── 4. AIS vs Bank PDF Reconciliation Auditor ──
app.post("/api/reconcile", upload.fields([
  { name: "aisPdf", maxCount: 1 },
  { name: "bankPdf", maxCount: 1 }
]), async (req, res) => {
  try {
    if (!req.files || !req.files['aisPdf'] || !req.files['bankPdf']) {
      return res.status(400).json({ error: "Both AIS and Bank PDFs are required." });
    }

    const aisRaw = await pdfExtract.extractBuffer(req.files['aisPdf'][0].buffer);
    const bankRaw = await pdfExtract.extractBuffer(req.files['bankPdf'][0].buffer);

    const extractText = (pdfData) => {
      if (!pdfData || !pdfData.pages) return "";
      return pdfData.pages
        .map(page => page.content.map(item => item.str).join(" "))
        .join("\n");
    };

    const aisText = extractText(aisRaw).substring(0, 15000);
    const bankText = extractText(bankRaw).substring(0, 15000);

    const prompt = `
You are an expert Indian Tax Auditor. Compare the following AIS document text and Bank Statement text.
Find discrepancies in interest, dividends, and high-value transactions.
Return EXACTLY this JSON structure — no markdown templates, no extra chat text:

{
  "riskScore": "Low" | "Medium" | "High",
  "riskPercentage": <number between 10 and 95>,
  "discrepancies": [
    {
      "title": "Short title",
      "text": "Detailed explanation of the mismatch or match",
      "type": "warning" | "success",
      "action": "Optional: Cause or action to take (omit if success)"
    }
  ]
}

--- AIS TEXT ---
${aisText}

--- BANK STATEMENT TEXT ---
${bankText}
    `;

    const reconcileModel = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
    const result = await reconcileModel.generateContent(prompt);
    const rawResponse = result.response.text().replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = safeParse(rawResponse, { riskScore: "High", riskPercentage: 90, discrepancies: [] });

    res.json(parsed);
  } catch (err) {
    console.error("Reconciliation error:", err);
    res.status(500).json({ error: err.message || "Failed to reconcile documents" });
  }
});

// ==========================================
// 🛠️ INTERNAL SYSTEM HELPER FUNCTIONS
// ==========================================
async function callGemini(prompt) {
  const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
  const result = await model.generateContent(prompt);
  return result.response.text().replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
}

// Fixed buildTaxPrompt to avoid referencing non-existent 'count'
function buildTaxPrompt(summary) {
  const { totalDebit, totalCredit, categories } = summary;
  const savings = totalCredit - totalDebit;
  const catSummary = Object.entries(categories || {}).map(([k, v]) => `${k}: ₹${v.toFixed(0)}`).join(", ");

  return `
You are a certified Indian tax advisor. Analyse this spending summary and return EXACTLY this JSON structure:
{ "insights": [ { "title": "...", "body": "..." } ] }
Spend: ₹${totalDebit?.toFixed(0)||0}, Income: ₹${totalCredit?.toFixed(0)||0}, Savings: ₹${savings?.toFixed(0)||0}. Breakdown: ${catSummary}
`.trim();
}

// Fixed buildInvestPrompt to avoid referencing non-existent 'count'
function buildInvestPrompt(summary) {
  const { totalDebit, totalCredit, categories } = summary;
  const surplus = totalCredit - totalDebit;
  const catSummary = Object.entries(categories || {}).map(([k, v]) => `${k}: ₹${v.toFixed(0)}`).join(", ");

  return `
You are a certified Indian financial planner. Analyse this spending data and return EXACTLY this JSON structure:
{ "recommendations": [ { "title": "...", "description": "..." } ] }
Spend: ₹${totalDebit?.toFixed(0)||0}, Income: ₹${totalCredit?.toFixed(0)||0}, Surplus: ₹${surplus?.toFixed(0)||0}. Breakdown: ${catSummary}
`.trim();
}

function autoCategory(desc) {
  if (!desc) return "Other";
  const d = desc.toLowerCase();
  const rules = [
    { cat: "Food", keys: ["zomato", "swiggy", "dominos", "restaurant", "cafe", "food", "eat"] },
    { cat: "Travel", keys: ["uber", "ola", "rapido", "irctc", "airline", "flight", "bus", "train", "metro", "cab", "petrol", "fuel"] },
    { cat: "Shopping", keys: ["amazon", "flipkart", "myntra", "ajio", "nykaa", "shop", "mart", "mall", "bigbasket", "blinkit", "zepto"] },
    { cat: "Utilities", keys: ["electricity", "water", "gas", "broadband", "airtel", "jio", "vi", "recharge", "bill", "emi", "loan", "insurance"] },
    { cat: "Health", keys: ["pharmacy", "medical", "hospital", "clinic", "doctor", "health", "apollo", "1mg", "netmeds"] },
  ];
  for (const r of rules) {
    if (r.keys.some((k) => d.includes(k))) return r.cat;
  }
  return "Other";
}

function buildSummary(transactions) {
  const totalDebit = transactions.reduce((s, t) => s + t.debit, 0);
  const totalCredit = transactions.reduce((s, t) => s + t.credit, 0);
  const categories = {};
  transactions.forEach((t) => {
    if (t.debit > 0) categories[t.category] = (categories[t.category] || 0) + t.debit;
  });
  return { totalDebit, totalCredit, categories, count: transactions.length };
}

function safeParse(raw, fallback) {
  try { return JSON.parse(raw); } catch { return fallback; }
}

function extractInsightsFromText(text) {
  const lines = text.split("\n").filter((l) => l.trim());
  const insights = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    insights.push({ title: lines[i].replace(/^[-*#\d.]+\s*/, ""), body: lines[i + 1] || "" });
  }
  return insights.length ? insights : [{ title: "Tax Analysis", body: text }];
}

function extractRecsFromText(text) {
  const lines = text.split("\n").filter((l) => l.trim());
  const recs = [];
  for (let i = 0; i < lines.length - 1; i += 2) {
    recs.push({ title: lines[i].replace(/^[-*#\d.]+\s*/, ""), description: lines[i + 1] || "" });
  }
  return recs.length ? recs : [{ title: "Investment Suggestion", description: text }];
}

// Global Application Error Interceptor
app.use((err, req, res, next) => {
  console.error("CRITICAL EXCEPTION:", err.stack);
  res.status(500).json({ error: err.message || "Internal server process error" });
});

// ==========================================
// 🚀 INITIATE INSTANCE LISTENER
// ==========================================
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`\n🚀 EveryRupee Engine running actively on http://localhost:${PORT}`);
  console.log(`🔍 Market Search API: http://localhost:${PORT}/api/market/search?q=tcs`);
  console.log(`📈 Market Quote API: http://localhost:${PORT}/api/market/quote/infy`);
  console.log(`🤖 Chat AI Router:  http://localhost:${PORT}/ai`);
  console.log(`📝 All Planner APIs deployed successfully!\n`);
});

module.exports = app;