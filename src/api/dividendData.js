/**
 * Dividend data fetching strategy:
 * 1. Try Yahoo Finance v8 chart (trailingAnnualDividendRate field)
 * 2. Fallback to hardcoded table for well-known stocks
 * 3. If Groq key set, ask AI for any stock not in hardcoded table
 */

import { buildProfiles, profileFromSchedule, classifyFrequency, withholdingFactor } from "./dividendEngine"

const PROXIES = [
  "https://portfolio-tracker-proxy.boucher-roch.workers.dev/?url=",
  "https://api.allorigins.win/raw?url=",
  "https://api.codetabs.com/v1/proxy/?quest=",
  "https://corsproxy.io/?url=",
];

// ── Hardcoded dividend table (annual $ per share, updated June 2026) ──
// Covers the most common Canadian and US dividend stocks
const KNOWN_DIVIDENDS = {
  // US stocks — annual dividend per share in USD
  "AAPL":  { rate: 1.00,  freq: 4,  currency: "USD", payDay: 15, payMonths: [2,5,8,11] },
  "MSFT":  { rate: 3.32,  freq: 4,  currency: "USD", payDay: 8, payMonths: [3,6,9,12] },
  "JNJ":   { rate: 4.96,  freq: 4,  currency: "USD", payMonths: [3, 6, 9, 12] },
  "KO":    { rate: 1.94,  freq: 4,  currency: "USD", payMonths: [1, 4, 7, 10] },
  "PEP":   { rate: 5.42,  freq: 4,  currency: "USD", payMonths: [1, 4, 7, 10] },
  "PG":    { rate: 4.03,  freq: 4,  currency: "USD" },
  "VZ":    { rate: 2.66,  freq: 4,  currency: "USD" },
  "T":     { rate: 1.11,  freq: 4,  currency: "USD", payMonths: [2, 5, 8, 11] },
  "XOM":   { rate: 3.84,  freq: 4,  currency: "USD", payMonths: [3, 6, 9, 12] },
  "CVX":   { rate: 6.52,  freq: 4,  currency: "USD", payMonths: [3, 6, 9, 12] },
  "JPM":   { rate: 5.00,  freq: 4,  currency: "USD" },
  "BAC":   { rate: 1.04,  freq: 4,  currency: "USD" },
  "WMT":   { rate: 0.83,  freq: 4,  currency: "USD" },
  "HD":    { rate: 9.00,  freq: 4,  currency: "USD" },
  "V":     { rate: 2.34,  freq: 4,  currency: "USD", payMonths: [3, 6, 9, 12] },
  "PFE":   { rate: 1.68,  freq: 4,  currency: "USD" },
  "ABT":   { rate: 2.20,  freq: 4,  currency: "USD" },
  "MMM":   { rate: 2.80,  freq: 4,  currency: "USD" },
  "IBM":   { rate: 6.68,  freq: 4,  currency: "USD" },
  // Monthly income / covered call ETFs (USD)
  "JEPI":  { rate: 5.40,  freq: 12, currency: "USD" },
  "JEPQ":  { rate: 5.20,  freq: 12, currency: "USD" },
  "XYLD":  { rate: 3.80,  freq: 12, currency: "USD" },
  "QYLD":  { rate: 1.90,  freq: 12, currency: "USD" },
  "RYLD":  { rate: 1.80,  freq: 12, currency: "USD" },
  "DIVO":  { rate: 1.80,  freq: 12, currency: "USD" },
  "O":     { rate: 3.24,  freq: 12, currency: "USD" },  // Realty Income
  "STAG":  { rate: 1.47,  freq: 12, currency: "USD" },
  "AGNC":  { rate: 1.44,  freq: 12, currency: "USD" },
  // Canadian banks (CAD)
  "TD.TO":   { rate: 4.08, freq: 4, currency: "CAD", payDay: 30, payMonths: [1,4,7,10] },   // Jan/Apr/Jul/Oct 30
  "RY.TO":   { rate: 5.72, freq: 4, currency: "CAD", payDay: 24, payMonths: [2,5,8,11] },
  "BMO.TO":  { rate: 6.00, freq: 4, currency: "CAD", payMonths: [2, 5, 8, 11] },
  "BNS.TO":  { rate: 4.24, freq: 4, currency: "CAD", payDay: 27, payMonths: [1,4,7,10] },
  "CM.TO":   { rate: 3.60, freq: 4, currency: "CAD", payMonths: [1, 4, 7, 10] },
  "NA.TO":   { rate: 4.56, freq: 4, currency: "CAD", payMonths: [2, 5, 8, 11] },
  // Canadian energy / pipelines
  "ENB.TO":  { rate: 3.77, freq: 4, currency: "CAD", payDay:  1, payMonths: [3,6,9,12] },
  "TRP.TO":  { rate: 3.72, freq: 4,  currency: "CAD", payMonths: [1, 4, 7, 10] },
  "PPL.TO":  { rate: 1.05, freq: 4,  currency: "CAD" },
  // Canadian telecom
  "BCE.TO":  { rate: 3.99, freq: 4,  currency: "CAD" },
  "T.TO":    { rate: 1.61, freq: 4,  currency: "CAD" },
  "RCI.B.TO":{ rate: 2.00, freq: 4,  currency: "CAD" },
  // Canadian utilities
  "FTS.TO":  { rate: 2.36, freq: 4, currency: "CAD", payDay:  1, payMonths: [3,6,9,12] },
  "EMA.TO":  { rate: 2.65, freq: 4,  currency: "CAD", payMonths: [2, 5, 8, 11] },
  "AQN.TO":  { rate: 0.72, freq: 4,  currency: "CAD" },
  // Canadian rail
  "CNR.TO":  { rate: 3.44, freq: 4,  currency: "CAD", payMonths: [3, 6, 9, 12] },
  "CP.TO":   { rate: 1.24, freq: 4,  currency: "CAD", payMonths: [1, 4, 7, 10] },
  // Canadian insurance / financial
  "MFC.TO":  { rate: 1.60, freq: 4, currency: "CAD", payDay: 19, payMonths: [3,6,9,12] },
  "SLF.TO":  { rate: 2.76, freq: 4,  currency: "CAD", payMonths: [3, 6, 9, 12] },
  "GWO.TO":  { rate: 1.88, freq: 4,  currency: "CAD" },
  // Canadian covered call / income ETFs (monthly)
  "ZWC.TO":  { rate: 0.72, freq: 12, currency: "CAD" },
  "ZWB.TO":  { rate: 0.60, freq: 12, currency: "CAD" },
  "HDIV.TO": { rate: 1.56, freq: 12, currency: "CAD" },
  "ZPAY.TO": { rate: 0.60, freq: 12, currency: "CAD" },
  "HYLD.TO": { rate: 0.96, freq: 12, currency: "CAD" },
  "XDIV.TO": { rate: 0.84, freq: 12, currency: "CAD" },
  // Your covered call ETFs (Canadian) — monthly, .TO suffix
  "HMAX.TO": { rate: 1.68, freq: 12, currency: "CAD", payDay: 10 },   // Hamilton Canadian Financials Yield Max — monthly, not weekly; pays ~10th like the rest of the Hamilton family
  "HDIF.TO": { rate: 1.20, freq: 12, currency: "CAD" },   // Hamilton Diversified
  "HHIS.TO": { rate: 1.44, freq: 12, currency: "CAD" },   // Harvest Diversified High Income
  "MSTE.TO": { rate: 1.00, freq: 12, currency: "CAD" },   // Harvest Strategy Enhanced
  "ENCL.TO": { rate: 1.20, freq: 12, currency: "CAD", payDay: 10 },
  "UTES.TO": { rate: 0.84, freq: 12, currency: "CAD", payDay: 10 },
  // Also store without .TO so lookup works regardless of how symbol is stored
  "ZWC":  { rate: 0.72, freq: 12, currency: "CAD" },
  "ZWB":  { rate: 0.60, freq: 12, currency: "CAD" },
  "HDIV": { rate: 1.56, freq: 12, currency: "CAD", payDay: 10 },  // paid ~10th (confirmed Aug 2026)
  "ZPAY": { rate: 0.60, freq: 12, currency: "CAD" },
  "HYLD": { rate: 0.96, freq: 12, currency: "CAD", payDay: 12 },
  "XDIV": { rate: 0.84, freq: 12, currency: "CAD" },
  "HMAX": { rate: 1.68, freq: 12, currency: "CAD", payDay: 10 },
  "HHIS": { rate: 1.44, freq: 12, currency: "CAD", payDay: 10 },
  "MSTE": { rate: 1.00, freq: 12, currency: "CAD", payDay: 10 },
  "HDIF": { rate: 1.20, freq: 12, currency: "CAD" },
  // US covered call / high-yield ETFs — monthly
  "QDTE":  { rate: 3.60, freq: 52, currency: "USD", payDow: 5 }, // Friday weekly  // Roundhill 0DTE Nasdaq — WEEKLY
  "XDTE":  { rate: 4.80, freq: 52, currency: "USD", payDow: 5 }, // Friday weekly  // Roundhill 0DTE S&P 500 — WEEKLY
  "YMAX":  { rate: 2.40, freq: 52, currency: "USD", payDow: 4 },  // YieldMax Universe — WEEKLY, pays Thursdays not Fridays
  // Other weekly-paying ETFs
  "YMAG":  { rate: 2.80, freq: 52, currency: "USD" },  // YieldMax Mag7 — WEEKLY
  "MSFO":  { rate: 3.20, freq: 52, currency: "USD" },  // YieldMax MSFT — WEEKLY
  "NVDY":  { rate: 4.00, freq: 52, currency: "USD" },  // YieldMax NVDA — WEEKLY
  "NVDA":  { rate: 0.04, freq: 4,  currency: "USD", payDay: 2, payMonths: [3,6,9,12] },  // NVIDIA quarterly
  "AMZY":  { rate: 3.60, freq: 52, currency: "USD" },  // YieldMax AMZN — WEEKLY
  "GOOGY": { rate: 3.00, freq: 52, currency: "USD" },  // YieldMax GOOGL — WEEKLY
  "XYLD":  { rate: 3.60, freq: 12, currency: "USD" },  // Global X S&P 500 Covered Call
  "QYLD":  { rate: 2.88, freq: 12, currency: "USD" },  // Global X NASDAQ Covered Call
  "RYLD":  { rate: 2.64, freq: 12, currency: "USD" },  // Global X Russell 2000 Covered Call
  "JEPI":  { rate: 4.20, freq: 12, currency: "USD" },  // JPMorgan Equity Premium Income
  "JEPQ":  { rate: 4.80, freq: 12, currency: "USD" },  // JPMorgan NASDAQ Equity Premium
  "DIVO":  { rate: 1.80, freq: 12, currency: "USD" },  // Amplify Enhanced Dividend Income
  // Schwab ETFs
  "SCHD":  { rate: 2.76, freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },  // Schwab US Dividend Equity — quarterly
  "SCHP":  { rate: 1.20, freq: 12, currency: "USD", payDay: 7  },  // Schwab U.S. TIPS ETF — monthly, paid ~5th-8th
  "SCHB":  { rate: 1.40, freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },
  "SCHX":  { rate: 1.40, freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },
  "SCHF":  { rate: 1.60, freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },
  "SCHI":  { rate: 1.40, freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },  // quarterly ~26th  // Schwab US Dividend Equity
  // Canadian REITs — monthly distributions
  "REI.UN.TO": { rate: 0.88, freq: 12, currency: "CAD" },  // RioCan
  "REI.UN":    { rate: 0.88, freq: 12, currency: "CAD", payDay:  6 },
  "RIOCF":     { rate: 0.88, freq: 12, currency: "CAD", payDay:  6 },  // RioCan OTC
  "AP.UN.TO":  { rate: 1.44, freq: 12, currency: "CAD" },  // Allied Properties
  "AP.UN":     { rate: 1.44, freq: 12, currency: "CAD" },
  "HR.UN.TO":  { rate: 0.48, freq: 12, currency: "CAD" },  // H&R REIT
  "HR.UN":     { rate: 0.48, freq: 12, currency: "CAD", payDay:  5 },
  "HRUFF":     { rate: 0.48, freq: 12, currency: "CAD", payDay:  5 },  // H&R REIT OTC
  "CAR.UN.TO": { rate: 1.89, freq: 12, currency: "CAD" },  // Canadian Apartment
  "CAR.UN":    { rate: 1.89, freq: 12, currency: "CAD" },
  "CHP.UN.TO": { rate: 0.74, freq: 12, currency: "CAD" },  // Choice Properties
  "CHP.UN":    { rate: 0.74, freq: 12, currency: "CAD" },
  "SRU.UN.TO": { rate: 0.90, freq: 12, currency: "CAD" },  // SmartCentres
  "SRU.UN":    { rate: 0.90, freq: 12, currency: "CAD" },
  "GRT.UN.TO": { rate: 0.90, freq: 12, currency: "CAD" },  // Granite REIT
  "GRT.UN":    { rate: 0.90, freq: 12, currency: "CAD" },
  "NWH.UN.TO": { rate: 0.72, freq: 12, currency: "CAD" },  // NorthWest Healthcare
  "NWH.UN":    { rate: 0.72, freq: 12, currency: "CAD" },
  "CSH.UN.TO": { rate: 0.78, freq: 12, currency: "CAD" },  // Chartwell
  "CSH.UN":    { rate: 0.78, freq: 12, currency: "CAD" },
  "FCR.UN.TO": { rate: 0.81, freq: 12, currency: "CAD" },  // First Capital
  "FCR.UN":    { rate: 0.81, freq: 12, currency: "CAD" },
  "IIP.UN.TO": { rate: 0.90, freq: 12, currency: "CAD" },  // InterRent
  "IIP.UN":    { rate: 0.90, freq: 12, currency: "CAD" },
  "D.UN.TO":   { rate: 1.00, freq: 12, currency: "CAD" },  // Dream Office
  "D.UN":      { rate: 1.00, freq: 12, currency: "CAD" },
  "DIR.UN.TO": { rate: 0.70, freq: 12, currency: "CAD" },  // Dream Industrial
  "DIR.UN":    { rate: 0.70, freq: 12, currency: "CAD" },
  "BEI.UN.TO": { rate: 1.50, freq: 12, currency: "CAD" },  // Boardwalk REIT
  "BEI.UN":    { rate: 1.50, freq: 12, currency: "CAD" },
  "SMU.UN.TO": { rate: 0.51, freq: 12, currency: "CAD" },  // Summit Industrial
  "SMU.UN":    { rate: 0.51, freq: 12, currency: "CAD" },
  "WIR.UN.TO": { rate: 0.72, freq: 12, currency: "CAD" },  // WPT Industrial
  "CRR.UN.TO": { rate: 0.62, freq: 12, currency: "CAD" },  // Crombie REIT
  "CRR.UN":    { rate: 0.62, freq: 12, currency: "CAD" },
  "AX.UN.TO":  { rate: 0.72, freq: 12, currency: "CAD" },  // Artis REIT
  "AX.UN":     { rate: 0.72, freq: 12, currency: "CAD" },
  "PLZ.UN.TO": { rate: 0.60, freq: 12, currency: "CAD" },  // Plaza Retail
  "PLZ.UN":    { rate: 0.60, freq: 12, currency: "CAD" },
  "TNT.UN.TO": { rate: 0.48, freq: 12, currency: "CAD" },  // True North Commercial
  "TNT.UN":    { rate: 0.48, freq: 12, currency: "CAD" },
  "SOT.UN.TO": { rate: 0.96, freq: 12, currency: "CAD" },  // Slate Office
  "SOT.UN":    { rate: 0.96, freq: 12, currency: "CAD" },
  "KMP.UN.TO": { rate: 0.84, freq: 12, currency: "CAD" },  // Killam Apartment
  "KMP.UN":    { rate: 0.84, freq: 12, currency: "CAD" },
  "PRV.UN.TO": { rate: 0.72, freq: 12, currency: "CAD" },  // Pro REIT
  "PRV.UN":    { rate: 0.72, freq: 12, currency: "CAD" },
  "MRT.UN.TO": { rate: 0.60, freq: 12, currency: "CAD" },  // Morguard REIT
  "MRT.UN":    { rate: 0.60, freq: 12, currency: "CAD" },
  "BPY.UN.TO": { rate: 1.28, freq: 4,  currency: "CAD" },  // Brookfield Property
  "BPY.UN":    { rate: 1.28, freq: 4,  currency: "CAD" },
  // Brookfield infrastructure (quarterly)
  "BIP.UN.TO": { rate: 1.62, freq: 4,  currency: "CAD" },
  "BIP.UN":    { rate: 1.62, freq: 4,  currency: "CAD" },
  "BEP.UN.TO": { rate: 1.50, freq: 4,  currency: "CAD" },
  "BEP.UN":    { rate: 1.50, freq: 4,  currency: "CAD" },
  // US REITs — monthly
  "O":     { rate: 3.24, freq: 12, currency: "USD" },   // Realty Income
  "STAG":  { rate: 1.56, freq: 12, currency: "USD" },   // STAG Industrial
  "MAIN":  { rate: 2.76, freq: 12, currency: "USD" },   // Main Street Capital
  "AGNC":  { rate: 1.44, freq: 12, currency: "USD" },   // AGNC Investment
  "NNN":   { rate: 2.28, freq: 4,  currency: "USD" },   // National Retail (quarterly)
  "WPC":   { rate: 4.48, freq: 4,  currency: "USD" },   // W. P. Carey
  "VTR":   { rate: 1.80, freq: 4,  currency: "USD" },   // Ventas
  "SPG":   { rate: 8.40, freq: 4,  currency: "USD" },   // Simon Property Group
  "PSA":   { rate: 12.00,freq: 4,  currency: "USD" },   // Public Storage
  "EQR":   { rate: 2.56, freq: 4,  currency: "USD" },   // Equity Residential
  "AVB":   { rate: 6.80, freq: 4,  currency: "USD" },   // AvalonBay
  "PLD":   { rate: 3.76, freq: 4,  currency: "USD" },   // Prologis
  "AMT":   { rate: 6.48, freq: 4,  currency: "USD" },   // American Tower
  "CCI":   { rate: 4.72, freq: 4,  currency: "USD" },   // Crown Castle
  "WELL":  { rate: 2.44, freq: 4,  currency: "USD" },   // Welltower
  "DLR":   { rate: 4.88, freq: 4,  currency: "USD" },   // Digital Realty
  "EQIX":  { rate: 16.00,freq: 4,  currency: "USD" },   // Equinix
  "IRM":   { rate: 4.92, freq: 4,  currency: "USD" },   // Iron Mountain
  "VICI":  { rate: 1.72, freq: 4,  currency: "USD" },   // VICI Properties
  "MPW":   { rate: 0.60, freq: 4,  currency: "USD" },   // Medical Properties
  "IIPR":  { rate: 7.40, freq: 4,  currency: "USD" },   // Innovative Industrial
  // Canadian diversified
  "ATD.TO":  { rate: 0.56, freq: 4,  currency: "CAD", payMonths: [1, 4, 7, 10] },
  "MRU.TO":  { rate: 0.94, freq: 4,  currency: "CAD" },
  "L.TO":    { rate: 1.68, freq: 4,  currency: "CAD" },
  "WN.TO":   { rate: 1.20, freq: 4,  currency: "CAD" },
  "POW.TO":  { rate: 2.40, freq: 4,  currency: "CAD" },
  "SU.TO":   { rate: 2.20, freq: 4, currency: "CAD", payDay: 25, payMonths: [3,6,9,12] },
  "CNQ.TO":  { rate: 4.00, freq: 4, currency: "CAD", payDay: 15, payMonths: [1,4,7,10] },
  "SOBO":      { rate: 2.79,  freq: 4,  currency: "CAD", payMonths: [1,4,7,10], payDay: 15 },  // South Bow Corp quarterly
  "HR-UN.TO":  { rate: 0.60,   freq: 12, currency: "CAD", payDay: 15 },  // H&R REIT — paid ~14th-17th, mid-month (was wrongly set to 1st)
  "REI-UN.TO": { rate: 1.04,   freq: 12, currency: "CAD", payDay: 8  },  // RioCan REIT — paid ~5th-10th (was wrongly set to 2nd)
  "VOO":       { rate: 7.86,   freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },  // Vanguard S&P500
  "VTI":       { rate: 3.55,   freq: 4,  currency: "USD", payDay: 26, payMonths: [1,4,7,10] },  // Vanguard Total Market
  "CANY.TO":   { rate: 2.52,   freq: 12, currency: "CAD", payDay: 10 },  // Evolve Canadian Equity — pays ~10th, not 9th
  "QQCL.TO":   { rate: 3.72,   freq: 12, currency: "CAD", payDay: 10 },  // Global X Enhanced NASDAQ — $12.40/mo / 40sh
  "USCL.TO":   { rate: 2.82,   freq: 12, currency: "CAD", payDay: 10 },  // Global X Enhanced S&P500 — $9.40/mo / 40sh
  "MSFT.NE":   { rate: 0.186,  freq: 4,  currency: "CAD", payDay: 8, payMonths: [3,6,9,12] },  // Microsoft CAD-listed
  "TRP":   { rate: 3.72,  freq: 4,  currency: "CAD", payDay: 30, payMonths: [1,4,7,10] },
  "ENB":   { rate: 3.77,  freq: 4,  currency: "CAD", payDay:  1, payMonths: [3,6,9,12] },
  "TD":    { rate: 4.08,  freq: 4,  currency: "CAD", payDay: 30, payMonths: [1,4,7,10] },
  "MFC":   { rate: 1.60,  freq: 4,  currency: "CAD", payDay: 19, payMonths: [3,6,9,12] },
  "RY":    { rate: 5.72,  freq: 4,  currency: "CAD", payDay: 24, payMonths: [2,5,8,11] },
  "SU":    { rate: 2.20,  freq: 4,  currency: "CAD", payDay: 25, payMonths: [3,6,9,12] },
  "FTS":   { rate: 2.36,  freq: 4,  currency: "CAD", payDay:  1, payMonths: [3,6,9,12] },
  "CNQ":   { rate: 4.00,  freq: 4,  currency: "CAD", payDay: 15, payMonths: [1,4,7,10] },
  "CNR":   { rate: 3.24,  freq: 4,  currency: "CAD", payDay: 31, payMonths: [3,6,9,12] },
  "BNS":   { rate: 4.24,  freq: 4,  currency: "CAD", payDay: 27, payMonths: [1,4,7,10] },
  "BMO":   { rate: 5.84,  freq: 4,  currency: "CAD", payDay: 26, payMonths: [2,5,8,11] },
  "CU":    { rate: 1.85,  freq: 4,  currency: "CAD", payDay:  1, payMonths: [3,6,9,12] },  // Canadian Utilities — pays 1st of Mar/Jun/Sep/Dec, not Jan/Apr/Jul/Oct; rate was stale at $1.78 vs actual $1.85
  "BN":    { rate: 0.76,  freq: 4,  currency: "CAD", payDay: 28, payMonths: [3,6,9,12] },
  "DOL":   { rate: 0.48,  freq: 4,  currency: "CAD", payDay:  7, payMonths: [2,5,8,11] },  // Dollarama — recent pays land on the 7th-9th, not the 5th; rate was stale at $0.92 vs actual $0.48/yr
  "VFV":   { rate: 2.40,  freq: 12, currency: "CAD", payDay: 25 },
  "XIC":   { rate: 0.80,  freq: 4,  currency: "CAD", payDay: 30, payMonths: [3,6,9,12] },  // quarterly: Mar/Jun/Sep/Dec ~30th
  "XEQT":  { rate: 1.20,  freq: 4,  currency: "CAD", payDay: 30, payMonths: [3,6,9,12] },  // quarterly: Mar/Jun/Sep/Dec ~30th
  "XEQT.TO":{ rate: 1.20, freq: 4,  currency: "CAD", payDay: 30, payMonths: [3,6,9,12] },  // same as XEQT
  "XETM":  { rate: 1.00,  freq: 4,  currency: "CAD", payDay: 30, payMonths: [3,6,9,12] },  // quarterly: Mar/Jun/Sep/Dec ~30th
  "XEF":   { rate: 1.40,  freq: 12, currency: "CAD", payDay: 22 },
  "XUS":   { rate: 1.20,  freq: 12, currency: "CAD", payDay: 22 },
  "AZN":   { rate: 3.00,  freq: 2,  currency: "USD", payDay: 15, payMonths: [3,9] },
  "LLY":   { rate: 5.40,  freq: 4,  currency: "USD", payDay: 10, payMonths: [3,6,9,12] },
  "ABBV":  { rate: 6.20,  freq: 4,  currency: "USD", payDay: 15, payMonths: [2,5,8,11] },
  "COST":  { rate: 5.88,  freq: 4,  currency: "USD", payDay: 7,  payMonths: [2,5,8,10] },  // $1.47/qtr; pays ~7th; Feb/May/Aug/Oct not Nov
  "MSFT":  { rate: 3.32,  freq: 4,  currency: "USD", payDay:  8, payMonths: [3,6,9,12] },
  "AAPL":  { rate: 1.00,  freq: 4,  currency: "USD", payDay: 15, payMonths: [2,5,8,11] },
  "MA":    { rate: 3.48,  freq: 4,  currency: "USD", payDay: 7,  payMonths: [2,5,8,11] },  // $0.87/qtr; pays ~7th-8th
  "V":     { rate: 2.34,  freq: 4,  currency: "USD", payDay:  5, payMonths: [3,6,9,12] },
  "T":     { rate: 1.11,  freq: 4,  currency: "USD", payDay:  1, payMonths: [2,5,8,11] },
  "XOM":   { rate: 3.84,  freq: 4,  currency: "USD", payDay: 10, payMonths: [3,6,9,12] },
  "RTX":   { rate: 2.92,  freq: 4,  currency: "USD", payDay: 3,  payMonths: [3,6,9,12] },  // quarterly: Mar/Jun/Sep/Dec ~3rd, not 26th; rate was stale at $2.60 vs actual $2.92
  "PEP":   { rate: 5.42,  freq: 4,  currency: "USD", payDay:  5, payMonths: [1,4,7,10] },
  "AVGO":  { rate: 21.00, freq: 4,  currency: "USD", payDay: 29, payMonths: [3,6,9,12] },
  "GOOGL": { rate: 0.80,  freq: 4,  currency: "USD", payDay: 17, payMonths: [3,6,9,12] },
  "META":  { rate: 2.00,  freq: 4,  currency: "USD", payDay: 26, payMonths: [3,6,9,12] },
  "PLTR":  { rate: 0, freq: 0, currency: "USD" },
  "AMD":   { rate: 0, freq: 0, currency: "USD" },
  "NFLX":  { rate: 0, freq: 0, currency: "USD" },
  "ADBE":  { rate: 0, freq: 0, currency: "USD" },
  "SHOP":  { rate: 0, freq: 0, currency: "CAD" },
  "CELH":  { rate: 0, freq: 0, currency: "USD" },
  "PANW":  { rate: 0, freq: 0, currency: "USD" },
  "AMZN":  { rate: 0, freq: 0, currency: "USD" },
  "SPCX":  { rate: 0, freq: 0, currency: "USD" },
  "SETM":  { rate: 0, freq: 0, currency: "USD" },
  "SHLD":  { rate: 0, freq: 0, currency: "USD" },
  "SOBO":  { rate: 0, freq: 0, currency: "CAD" },
  "BBD.A": { rate: 0, freq: 0, currency: "CAD" },
  "PWR":   { rate: 0, freq: 0, currency: "CAD" },
  "GRB":   { rate: 0, freq: 0, currency: "CAD" },

};

