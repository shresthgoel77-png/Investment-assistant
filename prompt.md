You are a senior full-stack AI engineer specializing in agentic AI systems, fintech applications, and production-grade web architecture.

I have an existing project called "EveryRupee – AI-Powered Personal Finance Copilot".

I want you to implement a new feature inside my existing investment.html page:

## Feature Name:
🚀 Autonomous AI Investment Research Agent System

IMPORTANT:
Before writing any code:
1. Analyze my existing project structure.
2. Understand the current HTML, CSS, JavaScript, backend APIs, authentication, and database flow.
3. Do NOT delete, rewrite, or break any existing features.
4. Preserve the current UI style, branding, responsiveness, and functionality.
5. Only add the new investment agent functionality in a modular way.

The final result should feel like a premium AI-powered investment research terminal.

--------------------------------------------------

## PRODUCT REQUIREMENT

Currently users can access investment.html.

I want users to enter:

Example:
"Analyze Tesla"

Then the system should autonomously perform a multi-agent investment analysis.

The user should not manually select tools or steps.

The workflow should be:

User Input
    ↓
Investment Research Orchestrator
    ↓
Multiple AI Agents execute in parallel
    ↓
Results are combined
    ↓
AI generates a final investment report

--------------------------------------------------

# AGENT ARCHITECTURE

Implement an agent-based architecture.

Create an Investment Research Orchestrator responsible for controlling the workflow.

The orchestrator should coordinate these specialized agents:

==================================================
1. Financial Analyst Agent
==================================================

Purpose:
Analyze company fundamentals.

Responsibilities:

Collect and analyze:

- Revenue growth
- Profit margins
- EPS
- Free cash flow
- Debt
- Cash position
- Balance sheet strength
- ROE
- ROIC
- Business segments
- Growth trends

Output structured JSON:

{
 financial_health_score: number,
 revenue_analysis:"",
 profitability_analysis:"",
 balance_sheet_analysis:"",
 strengths:[],
 weaknesses:[]
}


==================================================
2. News Intelligence Agent
==================================================

Purpose:
Understand recent events affecting the company.

Responsibilities:

Fetch and analyze:

- Latest company news
- Earnings announcements
- Product launches
- Regulatory news
- Industry changes

Perform sentiment classification:

Positive
Neutral
Negative

Output:

{
 sentiment:"",
 major_events:[],
 impact_analysis:"",
 confidence_score:number
}


==================================================
3. Valuation Agent
==================================================

Purpose:
Estimate whether the stock is expensive or cheap.

IMPORTANT:
Do not allow the LLM to directly invent valuation numbers.

Create deterministic valuation calculations.

Implement:

- DCF model
- Revenue growth assumptions
- Free cash flow assumptions
- WACC
- Terminal growth rate
- Bull/Base/Bear scenarios


Output:

{
 current_price:"",
 fair_value:"",
 upside_percentage:"",
 downside_risk:"",
 assumptions:{
    growth:"",
    wacc:"",
    terminal_growth:""
 }
}


==================================================
4. Risk Analysis Agent
==================================================

Purpose:
Identify investment risks.

Analyze:

- Competition
- Regulation
- Debt risk
- Market risk
- Industry disruption
- Management risk
- Geopolitical risks


Output:

{
 risk_score:number,
 risks:[
   {
    title:"",
    severity:"HIGH/MEDIUM/LOW",
    explanation:""
   }
 ]
}


==================================================
5. Market Sentiment Agent
==================================================

Purpose:
Analyze public perception.

Sources:

- Reddit discussions
- Social sentiment
- News sentiment
- Analyst opinions


Output:

{
 bullish_percentage:"",
 bearish_percentage:"",
 trending_topics:[],
 market_mood:""
}


--------------------------------------------------

# BACKEND REQUIREMENTS

Create a clean backend architecture.

Do not put all logic inside frontend JavaScript.

Create:

/agents

financial_agent
news_agent
valuation_agent
risk_agent
sentiment_agent
investment_orchestrator


/tools

market_data
news_fetcher
financial_calculator
sentiment_analyzer


Each agent should be independent and reusable.

--------------------------------------------------

# DATA SOURCES

Use APIs where possible.

Possible integrations:

Financial Data:
- Yahoo Finance API
- Alpha Vantage
- Financial Modeling Prep
- Finnhub

News:
- NewsAPI
- Finnhub News

Company filings:
- SEC EDGAR API


If API keys are unavailable:
Create a clean mock-data fallback system so the UI still works.

--------------------------------------------------

# FRONTEND REQUIREMENTS

Modify investment.html only.

Do not affect other pages.

Add:

## 1. Research Input Section

Example:

--------------------------------

AI Investment Analyst

Analyze any company:

[ Tesla              ]

[ Start Research ]

--------------------------------


## 2. Agent Execution Visualization

When user clicks analyze:

Show:

Financial Analyst Agent       🟡 Running

News Intelligence Agent       🟡 Running

Valuation Agent               🟡 Running

Risk Agent                    🟡 Running

Sentiment Agent               🟡 Running


After completion:

Financial Analyst Agent       ✅ Complete


Make it visually impressive.

--------------------------------------------------

# FINAL REPORT UI

Generate a professional investment report.

Sections:

==================================================

Company Overview

==================================================

Investment Score:

Example:

82/100


==================================================

Financial Health

Show:

Revenue growth

Profitability

Cash flow

Balance sheet


==================================================

Valuation

Display:

Current Price

Fair Value

Upside/downside

DCF assumptions


==================================================

Investment Thesis

Generate:

Why investors may like this company.

==================================================

Bull Case

Explain:

What can go right.


==================================================

Bear Case

Explain:

What can go wrong.


==================================================

Risks

Display:

Risk cards with severity.


==================================================

Market Sentiment

Display:

Positive/Negative indicators.


==================================================


# AI RESPONSE QUALITY

The generated report should:

- Avoid financial jargon where possible.
- Explain concepts for beginner investors.
- Include reasoning behind conclusions.
- Clearly separate facts from assumptions.
- Mention uncertainty.
- Never give guaranteed investment advice.


--------------------------------------------------

# DATABASE / MEMORY

If the project already uses Supabase:

Create tables for:

investment_reports

Fields:

id

user_id

company

created_at

report_json


Allow users to view previous analyses.

--------------------------------------------------

# SECURITY

Implement:

- API key protection
- Backend-only secret storage
- Input validation
- Rate limiting if required

Never expose API keys in frontend JavaScript.

--------------------------------------------------

# CODE QUALITY REQUIREMENTS

The implementation must:

- Use clean modular architecture.
- Include comments explaining agent workflow.
- Avoid duplicate code.
- Follow existing project coding style.
- Maintain responsive design.
- Work on mobile and desktop.

--------------------------------------------------

# FINAL DELIVERY

After implementation provide:

1. List of files created.
2. List of files modified.
3. Explanation of architecture.
4. How the multi-agent workflow works.
5. Setup instructions.
6. Required API keys.
7. Future improvements.

Remember:

Do not redesign my whole project.

Do not remove existing functionality.

Only extend investment.html into an Autonomous AI Investment Research System.