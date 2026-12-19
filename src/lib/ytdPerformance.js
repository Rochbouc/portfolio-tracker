/**
 * Current-year portfolio performance.
 *
 * The chart starts at 0 on January 1 and follows the year using REAL daily
 * closing prices (not "today's price applied to the past"). Every January 1 it
 * starts over automatically because the year is simply the current calendar year.
 *
 * Definitions (all in the display currency):
 *   V(d)       market value of the holdings on day d  (shares held that day × close × FX)
 *   F(d)       net purchases on day d  (buys − sells at their transaction price)
 *   D(d)       dividends received on day d
 *   Result(d)  = V(d) − V(start) − ΣF + ΣD           ← the year's gain/loss in dollars
 *   Return(d)  = chain-linked daily returns, flows removed (time-weighted)
 *
 * Deposits/withdrawals of cash never enter the result: only what the holdings
 * did does. Cash balances are not part of this chart.
 */

const pad = n => String(n).padStart(2, "0")
const isoOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

function ffillOnto(dates, points) {
  // points: sorted [[iso, value], ...]  →  value on each date (last known; first known before the start)
  const out = new Array(dates.length)
  if (!points || points.length === 0) return out.fill(null)
  let j = 0
  let last = points[0][1]
  for (let i = 0; i < dates.length; i++) {
    while (j < points.length && points[j][0] <= dates[i]) { last = points[j][1]; j++ }
    out[i] = last
  }
  return out
}

/**
 * @param {object} o
 * @param {Array}  o.stocks
 * @param {Array}  o.transactions
 * @param {Array}  o.dividends
 * @param {Object} o.series        { [yahooTicker]: [[iso, close], …] } plus "USDCAD", "SP500", "TSX"
 * @param {(stock)=>string} o.tickerOf   stock → key into o.series
 * @param {Object} o.livePrices    { [symbol]: price } – used for the final point so the chart ends at today's value
 * @param {string} o.globalCurrency "CAD" | "USD"
 * @param {number} o.fallbackFx    USD→CAD when no FX history is available
 * @param {Date}   o.today
 * @param {number} o.year
 */
