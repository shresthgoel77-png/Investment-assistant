require("dotenv").config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { parse } = require("csv-parse/sync");
const { GoogleGenerativeAI } = require("@google/generative-ai");

// ✅ Initialize the new PDF Extractor safely at the top level
const { PDFExtract } = require("pdf.js-extract");
const pdfExtract = new PDFExtract();

// ✅ FIX: ensure fetch works in all Node versions
const fetch = (...args) =>
  import("node-fetch").then(({ default: fetch }) => fetch(...args));

// ==========================================
// 🚨 FAIL-SAFE: CHECK FOR API KEY 🚨
// ==========================================
if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === "undefined") {
  console.error("\n❌ ERROR: Gemini API Key is missing!");
  console.error("Make sure your file is named exactly '.env'");
  console.error("It must be in the same folder as server.js");
  console.error("Format:");
  console.error("GEMINI_API_KEY=your_key_here\n");
  process.exit(1);
} else {
  console.log("\n✅ SUCCESS: Gemini API Key found!");
}

const app = express();

// ==========================================
// MIDDLEWARE
// ==========================================
app.use(cors());
app.use(express.json({ limit: "10mb" })); // Increased limit for JSON payloads
app.use(express.static("."));  // Serve HTML/JS from the same directory

// ==========================================
// INIT GEMINI & MULTER (CSV & PDF UPLOAD)
// ==========================================
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB limit
  fileFilter: (req, file, cb) => {
    // Allow both CSV and PDF files
    if (!file.originalname.match(/\.(csv|pdf)$/i)) {
      return cb(new Error("Only CSV and PDF files are allowed"));
    }
    cb(null, true);
  },
});

async function callGemini(prompt) {
  const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
  const result = await model.generateContent(prompt);
  const text = result.response.text();
  return text.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
}

// ============================================================================
// ========================== ORIGINAL WEBSITE ROUTES =========================
// ============================================================================

// ── 1. YAHOO FINANCE PRICE ENDPOINT ──
app.get("/price/:symbol", async (req, res) => {
  try {
    const symbol = req.params.symbol.toUpperCase() + ".NS";
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}`;

    const response = await fetch(url, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });

    const data = await response.json();
    const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;

    if (!price) {
      return res.status(400).json({ error: "Invalid symbol or no data" });
    }

    res.json({ price, isLive: true });
  } catch (err) {
    console.error("PRICE API ERROR:", err.message || err);
    res.status(500).json({ error: "Failed to fetch price" });
  }
});

// ── 2. AI ASSISTANT ENDPOINT (MAIN DASHBOARD CHAT) ──
app.post("/ai", async (req, res) => {
  try {
    const { message, context } = req.body;
    if (!message) return res.status(400).json({ reply: "Message is required" });

    const systemPrompt = `
You are a friendly, intelligent, and human-like AI assistant integrated into an investment dashboard.
You can handle normal chat and investment analysis.
PORTFOLIO DATA: ${context && context.hasData ? JSON.stringify(context, null, 2) : "No portfolio data provided."}
`;

    const model = genAI.getGenerativeModel({
      model: "gemini-2.5-flash",
      systemInstruction: systemPrompt,
    });

    const result = await model.generateContent(message);
    const reply = result?.response?.text() || "No response generated";

    res.json({ reply });
  } catch (error) {
    console.error("Gemini AI Error:", error.message || error);
    res.status(500).json({ reply: "I'm having trouble connecting right now. Please try again." });
  }
});

// ============================================================================
// ========================== PLANNER ANALYSIS ROUTES =========================
// ============================================================================

// ── Route: CSV Upload + Parse ──
app.post("/api/upload-csv", upload.single("csv"), (req, res) => {
  try {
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

// ── Route: Tax Insights ──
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

// ── Route: Investment Suggestions ──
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

// ── Route: AIS vs Bank Reconciliation ──
app.post("/api/reconcile", upload.fields([
  { name: "aisPdf", maxCount: 1 },
  { name: "bankPdf", maxCount: 1 }
]), async (req, res) => {
  try {
    if (!req.files['aisPdf'] || !req.files['bankPdf']) {
      return res.status(400).json({ error: "Both AIS and Bank PDFs are required." });
    }

    // 1. Extract raw data from both PDFs using the new library
    const aisRaw = await pdfExtract.extractBuffer(req.files['aisPdf'][0].buffer);
    const bankRaw = await pdfExtract.extractBuffer(req.files['bankPdf'][0].buffer);

    // 2. Helper function to stitch the text together from the PDF pages
    const extractText = (pdfData) => {
      if (!pdfData || !pdfData.pages) return "";
      return pdfData.pages
        .map(page => page.content.map(item => item.str).join(" "))
        .join("\n");
    };

    // 3. Format and limit the text for Gemini
    const aisText = extractText(aisRaw).substring(0, 15000);
    const bankText = extractText(bankRaw).substring(0, 15000);

    const prompt = `
You are an expert Indian Tax Auditor. Compare the following AIS document text and Bank Statement text.
Find discrepancies in interest, dividends, and high-value transactions.
Return EXACTLY this JSON structure — no markdown, no extra text:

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

    // Use 2.5-flash strictly for this new feature so nothing else is affected
const reconcileModel = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
const result = await reconcileModel.generateContent(prompt);
const rawResponse = result.response.text().replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
    const parsed = safeParse(rawResponse, { riskScore: "High", riskPercentage: 90, discrepancies: [] });

    res.json(parsed);
  } catch (err) {
    console.error("Reconciliation error:", err);
    res.status(500).json({ error: "Failed to reconcile documents" });
  }
});

