/**
 * Declared (confirmed) distributions published by ETF issuers — exact ex-date,
 * pay date and amount per unit. Produced daily by scripts/fetch-declared-dividends.mjs
 * (run in GitHub Actions) and served as /declared-dividends.json from the same
 * site, so there is no CORS proxy and no API key involved.
 */
let entries = []
let loadPromise = null

export function loadDeclaredDividends() {
  if (!loadPromise) {
    const hour = Math.floor(Date.now() / 3600000)
    loadPromise = fetch(`${import.meta.env.BASE_URL}declared-dividends.json?h=${hour}`)
      .then(r => (r.ok ? r.json() : { entries: [] }))
      .catch(() => ({ entries: [] }))
      .then(j => { entries = Array.isArray(j.entries) ? j.entries : []; return entries })
  }
  return loadPromise
}

// Declared entries for one stock record. USD-listed units use the ".U" ticker.
export function declaredFor(stock, fromISO = null) {
  if (!entries.length || !stock?.symbol) return []
  const base = stock.symbol.toUpperCase().replace(/\.(TO|NE|V|CN)$/, "")
  const wanted = stock.currency === "USD" ? `${base}.U` : base
  return entries.filter(e => e.symbol === wanted && (!fromISO || e.payDate >= fromISO))
}