// ── Fetch from Yahoo Finance v8 chart ─────────────────────────────
// Races both CORS proxies simultaneously and uses whichever responds first
// with valid data, instead of guessing which one is currently faster.
async function raceProxiesForJson(url) {
  const attempts = PROXIES.map(async proxy => {
    const res = await fetch(`${proxy}${encodeURIComponent(url)}`, { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("bad response");
    const data = await res.json();
    if (!data) throw new Error("empty response");
    return data;
  });
  try { return await Promise.any(attempts); } catch { return null; }
}

// Yahoo's chart API gives EX-dividend dates + amounts (not pay dates), and
// its meta block usually has no trailingAnnualDividendRate at all — which is
// why the old live lookup returned "no dividend" for most tickers. So the
// rate is rebuilt from the dividend EVENTS themselves, and the pay date is
// estimated as ex-date + a typical lag (replaced by your own recorded pay
// dates as soon as a holding has history — see dividendEngine.js).
const PAY_LAG_DAYS = { 52: 2, 24: 5, 12: 8, 4: 21, 2: 21, 1: 21 }

async function fetchFromYahoo(symbol, stock = {}) {
  const { toYahooTicker } = await import("./tickerUtils")
  const yahooTicker = toYahooTicker(symbol, stock)
  try {
    const url = `https://query2.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooTicker)}?interval=1d&range=2y&events=div`;
    const data = await raceProxiesForJson(url);
    const result = data?.chart?.result?.[0];
    const meta = result?.meta;
    if (!meta) return null;
    const price = meta.regularMarketPrice;

    // Ex-dates read in UTC (a local-time read can shift the calendar day).
    const evs = Object.values(result?.events?.dividends || {})
      .map(e => ({ ts: e.date * 1000, amount: Number(e.amount) || 0 }))
      .filter(e => e.amount > 0)
      .sort((a, b) => a.ts - b.ts);

    // Only count it as currently paying if the last event is recent enough
    const lastEv = evs[evs.length - 1];
    const ageDays = lastEv ? (Date.now() - lastEv.ts) / 86400000 : Infinity;
    if (!lastEv || ageDays > 400) {
      return { annualRatePerShare: 0, yieldDecimal: 0, price, source: "yahoo_nodiv" };
    }

    let freq = 1;
    if (evs.length >= 2) {
      const gaps = [];
      for (let i = 1; i < evs.length; i++) gaps.push((evs[i].ts - evs[i - 1].ts) / 86400000);
      gaps.sort((a, b) => a - b);
      freq = classifyFrequency(gaps[Math.floor(gaps.length / 2)]);
    }
    // Run-rate: recent per-payment amount × payments per year (captures raises)
    const take = evs.slice(-(freq >= 52 ? 4 : freq >= 12 ? 3 : 1)).map(e => e.amount);
    const perPay = take.reduce((a, b) => a + b, 0) / take.length;
    let rate = perPay * freq;
    if (meta.trailingAnnualDividendRate > 0 && freq <= 4) rate = meta.trailingAnnualDividendRate;
    if (!(rate > 0)) return { annualRatePerShare: 0, yieldDecimal: 0, price, source: "yahoo_nodiv" };

    const lag = PAY_LAG_DAYS[freq] ?? 21;
    const payOf = ts => { const d = new Date(ts + lag * 86400000); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };
    const lastPay = payOf(lastEv.ts);
    const payMonths = freq < 11
      ? [...new Set(evs.filter(e => (Date.now() - e.ts) / 86400000 <= 400).map(e => payOf(e.ts).getMonth() + 1))].sort((a, b) => a - b)
      : null;

    return {
      annualRatePerShare: rate,
      yieldDecimal: price ? rate / price : null,
      price,
      payDay: lastPay.getDate(),
      payDow: freq >= 52 ? lastPay.getDay() : null,
      payMonths,
      frequency: freq,
      lastPayDate: lastPay.toISOString().slice(0, 10),
      lastExDate: new Date(lastEv.ts).toISOString().slice(0, 10),
      payDateIsEstimate: true,
      source: "yahoo",
    };
  } catch { return null; }
}

// ── Ask Groq for dividend data ─────────────────────────────────────
const GROQ_KEY = "groq_api_key";
async function fetchFromGroq(symbols) {
  const key = localStorage.getItem(GROQ_KEY);
  if (!key) return {};
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        max_tokens: 800,
        // gpt-oss-20b is a reasoning model — without this it can spend its
        // whole token budget on internal "thinking" and never actually
        // emit the requested JSON. Low effort keeps it fast and leaves
        // room for the answer.
        reasoning_effort: "low",
        temperature: 0.1,
        messages: [{
          role: "system",
          content: "You are a financial data assistant. Respond ONLY with valid JSON. No markdown, no explanation.",
        }, {
          role: "user",
          content: `For these stock symbols: ${symbols.join(", ")}
Give the current annual dividend per share in the stock's native currency and payment frequency.
Respond with ONLY a JSON object like:
{"AAPL": {"annualRate": 1.00, "frequency": 4, "currency": "USD"}, "TD.TO": {"annualRate": 4.08, "frequency": 4, "currency": "CAD"}}
Use frequency: 12=monthly, 4=quarterly, 2=semi-annual, 1=annual. Use 0 if no dividend.`,
        }],
      }),
    });
    if (!res.ok) return {};
    const data = await res.json();
    const text = data.choices?.[0]?.message?.content || "{}";
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return {};
    return JSON.parse(match[0]);
  } catch { return {}; }
}