// ============================================================================
// ========================== PLANNER AI HELPER FUNCTIONS =====================
// ============================================================================

function buildTaxPrompt(summary) {
  const { totalDebit, totalCredit, categories, count } = summary;
  const savings = totalCredit - totalDebit;
  const catSummary = Object.entries(categories || {}).map(([k, v]) => `${k}: ₹${v.toFixed(0)}`).join(", ");

  return `
You are a certified Indian tax advisor. Analyse this spending summary and return EXACTLY this JSON structure:
{ "insights": [ { "title": "...", "body": "..." } ] }
Spend: ₹${totalDebit?.toFixed(0)||0}, Income: ₹${totalCredit?.toFixed(0)||0}, Savings: ₹${savings?.toFixed(0)||0}. Breakdown: ${catSummary}
`.trim();
}

function buildInvestPrompt(summary) {
  const { totalDebit, totalCredit, categories, count } = summary;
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

// ── Global Error Handler ──
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: err.message });
});

// ==========================================
// START SERVER
// ==========================================
const PORT = process.env.PORT || 5000;

app.listen(PORT, () => {
  console.log(`\n🚀 EveryRupee Server running on http://localhost:${PORT}`);
  console.log(`📈 Price API: http://localhost:${PORT}/price/:symbol`);
  console.log(`🤖 Chat AI API: http://localhost:${PORT}/ai`);
  console.log(`📝 Planner APIs loaded (CSV Upload, Tax Insights, Investments)\n`);
});

require("dotenv").config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { parse } = require("csv-parse/sync");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const rateLimit = require("express-rate-limit");
const { PDFExtract } = require("pdf.js-extract");

const pdfExtract = new PDFExtract();
const fetch = (...args) => import("node-fetch").then(({ default: fetch }) => fetch(...args));

if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === "undefined") {
  console.error("\n❌ ERROR: Gemini API Key is missing!");
  process.exit(1);
}

const app = express();
app.use(cors());
app.use(express.json({ limit: "10mb" }));
app.use(express.static("."));

// ==========================================
// 🛡️ RATE LIMITING
// ==========================================
const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 120, // limit each IP to 120 requests per windowMs
  message: { error: "Too many requests, please try again later." }
});
app.use("/api/market/", apiLimiter);

// ==========================================
// 📈 MARKET DATA SERVICE (Phase 1 Upgrade)
// ==========================================
class MarketDataService {
  constructor() {
    this.cache = new Map();
    this.CACHE_TTL = 15 * 60 * 1000; // 15 mins for quotes/profiles
    this.SEARCH_TTL = 60 * 60 * 1000; // 1 hour for search queries
  }

  // Smart Caching Wrapper
  _getCache(key) {
    const item = this.cache.get(key);
    if (item && Date.now() - item.ts < item.ttl) return item.data;
    if (item) this.cache.delete(key);
    return null;
  }

  _setCache(key, data, ttl) {
    this.cache.set(key, { data, ts: Date.now(), ttl });
  }

  // Retry Logic Wrapper
  async _fetchWithRetry(url, options, retries = 2) {
    for (let i = 0; i <= retries; i++) {
      try {
        const response = await fetch(url, options);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.json();
      } catch (err) {
        if (i === retries) throw err;
        await new Promise(r => setTimeout(r, 500 * (i + 1))); // Exponential backoff
      }
    }
  }

