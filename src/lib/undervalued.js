/**
 * Which of your holdings trade at least `threshold`% below their intrinsic value.
 * Same rule as the stock detail panel:
 *   intrinsic value = analyst target average (AI estimate) if there is one,
 *                     otherwise the 200-day average price × 1.10
 *   upside          = (intrinsic − price) ÷ price
 */
const CA_SUFFIX = /\.(TO|NE|V|CN)$/i

export function intrinsicOf(estimate, sma200) {
  if (estimate?.targetAvg > 0) return { value: estimate.targetAvg, basis: "Analyst target" }
  if (sma200 > 0) return { value: sma200 * 1.10, basis: "200-day avg × 1.10" }
  return null
}

/**
 * @param stocks    holdings (one record per account)
 * @param prices    live prices { [symbol]: { price } }
 * @param stats     { [symbol]: { price, sma200 } }
 * @param estimates { [symbol]: { targetAvg } }
 */
export function buildUndervalued({ stocks = [], prices = {}, stats = {}, estimates = {}, threshold = 10 }) {
  const bySym = new Map()
  for (const s of stocks) {
    if (!(s.shares > 0) || !s.symbol) continue
    const g = bySym.get(s.symbol) || { symbol: s.symbol, name: s.name || s.symbol, currency: s.currency || "USD", accounts: [], shares: 0, stock: s }
    g.shares += s.shares
    if (s.account_type && !g.accounts.includes(s.account_type)) g.accounts.push(s.account_type)
    bySym.set(s.symbol, g)
  }
  const rows = [], noData = []
  for (const g of bySym.values()) {
    const price = prices[g.symbol]?.price ?? stats[g.symbol]?.price ?? g.stock.current_price
    const iv = intrinsicOf(estimates[g.symbol], stats[g.symbol]?.sma200)
    if (!(price > 0) || !iv) { noData.push(g.symbol); continue }
    const upside = ((iv.value - price) / price) * 100
    if (upside > threshold) rows.push({ ...g, price, intrinsic: iv.value, basis: iv.basis, upside, canadian: CA_SUFFIX.test(g.symbol) || g.currency === "CAD" })
  }
  rows.sort((a, b) => b.upside - a.upside)
  return { all: rows, ca: rows.filter(r => r.canadian), us: rows.filter(r => !r.canadian), noData, checked: bySym.size }
}
