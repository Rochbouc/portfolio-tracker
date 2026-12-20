import { toYahooTicker } from "./tickerUtils"
import { fetchYahooChart, mapLimit } from "./yahooFetch"
import { ensureAnalystEstimate, getCachedEstimate, getLastGroqError } from "./analystEstimate"
import { getGroqKey } from "./groq"

const CACHE_KEY = "intrinsic_stats_cache_v1"       // per ticker, refreshed once a day
const today = () => new Date().toISOString().slice(0, 10)
const read = () => { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") } catch { return {} } }

/** price, 200-day average and 52-week range per holding, by symbol. */
export async function loadStats(stocks, { onProgress, force = false } = {}) {
  const cache = read()
  const bySym = new Map()
  for (const s of stocks) if (s.shares > 0 && s.symbol && !bySym.has(s.symbol)) bySym.set(s.symbol, s)
  const todo = [...bySym.values()].filter(s => force || cache[toYahooTicker(s.symbol, s)]?.day !== today())
  let done = bySym.size - todo.length
  onProgress?.(done, bySym.size)
  await mapLimit(todo, 6, async s => {
    const t = toYahooTicker(s.symbol, s)
    const data = await fetchYahooChart(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(t)}?interval=1d&range=1y`)
    const r = data?.chart?.result?.[0]
    if (r) {
      const closes = (r.indicators?.quote?.[0]?.close || []).filter(x => x != null && isFinite(x))
      cache[t] = {
        day: today(), price: r.meta?.regularMarketPrice ?? closes[closes.length - 1] ?? null,
        sma200: closes.length >= 200 ? closes.slice(-200).reduce((a, b) => a + b, 0) / 200 : null,
        low: r.meta?.fiftyTwoWeekLow ?? Math.min(...closes), high: r.meta?.fiftyTwoWeekHigh ?? Math.max(...closes),
      }
    }
    onProgress?.(++done, bySym.size)
  })
  try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)) } catch { /* quota */ }
  const out = {}
  for (const s of bySym.values()) { const c = cache[toYahooTicker(s.symbol, s)]; if (c) out[s.symbol] = c }
  return out
}

export function cachedEstimates(stocks) {
  const out = {}
  for (const s of stocks) { const e = s.symbol && getCachedEstimate(s.symbol); if (e) out[s.symbol] = e }
  return out
}

/**
 * Ask the AI for analyst targets for holdings that don't have one yet (saved for 30 days).
 * One at a time with a short pause (Groq's free plan limits requests per minute);
 * stops straight away if the key is rejected.
 */
export async function fillEstimates(stocks, stats, { onProgress, shouldStop } = {}) {
  if (!getGroqKey()) return { done: 0, error: { kind: "no_key", message: "No Groq API key saved. Add one in Settings → AI Assistant." } }
  const todo = []
  const seen = new Set()
  for (const s of stocks) if (s.shares > 0 && s.symbol && !seen.has(s.symbol) && !getCachedEstimate(s.symbol)) { seen.add(s.symbol); todo.push(s) }
  let done = 0
  for (const s of todo) {
    if (shouldStop?.()) break
    const st = stats[s.symbol] || {}
    const price = st.price ?? s.current_price
    if (!(price > 0)) { onProgress?.(++done, todo.length); continue }
    const est = await ensureAnalystEstimate(s.symbol, s.name, price, st.low, st.high, st.sma200, s.currency || "USD")
    if (!est) {
      const err = getLastGroqError()
      if (err && (err.kind === "invalid_key" || err.kind === "no_key" || err.kind === "model")) return { done, error: err }
    }
    onProgress?.(++done, todo.length)
    await new Promise(r => setTimeout(r, 2200))
  }
  return { done, error: null }
}
