// Fetch a Yahoo chart URL through a CORS proxy. Your own proxy first (one request);
// only if it fails are the public fallbacks raced.
const WORKER = "https://portfolio-tracker-proxy.boucher-roch.workers.dev/?url="
const FALLBACKS = [
  "https://api.allorigins.win/raw?url=",
  "https://api.codetabs.com/v1/proxy/?quest=",
  "https://corsproxy.io/?url=",
]

async function via(proxy, url) {
  const res = await fetch(`${proxy}${encodeURIComponent(url)}`, { headers: { Accept: "application/json" } })
  if (!res.ok) throw new Error("bad response")
  const data = await res.json()
  if (!data?.chart?.result?.[0]) throw new Error("empty")
  return data
}

export async function fetchYahooChart(url) {
  try { return await via(WORKER, url) } catch { /* fall through */ }
  try { return await Promise.any(FALLBACKS.map(p => via(p, url))) } catch { return null }
}

// Run `fn` over `items` with limited concurrency; reports progress.
export async function mapLimit(items, limit, fn, onProgress) {
  const out = new Array(items.length)
  let next = 0, done = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
      onProgress?.(++done, items.length)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return out
}