// ── Main export: get dividend info for a stock ─────────────────────
// Returns { annualRatePerShare, yieldDecimal, frequency, source }

// ── Shared table lookup (tries plain symbol, then common TSX suffixes) ─
function lookupKnown(symbol) {
  const sym = (symbol || "").toUpperCase()
  return KNOWN_DIVIDENDS[sym]
    || KNOWN_DIVIDENDS[sym + ".TO"]
    || KNOWN_DIVIDENDS[sym + ".UN.TO"]
    || KNOWN_DIVIDENDS[sym + ".UN"]
    || KNOWN_DIVIDENDS[sym.replace(/\.TO$/, "")]
    || KNOWN_DIVIDENDS[sym.replace(/\.UN\.TO$/, "")]
    || KNOWN_DIVIDENDS[sym.replace(/\.UN$/, "")]
    || null
}

// ── Monthly-refreshing live cache ──────────────────────────────────
// The hardcoded KNOWN_DIVIDENDS table above is a manually-curated snapshot
// and will drift out of date (a company raises its dividend, a fund shifts
// its pay day, etc). This cache stores what Yahoo Finance's *actual*
// dividend event history says — real rate, real last-paid date (so pay
// day/day-of-week/frequency are derived from reality, not guessed) — and
// is treated as stale after 30 days so it gets re-checked automatically.
const SCHEDULE_CACHE_KEY  = "dividend_schedule_cache_v3"  // v2: v1 derived pay day/dow using local timezone instead of UTC, corrupting weekly-payer days for users off UTC
const LAST_REFRESH_KEY    = "dividend_data_last_refresh_v3"
const REFRESH_STALE_DAYS  = 30

