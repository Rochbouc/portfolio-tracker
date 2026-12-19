/**
 * Declared (confirmed) distributions: exact ex-date, pay date and amount per unit.
 *   - declared-dividends.json : Canadian ETF issuers (Hamilton, Harvest, Global X, Evolve)
 *   - declared-us.json        : US stocks & ETFs from the Massive (Polygon) dividends API
 * Both are produced daily by scripts/fetch-declared-dividends.mjs (GitHub Actions)
 * and served from the same site — no CORS proxy, no API key in the browser.
 */
import { withholdingFactor } from "./dividendEngine"

let entries = []
let loadPromise = null

const FREQ = { weekly: 52, "semi-monthly": 24, monthly: 12, quarterly: 4, "semi-annual": 2, annual: 1, special: 1 }
export const declaredFreq = e => FREQ[e.frequency] || 12

export function loadDeclaredDividends() {
  if (!loadPromise) {
    const hour = Math.floor(Date.now() / 3600000)
    const get = name => fetch(`${import.meta.env.BASE_URL}${name}?h=${hour}`)
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
    loadPromise = Promise.all([get("declared-dividends.json"), get("declared-us.json")]).then(([ca, us]) => {
      const issuers = Array.isArray(ca?.entries) ? ca.entries : []
      const usRows = Array.isArray(us?.entries)
        ? us.entries.map(([symbol, exDate, payDate, amount, frequency, currency]) =>
            ({ symbol, exDate, payDate, amount, frequency, currency: currency || "USD", issuer: "massive", market: "US" }))
        : []
      entries = [...issuers, ...usRows]
      return entries
    })
  }
  return loadPromise
}

// Declared entries for one stock record.
//  - Canadian issuer entries match by base ticker (".U" units for USD holdings)
//  - US entries match only plain US symbols (no .TO/.NE suffix), so TD on the
//    NYSE can never be confused with TD.TO
export function declaredFor(stock, fromISO = null) {
  if (!entries.length || !stock?.symbol) return []
  const sym = stock.symbol.toUpperCase()
  const hasSuffix = /\.(TO|NE|V|CN)$/.test(sym)
  const base = sym.replace(/\.(TO|NE|V|CN)$/, "")
  const wanted = stock.currency === "USD" ? `${base}.U` : base
  return entries.filter(e =>
    (e.market === "US" ? (!hasSuffix && e.symbol === base) : e.symbol === wanted) &&
    (!fromISO || e.payDate >= fromISO))
}

/**
 * What you actually receive vs. what is declared. Declared amounts are gross;
 * what lands in your account can be lower (e.g. withholding tax) — your own
 * QDTE entries run ~15% under the declared amount. Compares your recorded
 * payments with the declared ones (within 4 days) and returns the typical ratio
 * so projected/suggested amounts match your real cash. Returns 1 when your
 * entries agree with the declared amounts (as they do for the Canadian ETFs),
 * or when there are fewer than 2 comparable payments.
 */
export function learnedNetFactor(recorded, declared, shares) {
  if (!recorded?.length || !declared?.length || !(shares > 0)) return 1
  const ratios = []
  for (const d of recorded) {
    if (!d.date || !(d.amount > 0)) continue
    let best = null
    for (const e of declared) {
      const gap = Math.abs((Date.parse(d.date.slice(0, 10)) - Date.parse(e.payDate)) / 864e5)
      if (gap <= 4 && (!best || gap < best.gap)) best = { gap, e }
    }
    if (best && best.e.amount > 0) ratios.push(d.amount / (best.e.amount * shares))
  }
  if (ratios.length < 2) return 1
  ratios.sort((a, b) => a - b)
  const med = ratios[Math.floor(ratios.length / 2)]
  if (Math.abs(med - 1) <= 0.03) return 1
  return med >= 0.5 && med <= 1.03 ? Math.round(med * 1000) / 1000 : 1
}

/**
 * Factor applied to declared (gross) amounts for one stock record:
 * the smaller of the withholding rule (15% on US stocks in a TFSA) and what your
 * own entries show you really receive. So an account that already records net
 * amounts isn't reduced twice, and an account that receives less than declared
 * for another reason (as QDTE does) still matches your cash.
 */
export function netFactor(recorded, declared, shares, stock = null) {
  return Math.min(withholdingFactor(stock), learnedNetFactor(recorded, declared, shares))
}