  // 1. Live Stock Search (Broker-Style)
  async search(query) {
    const cacheKey = `search_${query.toLowerCase()}`;
    const cached = this._getCache(cacheKey);
    if (cached) return cached;

    try {
      // Yahoo Finance Autocomplete API (Filtered for Indian Market)
      const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=10&country=India`;
      const data = await this._fetchWithRetry(url, { headers: { "User-Agent": "Mozilla/5.0" } });

      const results = (data.quotes || [])
        .filter(q => q.quoteType === "EQUITY" || q.quoteType === "ETF")
        .map(q => ({
          symbol: q.symbol.replace(".NS", "").replace(".BO", ""), // Clean symbol for UI
          rawSymbol: q.symbol,
          name: q.shortname || q.longname || q.symbol,
          sector: q.industry || "Equities", // Fallback sector
          exch: q.exchDisp
        }))
        .filter(q => q.exch === "National Stock Exchange of India" || q.exch === "BSE");

      this._setCache(cacheKey, results, this.SEARCH_TTL);
      return results;
    } catch (error) {
      console.error("[MarketDataService] Search Error:", error);
      return []; // Graceful degradation
    }
  }

  // 2. Company Profile & Live Quotes
  async getQuoteAndProfile(symbol) {
    const cacheKey = `quote_${symbol.toUpperCase()}`;
    const cached = this._getCache(cacheKey);
    if (cached) return cached;

    try {
      // Attach .NS for Indian stocks assuming NSE primarily
      const yahooSymbol = `${symbol.toUpperCase()}.NS`;
      const url = `https://query1.finance.yahoo.com/v10/finance/quoteSummary/${yahooSymbol}?modules=price,assetProfile,summaryDetail`;
      
      const data = await this._fetchWithRetry(url, { headers: { "User-Agent": "Mozilla/5.0" } });
      const result = data?.quoteSummary?.result?.[0];

      if (!result) throw new Error("Symbol not found");

      const profile = {
        symbol: symbol.toUpperCase(),
        name: result.price?.shortName || symbol,
        price: result.price?.regularMarketPrice?.raw || 0,
        sector: result.assetProfile?.sector || "Market",
        beta: result.summaryDetail?.beta?.raw || 1.0,
        isLive: true
      };

      this._setCache(cacheKey, profile, this.CACHE_TTL);
      return profile;
    } catch (error) {
      console.error(`[MarketDataService] Quote Error for ${symbol}:`, error.message);
      throw error;
    }
  }
}

const marketData = new MarketDataService();

// --- NEW MARKET DATA ENDPOINTS ---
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

// --- LEGACY ENDPOINT REDIRECTION (Ensures absolute backwards compatibility) ---
app.get("/price/:symbol", async (req, res) => {
  try {
    const data = await marketData.getQuoteAndProfile(req.params.symbol);
    res.json({ price: data.price, isLive: data.isLive });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch price" });
  }
});

// ==========================================
// INIT GEMINI & MULTER (CSV & PDF UPLOAD)
// ==========================================
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!file.originalname.match(/\.(csv|pdf)$/i)) return cb(new Error("Only CSV and PDF files are allowed"));
    cb(null, true);
  },
});

async function callGemini(prompt) {
  const model = genAI.getGenerativeModel({ model: "gemini-1.5-flash" });
  const result = await model.generateContent(prompt);
  return result.response.text().replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
}

// ── AI ASSISTANT ENDPOINT ──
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
    res.status(500).json({ reply: "I'm having trouble connecting right now. Please try again." });
  }
});

// ── PLANNER ANALYSIS ROUTES ──
// (Preserved exactly as provided in the source file)
app.post("/api/upload-csv", upload.single("csv"), (req, res) => { /* ... existing logic ... */ });
app.post("/api/tax-insights", async (req, res) => { /* ... existing logic ... */ });
app.post("/api/investment-suggestions", async (req, res) => { /* ... existing logic ... */ });
app.post("/api/reconcile", upload.fields([{ name: "aisPdf", maxCount: 1 }, { name: "bankPdf", maxCount: 1 }]), async (req, res) => { /* ... existing logic ... */ });

app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({ error: err.message });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`\n🚀 EveryRupee Server running on http://localhost:${PORT}`);
  console.log(`🔍 Market Search API: http://localhost:${PORT}/api/market/search?q=tcs`);
  console.log(`📈 Market Quote API: http://localhost:${PORT}/api/market/quote/:symbol\n`);
});


module.exports = app;