function loadScheduleCache() {
  try { return JSON.parse(localStorage.getItem(SCHEDULE_CACHE_KEY) || "{}") } catch { return {} }
}
function saveScheduleCache(cache) {
  localStorage.setItem(SCHEDULE_CACHE_KEY, JSON.stringify(cache))
}
function daysSince(isoDate) {
  if (!isoDate) return Infinity
  return (Date.now() - new Date(isoDate).getTime()) / 86400000
}
function freshCacheEntry(symbol) {
  const entry = loadScheduleCache()[(symbol || "").toUpperCase()]
  return entry && daysSince(entry.lastChecked) < REFRESH_STALE_DAYS ? entry : null
}

// Whether a full monthly refresh is due (checked once per app load).
export function isDividendRefreshDue() {
  return daysSince(localStorage.getItem(LAST_REFRESH_KEY)) >= REFRESH_STALE_DAYS
}

// Re-checks live dividend data for every distinct symbol in `stocks`. Only
// call this when isDividendRefreshDue() is true — it makes one live request
// per symbol. Updates the schedule cache (consulted by getPaySchedule and
// getDividendData ahead of the hardcoded table) and returns a map of
// symbol -> fresh data so the caller can decide whether to update each
// stock's own stored annual_dividend/dividend_yield fields too.
export async function refreshDividendScheduleCache(stocks) {
  const cache = loadScheduleCache()
  const symbols = [...new Set((stocks || []).map(s => s.symbol).filter(Boolean))]
  const changes = {}
  for (const sym of symbols) {
    try {
      const stock = stocks.find(s => s.symbol === sym)
      const yahoo = await fetchFromYahoo(sym, stock)
      if (!yahoo) continue // network failure — retry next time, don't cache
      const key = sym.toUpperCase()
      if (yahoo.annualRatePerShare > 0) {
        const prior = cache[key] || {}
        cache[key] = {
          rate:       yahoo.annualRatePerShare,
          payDay:     yahoo.payDay     || prior.payDay     || null,
          payDow:     yahoo.payDow     ?? prior.payDow     ?? null,
          payMonths:  yahoo.payMonths  || prior.payMonths  || null,
          frequency:  yahoo.frequency  || prior.frequency  || null,
          lastPayDate: yahoo.lastPayDate || prior.lastPayDate || null,
          lastExDate: yahoo.lastExDate || null,
          payDateIsEstimate: true,
          lastChecked: new Date().toISOString(),
        }
        changes[sym] = yahoo
      } else {
        // Confirmed non-payer: remember it so it isn't re-queried on every load
        cache[key] = { rate: 0, noDividend: true, lastChecked: new Date().toISOString() }
      }
    } catch { /* leave this symbol's cache untouched, retry next time */ }
  }
  saveScheduleCache(cache)
  localStorage.setItem(LAST_REFRESH_KEY, new Date().toISOString())
  return changes
}

