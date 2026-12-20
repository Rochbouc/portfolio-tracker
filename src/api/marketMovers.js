/**
 * Top market performers over the past month, from REAL prices (no AI, no API key).
 * Universe: ~110 large US companies (S&P 100 plus well-known growth names) and
 * ~60 large Canadian companies (TSX 60 and similar). One Yahoo request each,
 * results cached for 6 hours.
 */
import { fetchYahooChart, mapLimit } from "./yahooFetch"

export const US_UNIVERSE = [
  "AAPL","MSFT","NVDA","AMZN","GOOGL","META","TSLA","AVGO","BRK-B","LLY","JPM","V","UNH","XOM","MA","COST","HD","PG","JNJ","ABBV",
  "NFLX","BAC","CRM","CVX","WMT","KO","MRK","AMD","PEP","ORCL","ADBE","TMO","LIN","MCD","CSCO","ACN","ABT","WFC","DHR","TXN",
  "GE","QCOM","INTU","CAT","VZ","AMGN","PM","IBM","NOW","UBER","ISRG","NEE","SPGI","RTX","GS","BKNG","AXP","PFE","T","LOW",
  "HON","UNP","MS","BLK","ELV","PGR","COP","DE","ETN","SYK","PLTR","C","LMT","BA","MDT","ADP","MU","PANW","GILD","ANET",
  "CB","BMY","AMAT","KLAC","LRCX","CRWD","SBUX","INTC","MMM","CVS","MDLZ","SO","DUK","CL","TGT","DIS","NKE","PYPL","SNOW","NET",
  "DDOG","COIN","HOOD","MSTR","SMCI","ARM","RKLB","AFRM","SOFI","MRVL",
]
export const CA_UNIVERSE = [
  "RY.TO","TD.TO","BNS.TO","BMO.TO","CM.TO","NA.TO","SHOP.TO","ENB.TO","CNQ.TO","SU.TO","CNR.TO","CP.TO","TRP.TO","BN.TO","BAM.TO",
  "ATD.TO","CSU.TO","NTR.TO","ABX.TO","AEM.TO","WPM.TO","FNV.TO","TECK-B.TO","MFC.TO","SLF.TO","GWO.TO","IFC.TO","POW.TO","FTS.TO",
  "EMA.TO","H.TO","T.TO","BCE.TO","RCI-B.TO","QSR.TO","DOL.TO","L.TO","MRU.TO","WN.TO","OTEX.TO","TOU.TO","CVE.TO","IMO.TO","PPL.TO",
  "WCN.TO","TRI.TO","CCO.TO","FM.TO","LUN.TO","K.TO","KEY.TO","GIB-A.TO","CAR-UN.TO","REI-UN.TO","ARX.TO","MEG.TO","WCP.TO","BB.TO",
  "LSPD.TO","DSG.TO","ATZ.TO","NVEI.TO","CLS.TO","WELL.TO","PRMW.TO","ELD.TO","OR.TO","EQX.TO","BTE.TO","TVE.TO",
]

const CACHE_KEY = "market_movers_cache_v1"
const TTL_MS = 6 * 3600e3

/** Past-month return from daily closes: first close of the window → latest price. */
export function monthReturn(closes, live) {
  const c = (closes || []).filter(x => x != null && isFinite(x) && x > 0)
  if (c.length < 10) return null
  const last = live > 0 ? live : c[c.length - 1]
  return { start: c[0], last, pct: (last / c[0] - 1) * 100 }
}

async function one(ticker) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1mo`
  const data = await fetchYahooChart(url)
  const r = data?.chart?.result?.[0]
  if (!r) return null
  const m = monthReturn(r.indicators?.quote?.[0]?.close, r.meta?.regularMarketPrice)
  if (!m) return null
  return {
    symbol: ticker.replace("-", "."), yahoo: ticker,
    name: r.meta?.shortName || r.meta?.longName || ticker,
    return_pct: m.pct, price: m.last, start: m.start,
    reason: `${m.last.toFixed(2)} now vs ${m.start.toFixed(2)} a month ago`,
  }
}

export async function loadMarketMovers({ onProgress, force = false } = {}) {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null")
    if (!force && c && Date.now() - c.at < TTL_MS) return { ...c, cached: true }
  } catch { /* ignore */ }
  const all = [...US_UNIVERSE.map(t => ["us", t]), ...CA_UNIVERSE.map(t => ["ca", t])]
  const res = await mapLimit(all, 6, async ([mkt, t]) => { const r = await one(t); return r ? { ...r, mkt } : null }, onProgress)
  const ok = res.filter(Boolean)
  const sortDesc = l => l.sort((a, b) => b.return_pct - a.return_pct)
  const out = {
    at: Date.now(), total: all.length, failed: all.length - ok.length,
    us: sortDesc(ok.filter(x => x.mkt === "us")), ca: sortDesc(ok.filter(x => x.mkt === "ca")),
  }
  if (ok.length > 0) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(out)) } catch { /* quota */ } }
  return out
}