export function computeYearPerformance({
  stocks = [], transactions = [], dividends = [], series = {}, tickerOf = s => s.symbol,
  livePrices = {}, globalCurrency = "CAD", fallbackFx = 1.37, today = new Date(), year = null,
}) {
  const yr = year ?? today.getFullYear()
  const startISO = `${yr - 1}-12-31`            // baseline = last close of the previous year
  const todayISO = isoOf(today)

  // ── trading dates: union of every holding's trading days this year ──
  const dateSet = new Set()
  const missing = []
  for (const s of stocks) {
    const pts = series[tickerOf(s)]
    if (!pts || pts.length === 0) { missing.push(s.symbol); continue }
    for (const [d] of pts) if (d > startISO && d <= todayISO) dateSet.add(d)
  }
  const tradingDates = [...dateSet].sort()
  if (tradingDates.length === 0) return { points: [], summary: null, accounts: [], missing: [...new Set(missing)] }
  const dates = [startISO, ...tradingDates]
  const last = dates.length - 1

  // ── FX per date ──
  const fxSeries = ffillOnto(dates, series.USDCAD)
  const fxAt = i => fxSeries[i] || fallbackFx
  const toDisp = (amt, cur, i) => {
    if (!amt) return 0
    if ((cur || "USD") === globalCurrency) return amt
    if (globalCurrency === "CAD") return amt * fxAt(i)        // USD → CAD
    return amt / fxAt(i)                                      // CAD → USD
  }

  // ── transactions, per stock ──
  const txByStock = {}
  for (const t of transactions) (txByStock[t.stock_id] = txByStock[t.stock_id] || []).push(t)
  const sign = t => (t.type === "buy" ? 1 : t.type === "sell" ? -1 : 0) * (parseFloat(t.shares) || 0)

  // index of the trading day a calendar date belongs to: first trading day on/after it
  const dayIndexOf = iso => {
    if (iso <= startISO) return 0
    let lo = 1, hi = last
    if (iso > dates[last]) return last              // after the last trading day (e.g. today before close)
    while (lo < hi) { const m = (lo + hi) >> 1; if (dates[m] >= iso) hi = m; else lo = m + 1 }
    return lo
  }

  const accounts = [...new Set(stocks.map(s => s.account_type || "Other"))].sort()
  const mk = () => ({ V: new Array(dates.length).fill(0), F: new Array(dates.length).fill(0), D: new Array(dates.length).fill(0) })
  const total = mk()
  const byAcct = Object.fromEntries(accounts.map(a => [a, mk()]))

  for (const s of stocks) {
    const acct = s.account_type || "Other"
    const txs = (txByStock[s.id] || []).slice().sort((a, b) => (a.date || "").localeCompare(b.date || ""))
    const netAll = txs.reduce((n, t) => n + sign(t), 0)
    const opening = (parseFloat(s.shares) || 0) - netAll        // shares not explained by transactions
    const px = ffillOnto(dates, series[tickerOf(s)])
    const noHistory = px[0] == null
    const live = livePrices[s.symbol]

    // shares held on each trading day
    let sh = opening, k = 0
    for (let i = 0; i < dates.length; i++) {
      while (k < txs.length && (txs[k].date || "").slice(0, 10) <= dates[i]) { sh += sign(txs[k]); k++ }
      let price = px[i]
      if (i === last && live > 0) price = live
      if (price == null) price = live > 0 ? live : (parseFloat(s.current_price) || parseFloat(s.avg_cost) || 0)
      if (noHistory && live > 0) price = live                    // flat line: contributes no result
      const v = toDisp(Math.max(0, sh) * price, s.currency, i)
      total.V[i] += v; byAcct[acct].V[i] += v
    }

    // flows inside the year
    for (const t of txs) {
      const d = (t.date || "").slice(0, 10)
      if (!d || d <= startISO || d > todayISO) continue
      const i = dayIndexOf(d)
      const p = parseFloat(t.price) || px[i] || 0
      const amt = toDisp(sign(t) * p, s.currency, i)
      total.F[i] += amt; byAcct[acct].F[i] += amt
    }
  }

  // dividends received this year (attributed to the holding's account)
  const stockById = Object.fromEntries(stocks.map(s => [s.id, s]))
  let dividendsYtd = 0
  for (const d of dividends) {
    const s = stockById[d.stock_id]
    const day = (d.date || "").slice(0, 10)
    if (!day || day <= startISO || day > todayISO) continue
    const i = dayIndexOf(day)
    const amt = toDisp(parseFloat(d.amount) || 0, d.currency || s?.currency || "CAD", i)
    total.D[i] += amt
    // entries with no holding behind them (e.g. "MISC") count toward the total only
    if (s) byAcct[s.account_type || "Other"].D[i] += amt
    dividendsYtd += amt
  }

  // ── walk the days ──
  const walk = ({ V, F, D }) => {
    const res = [0], ret = [0]
    let cumF = 0, cumD = 0, growth = 1
    for (let i = 1; i < dates.length; i++) {
      cumF += F[i]; cumD += D[i]
      res.push(V[i] - V[0] - cumF + cumD)
      const prev = V[i - 1]
      const r = prev > 0 ? (V[i] - prev - F[i] + D[i]) / prev : 0
      growth *= 1 + r
      ret.push((growth - 1) * 100)
    }
    return { res, ret, cumF, cumD }
  }
  const T = walk(total)
  const A = Object.fromEntries(accounts.map(a => [a, walk(byAcct[a])]))

  // benchmarks (price index, % since the last close of last year)
  const bench = key => {
    const v = ffillOnto(dates, series[key])
    return v[0] ? v.map(x => (x / v[0] - 1) * 100) : null
  }
  const sp = bench("SP500"), tsx = bench("TSX")

  const label = iso => { const [y, m, d] = iso.split("-").map(Number); return new Date(y, m - 1, d).toLocaleDateString("en-CA", { month: "short", day: "numeric" }) }
  const points = dates.map((iso, i) => {
    const p = { iso, date: i === 0 ? "Jan 1" : label(iso), "Total Portfolio": Math.round(T.res[i]), "Total Portfolio %": +T.ret[i].toFixed(2) }
    accounts.forEach(a => { p[a] = Math.round(A[a].res[i]); p[`${a} %`] = +A[a].ret[i].toFixed(2) })
    if (sp) p["S&P 500 %"] = +sp[i].toFixed(2)
    if (tsx) p["TSX %"] = +tsx[i].toFixed(2)
    return p
  })

  const priceResult = total.V[last] - total.V[0] - T.cumF
  return {
    points, accounts, missing: [...new Set(missing)],
    hasSp: !!sp, hasTsx: !!tsx,
    summary: {
      year: yr, startValue: total.V[0], endValue: total.V[last], netPurchases: T.cumF,
      priceResult, dividends: dividendsYtd, totalResult: priceResult + dividendsYtd,
      returnPct: T.ret[last], startISO, endISO: dates[last],
    },
  }
}

/**
 * Positions that were sold completely and then removed from the holdings list
 * still earned (or lost) money earlier in the year. Rebuild them from their
 * transactions so that part of the year is not lost: returns `stocks` plus a
 * zero-share entry for every removed holding that traded this year.
 */
export function withSoldPositions(stocks, transactions, year) {
  const known = new Set(stocks.map(s => s.id))
  const first = `${year}-01-01`
  const byId = {}
  for (const t of transactions || []) {
    if (!t.stock_id || known.has(t.stock_id) || !t.symbol) continue
    ;(byId[t.stock_id] = byId[t.stock_id] || []).push(t)
  }
  const extra = []
  for (const [id, txs] of Object.entries(byId)) {
    if (!txs.some(t => (t.date || "").slice(0, 10) >= first)) continue
    const lastTx = txs.slice().sort((a, b) => (a.date || "").localeCompare(b.date || "")).pop()
    extra.push({
      id, symbol: lastTx.symbol, name: lastTx.stock_name || lastTx.symbol,
      account_type: lastTx.account_type || "Other",
      currency: /\.(TO|NE|V|CN)$/i.test(lastTx.symbol) ? "CAD" : "USD",
      shares: 0, current_price: parseFloat(lastTx.price) || 0, sold: true,
    })
  }
  return extra.length ? [...stocks, ...extra] : stocks
}