// ── Quick lookup: get the known per-share annual rate for a symbol,
// no network required. Used to independently sanity-check stored data.
export function getKnownRatePerShare(symbol) {
  const fresh = freshCacheEntry(symbol)
  if (fresh && fresh.rate > 0) return fresh.rate
  const known = lookupKnown(symbol)
  return known && known.rate > 0 ? known.rate : null
}

// ── Quick lookup: get payMonths + payDay for a symbol (no network) ─
// Prefers a fresh (< 30 days old) live-derived cache entry per field,
// falling back to the hardcoded table for whatever the cache doesn't have.
// ── Schedules learned from the user's own recorded dividends ─────────
// Set from the dashboard whenever stocks / dividends / transactions change.
let historyProfiles = new Map()
export function setDividendHistory(stocks, dividends, transactions) {
  try { historyProfiles = buildProfiles(stocks, dividends, transactions) } catch { historyProfiles = new Map() }
  return historyProfiles
}
export function getHistoryProfile(symbol) {
  return historyProfiles.get((symbol || "").toUpperCase()) || null
}

// Best available payout profile for a stock record:
//   1. learned from your recorded payments (real pay dates + amounts)
//   2. live Yahoo-derived cache (estimated pay dates)
//   3. hardcoded table
export function getPayoutProfile(stock) {
  const h = getHistoryProfile(stock.symbol)
  if (h && !h.stale) {
    // This account's own recorded amounts win (already what landed in the account).
    // With none of its own, the amount comes from another account's entries and
    // gets this account's withholding (15% on US stocks in a TFSA).
    const own = h.byStock && h.byStock[stock.id]
    const perPay = own != null ? own : h.perPayPerShare * withholdingFactor(stock)
    return { ...h, perPayPerShare: perPay, annualPerShare: perPay * h.freq }
  }
  const annual = parseFloat(stock.annual_dividend) || 0
  const sched = getPaySchedule(stock.symbol)
  const rate = annual > 0 ? annual : (getKnownRatePerShare(stock.symbol) || 0)
  // stored / table / live rates are gross figures; stored rates already carry any withholding applied earlier
  const gross = annual > 0 ? rate : rate * withholdingFactor(stock)
  return profileFromSchedule(stock.symbol, sched, gross)
}

