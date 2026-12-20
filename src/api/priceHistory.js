/**
 * Daily closing prices for the current-year performance chart.
 *
 * One Yahoo chart request per ticker, from the last days of the previous year
 * (so January 1 has a real baseline close) to today. Results are cached in
 * localStorage per ticker and refreshed once a day, so opening the dashboard
 * repeatedly does not re-download anything.
 */
const PROXIES = [
  "https://portfolio-tracker-proxy.boucher-roch.workers.dev/?url=",
  "https://api.allorigins.win/raw?url=",
  "https://api.codetabs.com/v1/proxy/?quest=",
  "https://corsproxy.io/?url=",
]
const CACHE_KEY = "ytd_price_history_v1"          // device-only cache (not synced)

// keys the calculation expects in addition to the stock tickers
export const SPECIAL = { USDCAD: "CAD=X", SP500: "^GSPC", TSX: "^GSPTSE" }

async function viaProxy(proxy, url) {
  const res = await fetch(`${proxy}${encodeURIComponent(url)}`, { headers: { Accept: "application/json" } })
  if (!res.ok) throw new Error("bad response")
  const data = await res.json()
  if (!data?.chart?.result?.[0]) throw new Error("empty")
  return data
}

// Your own proxy first (one request per ticker); only if it fails are the public
// fallbacks raced. (Racing all four every time would send 4× the requests.)
async function raceProxies(url) {
  try { return await viaProxy(PROXIES[0], url) } catch { /* fall through */ }
  try { return await Promise.any(PROXIES.slice(1).map(p => viaProxy(p, url))) } catch { return null }
}

function parse(data) {
  const r = data?.chart?.result?.[0]
  const ts = r?.timestamp, close = r?.indicators?.quote?.[0]?.close
  if (!ts || !close) return null
  const off = r.meta?.gmtoffset || 0                       // exchange-local calendar day
  const pts = []
  for (let i = 0; i < ts.length; i++) {
    const c = close[i]
    if (c == null || !isFinite(c)) continue
    pts.push([new Date((ts[i] + off) * 1000).toISOString().slice(0, 10), c])
  }
  return pts.length ? pts : null
}

function readCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}") } catch { return {} } }
function writeCache(c) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)) } catch { /* quota: just refetch next time */ } }

/**
 * @param {string[]} tickers  Yahoo tickers (stocks) — special series are always added
 * @param {number}   year
 * @param {(done:number,total:number)=>void} onProgress
 * @param {boolean}  force    ignore today's cache
 * @returns {{ series: Object, failed: string[] }}
 */
export async function loadYearHistory({ tickers, year, onProgress, force = false }) {
  const today = new Date().toISOString().slice(0, 10)
  const cache = readCache()
  if (cache.year !== year) { cache.year = year; cache.items = {} }
  cache.items = cache.items || {}

  const wanted = [...new Set([...tickers, ...Object.values(SPECIAL)])]
  const todo = wanted.filter(t => force || !cache.items[t] || cache.items[t].day !== today)
  const p1 = Math.floor(Date.UTC(year - 1, 11, 20) / 1000)
  const p2 = Math.floor(Date.now() / 1000) + 86400

  let done = wanted.length - todo.length
  onProgress?.(done, wanted.length)
  const queue = [...todo]
  const failed = []
  const worker = async () => {
    while (queue.length) {
      const t = queue.shift()
      const enc = encodeURIComponent(t)
      // 1st try: exact dates. 2nd try (illiquid / odd tickers sometimes fail the first form): a plain 2-year range.
      let pts = parse(await raceProxies(`https://query2.finance.yahoo.com/v8/finance/chart/${enc}?interval=1d&period1=${p1}&period2=${p2}`))
      if (!pts) {
        const wide = parse(await raceProxies(`https://query1.finance.yahoo.com/v8/finance/chart/${enc}?interval=1d&range=2y`))
        pts = wide ? wide.filter(([d]) => d >= `${year - 1}-12-15`) : null
        if (pts && pts.length === 0) pts = null
      }
      if (pts) cache.items[t] = { day: today, pts }
      else failed.push(t)
      done++; onProgress?.(done, wanted.length)
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker))
  writeCache(cache)

  const series = {}
  for (const t of tickers) if (cache.items[t]) series[t] = cache.items[t].pts
  for (const [key, ticker] of Object.entries(SPECIAL)) if (cache.items[ticker]) series[key] = cache.items[ticker].pts
  // a failed refresh falls back to the last cached copy (kept above) — only truly missing ones are "failed"
  return { series, failed: failed.filter(t => !cache.items[t]) }
}