// True when a held stock has no schedule from history/table AND hasn't been
// live-checked in the last 30 days (a confirmed non-payer counts as checked).
export function needsLiveSchedule(stock) {
  if (!(parseFloat(stock.shares) > 0)) return false
  if (getHistoryProfile(stock.symbol)) return false
  if (freshCacheEntry(stock.symbol)) return false
  const sc = getPaySchedule(stock.symbol)
  return !sc.payDay && !sc.payMonths && sc.payDow == null
}

export function getPaySchedule(symbol) {
  const hist = getHistoryProfile(symbol)
  if (hist && !hist.stale) {
    return {
      payMonths: hist.payMonths,
      payDay:    hist.payDays[0] || null,
      payDow:    hist.payDow,
      frequency: hist.freq,
      source: "history",
    }
  }
  const fresh = freshCacheEntry(symbol)
  const known = lookupKnown(symbol)
  return {
    payMonths: (fresh && fresh.payMonths) || (known && known.payMonths) || null,
    payDay:    (fresh && fresh.payDay)    || (known && known.payDay)    || null,
    payDow:    (fresh && fresh.payDow)    || (known && known.payDow)    || null,
    frequency: (fresh && fresh.frequency) || (known && known.freq)      || 4,
    source: fresh ? "live_cache" : "table",
  }
}

// ── Keep stored annual rates in line with what you actually receive ───
// For every held stock whose payments you have recorded, the stored
// annual_dividend (per share) is compared with the rate your own payments
// imply. Stored values often come from a stale built-in table, so when they
// differ by more than 15% the stored value is replaced. Safeguards:
//   • needs enough history (3+ payments for weekly/monthly payers, 2+ for
//     quarterly or less) and the schedule must not be stale
//   • a jump UP of more than 4x is skipped — that points at a recording error
//     (wrong share count / amount), not a real raise
//   • an implied yield above 80% is skipped
// Returns [{ id, symbol, from, annual_dividend, dividend_yield }].
export function syncRatesFromHistory(stocks) {
  const updates = []
  for (const st of stocks || []) {
    if (!(parseFloat(st.shares) > 0)) continue
    const stored = parseFloat(st.annual_dividend) || 0
    if (!(stored > 0)) continue                 // missing/zero rates are handled by enrollDividendPayers
    const hp = getHistoryProfile(st.symbol)
    if (!hp || hp.stale) continue
    const h = getPayoutProfile(st)          // this account's own amount (or withholding-adjusted)
    if (!h || !(h.annualPerShare > 0)) continue
    if (hp.n < (hp.freq >= 12 ? 3 : 2)) continue
    const ratio = h.annualPerShare / stored
    if (Math.abs(ratio - 1) <= 0.15) continue
    if (ratio > 4) continue
    const px = parseFloat(st.current_price) || parseFloat(st.avg_cost) || 0
    const yieldPct = px > 0 ? (h.annualPerShare / px) * 100 : null
    if (yieldPct != null && yieldPct > 80) continue
    updates.push({
      id: st.id, symbol: st.symbol, from: stored,
      annual_dividend: parseFloat(h.annualPerShare.toFixed(4)),
      dividend_yield: yieldPct != null ? parseFloat(yieldPct.toFixed(4)) : (parseFloat(st.dividend_yield) || 0),
    })
  }
  return updates
}

// ── Auto-enrol: find paying stocks the app doesn't know about yet ─────
// Called on load and right after a stock is added. For each held stock with
// no annual_dividend:
//   • if you've recorded payments for it → rate comes from your own history
//   • otherwise one live Yahoo lookup (non-payers are remembered for 30 days)
// Returns [{ id, annual_dividend, dividend_yield, source }] for the caller to save.
export async function enrollDividendPayers(stocks) {
  const updates = []
  const needLive = []
  for (const st of stocks || []) {
    if (!(parseFloat(st.shares) > 0)) continue
    if (parseFloat(st.annual_dividend) > 0) continue
    const h = getHistoryProfile(st.symbol) ? getPayoutProfile(st) : null
    if (h && h.annualPerShare > 0) {
      const px = parseFloat(st.current_price) || parseFloat(st.avg_cost) || 0
      updates.push({
        id: st.id,
        annual_dividend: parseFloat(h.annualPerShare.toFixed(4)),
        dividend_yield: px > 0 ? parseFloat(((h.annualPerShare / px) * 100).toFixed(4)) : st.dividend_yield || 0,
        source: "history",
      })
      continue
    }
    const entry = loadScheduleCache()[(st.symbol || "").toUpperCase()]
    if (entry && daysSince(entry.lastChecked) < REFRESH_STALE_DAYS) {
      if (entry.rate > 0) updates.push({ id: st.id, annual_dividend: parseFloat(entry.rate.toFixed(4)), dividend_yield: st.dividend_yield || 0, source: "live_cache" })
      continue
    }
    needLive.push(st)
  }
  if (needLive.length) {
    const fresh = await refreshDividendScheduleCache(needLive)
    for (const st of needLive) {
      const f = fresh[st.symbol]
      if (f && f.annualRatePerShare > 0) {
        updates.push({
          id: st.id,
          annual_dividend: parseFloat(f.annualRatePerShare.toFixed(4)),
          dividend_yield: f.yieldDecimal ? parseFloat((f.yieldDecimal * 100).toFixed(4)) : 0,
          source: "yahoo",
        })
      }
    }
  }
  return updates
}

export async function getDividendData(symbol, shares, avgCost, stock = {}) {
  // 1. Prefer a fresh live-derived cache entry (real rate + real pay date)
  const fresh = freshCacheEntry(symbol)
  if (fresh && fresh.rate > 0) {
    const annualTotal = fresh.rate * shares;
    const yieldDecimal = avgCost > 0 ? fresh.rate / avgCost : 0;
    return {
      annualRatePerShare: fresh.rate,
      annualTotal,
      payDay:    fresh.payDay    || null,
      payDow:    fresh.payDow    || null,
      payMonths: fresh.payMonths || null,
      yieldDecimal,
      yieldPct: yieldDecimal * 100,
      frequency: fresh.frequency || 4,
      source: "live_cache",
    };
  }

  // 2. Check hardcoded table — try plain symbol first, then with .TO suffix
  const known = lookupKnown(symbol)
  if (known && known.rate > 0) {
    const annualTotal = known.rate * shares;
    const yieldDecimal = avgCost > 0 ? known.rate / avgCost : 0;
    return {
      annualRatePerShare: known.rate,
      annualTotal,
      payDay:    known.payDay    || null,   // day of month (1-31)
      payDow:    known.payDow    || null,   // day of week (0=Sun,5=Fri)
      payMonths: known.payMonths || null,   // array of months [1..12] they pay
      yieldDecimal,
      yieldPct: yieldDecimal * 100,
      frequency: known.freq,
      source: "hardcoded",
    };
  }

  // 3. Try Yahoo Finance v8 chart
  const yahoo = await fetchFromYahoo(symbol, stock);
  if (yahoo && yahoo.annualRatePerShare > 0) {
    return {
      annualRatePerShare: yahoo.annualRatePerShare,
      annualTotal: yahoo.annualRatePerShare * shares,
      yieldDecimal: yahoo.yieldDecimal,
      yieldPct: yahoo.yieldDecimal ? yahoo.yieldDecimal * 100 : 0,
      payDay: yahoo.payDay || null,
      payDow: yahoo.payDow || null,
      frequency: yahoo.frequency || 4, // default quarterly if Yahoo doesn't specify
      source: "yahoo",
    };
  }

  // 4. If Yahoo returned nothing useful, return null (no dividend or data unavailable)
  return null;
}

// ── Batch fetch for multiple symbols using Groq as fallback ───────
export async function getDividendDataBatch(stocks) {
  const results = {};
  const needsGroq = [];

  for (const stock of stocks) {
    const data = await getDividendData(stock.symbol, stock.shares, stock.avg_cost, stock);
    if (data) {
      results[stock.id] = data;
    } else {
      needsGroq.push(stock);
    }
  }

  // For unknowns, try Groq in one batch call
  if (needsGroq.length > 0) {
    const groqData = await fetchFromGroq(needsGroq.map(s => s.symbol));
    for (const stock of needsGroq) {
      const g = groqData[stock.symbol.toUpperCase()] || groqData[stock.symbol];
      if (g && g.annualRate > 0) {
        const annual = g.annualRate * stock.shares;
        const yieldD = stock.avg_cost > 0 ? g.annualRate / stock.avg_cost : 0;
        results[stock.id] = {
          annualRatePerShare: g.annualRate,
          annualTotal: annual,
          yieldDecimal: yieldD,
          yieldPct: yieldD * 100,
          frequency: g.frequency || 4,
          source: "groq",
        };
      }
    }
  }

  return results;
}
