/**
 * Dividend engine — learns each holding's REAL payout schedule and amounts
 * from the dividends the user has actually recorded, then projects forward.
 *
 * Why: public data (Yahoo chart) only gives ex-dividend dates, never pay
 * dates, and the hardcoded table drifts. Your own entries ARE pay dates.
 *
 * Frequencies used here: 52 weekly, 24 semi-monthly, 12 monthly,
 * 4 quarterly, 2 semi-annual, 1 annual.
 */

const DAY = 86400000

const pad = n => String(n).padStart(2, "0")
export const toISO = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const parseISO = s => {
  const [y, m, d] = String(s).slice(0, 10).split("-").map(Number)
  return new Date(y, m - 1, d)
}
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate()
const median = a => {
  if (!a.length) return 0
  const s = [...a].sort((x, y) => x - y), n = s.length
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2
}
const mode = a => {
  const c = {}
  a.forEach(x => { c[x] = (c[x] || 0) + 1 })
  return Number(Object.entries(c).sort((x, y) => y[1] - x[1])[0]?.[0])
}

// Roundhill weekly funds: ex-date Thursday, pay date Friday (checked against the
// published distribution history). Your own entries land on random weekdays
// (whenever you record them), so the learned weekday can't be trusted for these.
const WEEKLY_PAY_DOW = { QDTE: 5, XDTE: 5, RDTE: 5 }

// US withholding tax: dividends from US-listed securities held in a TFSA lose 15%
// at source (an RRSP is exempt under the Canada–US treaty; Canadian-listed
// securities are not affected). Applied wherever the app works from GROSS
// per-share figures (declared amounts, built-in table, live web data). Amounts
// learned from what you actually recorded are already what landed in the account.
export const US_TFSA_WITHHOLDING = 0.85
export function isUsListed(stock) {
  return !!stock?.symbol && !/\.(TO|NE|V|CN)$/i.test(stock.symbol) && (stock.currency || "USD") === "USD"
}
export function withholdingFactor(stock) {
  return String(stock?.account_type || "").toUpperCase() === "TFSA" && isUsListed(stock) ? US_TFSA_WITHHOLDING : 1
}

// Per-share amount to expect for the next payment from past per-share amounts
// (oldest → newest): average of the last few for frequent payers, the last
// payment for steady ones (ignoring a one-off spike).
export function estimatePerPay(vals, freq) {
  const last = vals[vals.length - 1]
  if (freq >= 12) {
    const r = vals.slice(-(freq >= 52 ? 4 : 3))
    return r.reduce((a, b) => a + b, 0) / r.length
  }
  const prev = vals.slice(-4, -1)
  const med = median(prev)
  return prev.length >= 2 && med > 0 && Math.abs(last - med) / med > 0.35 ? median([...prev, last]) : last
}

export function classifyFrequency(medianGapDays) {
  if (medianGapDays <= 10) return 52
  if (medianGapDays <= 20) return 24
  if (medianGapDays <= 45) return 12
  if (medianGapDays <= 110) return 4
  if (medianGapDays <= 220) return 2
  return 1
}

// Weekend pay dates roll to the next business day.
function rollBusinessDay(d) {
  const dow = d.getDay()
  if (dow === 6) return addDays(d, 2)
  if (dow === 0) return addDays(d, 1)
  return d
}

// Shares held on a date, rebuilt from transactions when they reconcile with
// the current share count; otherwise fall back to the current count.
function sharesAt(stock, txs, iso) {
  const cur = parseFloat(stock.shares) || 0
  if (!txs || !txs.length) return cur
  const sign = t => (String(t.type).toLowerCase() === "buy" ? 1 : -1) * (parseFloat(t.shares) || 0)
  const net = txs.reduce((s, t) => s + sign(t), 0)
  if (Math.abs(net - cur) > 0.0001) return cur
  const s = txs.filter(t => (t.date || "") <= iso).reduce((a, t) => a + sign(t), 0)
  return s > 0 ? s : cur
}

/**
 * Build one profile per SYMBOL from recorded dividends.
 * Returns Map<SYMBOL, profile>. Needs >= 2 recorded payments.
 */
export function buildProfiles(stocks, dividends, transactions = [], today = new Date()) {
  const bySymbol = new Map()
  for (const st of stocks || []) {
    if (!st.symbol) continue
    const k = st.symbol.toUpperCase()
    if (!bySymbol.has(k)) bySymbol.set(k, [])
    bySymbol.get(k).push(st)
  }
  const txByStock = new Map()
  for (const t of transactions || []) {
    if (!txByStock.has(t.stock_id)) txByStock.set(t.stock_id, [])
    txByStock.get(t.stock_id).push(t)
  }
  const divByStock = new Map()
  for (const d of dividends || []) {
    if (!d.stock_id || !d.date || !(parseFloat(d.amount) > 0)) continue
    if (!divByStock.has(d.stock_id)) divByStock.set(d.stock_id, [])
    divByStock.get(d.stock_id).push(d)
  }

  const profiles = new Map()
  const horizon = toISO(addDays(today, -430)) // ~14 months of history

  for (const [sym, recs] of bySymbol) {
    // date -> { amount, shares } summed across accounts that logged that date
    const byDate = new Map()
    const ownByStock = new Map()   // stock id -> Map(date -> {amount, shares}): each account's own entries
    for (const st of recs) {
      const txs = txByStock.get(st.id) || []
      const own = new Map()
      ownByStock.set(st.id, own)
      for (const d of divByStock.get(st.id) || []) {
        const iso = d.date.slice(0, 10)
        if (iso < horizon) continue
        const sh = sharesAt(st, txs, iso)
        if (!(sh > 0)) continue
        const e = byDate.get(iso) || { amount: 0, shares: 0 }
        e.amount += parseFloat(d.amount); e.shares += sh
        byDate.set(iso, e)
        const o = own.get(iso) || { amount: 0, shares: 0 }
        o.amount += parseFloat(d.amount); o.shares += sh
        own.set(iso, o)
      }
    }
    const isos = [...byDate.keys()].sort()
    if (isos.length < 2) continue
    const pays = isos.map(iso => {
      const e = byDate.get(iso)
      return { iso, d: parseISO(iso), perShare: e.amount / e.shares }
    })
    const gaps = []
    for (let i = 1; i < pays.length; i++) gaps.push((pays[i].d - pays[i - 1].d) / DAY)
    const freq = classifyFrequency(median(gaps))
    // Weekly / semi-monthly need more evidence — two nearby entries (e.g. the
    // same payout logged under two accounts) must not look like a weekly payer.
    if (pays.length < (freq >= 52 ? 4 : freq >= 24 ? 3 : 2)) continue
    const last = pays[pays.length - 1]

    // Stale: far past the expected next payment → dividend likely stopped
    const interval = 365 / freq
    const stale = (today - last.d) / DAY > interval * 2.2 + 20

    // Amount per payment (per share)
    const perPay = estimatePerPay(pays.map(p => p.perShare), freq)

    // Schedule shape
    const recentPays = pays.slice(-6)
    const profile = {
      symbol: sym, freq, n: pays.length, stale,
      lastDate: last.iso, perPayPerShare: perPay, annualPerShare: perPay * freq,
      payDow: null, payDays: [], payMonths: null, source: "history",
    }
    if (freq === 52) {
      profile.payDow = WEEKLY_PAY_DOW[sym] ?? mode(pays.slice(-8).map(p => p.d.getDay()))
    } else if (freq === 24) {
      const lo = recentPays.map(p => p.d.getDate()).filter(x => x <= 15)
      const hi = recentPays.map(p => p.d.getDate()).filter(x => x > 15)
      if (lo.length && hi.length) profile.payDays = [Math.round(median(lo)), Math.round(median(hi))]
      else profile.payDays = [] // biweekly drift → step by 14 days from last
    } else if (freq === 12) {
      profile.payDays = [Math.round(median(recentPays.map(p => p.d.getDate())))]
    } else {
      profile.payDays = [Math.round(median(pays.slice(-3).map(p => p.d.getDate())))]
      const step = 12 / freq
      const lm = last.d.getMonth()
      profile.payMonths = Array.from({ length: freq }, (_, i) => ((lm + step * (i + 1)) % 12) + 1).sort((a, b) => a - b)
    }
    // Each account's own per-payment amount (an RRSP and a TFSA holding the same
    // symbol can receive different amounts per share, e.g. after US withholding)
    profile.byStock = {}
    for (const [id, own] of ownByStock) {
      const vals = [...own.keys()].sort().map(k => own.get(k).amount / own.get(k).shares)
      if (vals.length >= 2) profile.byStock[id] = estimatePerPay(vals, freq)
    }
    profiles.set(sym, profile)
  }
  return profiles
}

/**
 * Turn a table/live schedule (no history) into the same profile shape.
 * Returns null when there isn't enough to place payments on a calendar.
 */
export function profileFromSchedule(symbol, sched, annualPerShare) {
  if (!sched || !(annualPerShare > 0)) return null
  const freq = sched.frequency || 4
  const f = freq >= 50 ? 52 : freq >= 24 ? 24 : freq >= 11 ? 12 : freq >= 3 ? 4 : freq >= 1.5 ? 2 : 1
  const p = {
    symbol: (symbol || "").toUpperCase(), freq: f, n: 0, stale: false, lastDate: null,
    perPayPerShare: annualPerShare / f, annualPerShare,
    payDow: sched.payDow ?? null, payDays: [], payMonths: sched.payMonths || null,
    source: sched.source || "table",
  }
  if (f === 52) { if (p.payDow == null) p.payDow = 5; return p }
  if (f === 24) { p.payDays = sched.payDay ? [sched.payDay, sched.payDay + 15 > 28 ? 28 : sched.payDay + 15] : [7, 22]; return p }
  if (f === 12) { p.payDays = [sched.payDay || 15]; return p }
  if (!p.payMonths) return null // can't guess which months
  p.payDays = [sched.payDay || 15]
  return p
}

/**
 * Projected payment dates in [from, to] (inclusive), as
 * [{ date: "YYYY-MM-DD", perShare }]. Never returns dates on/before the
 * last recorded payment.
 */
export function projectProfile(profile, from, to) {
  if (!profile || profile.stale) return []
  const out = []
  const lastD = profile.lastDate ? parseISO(profile.lastDate) : null
  const push = d => {
    const r = rollBusinessDay(d)
    if (r < from || r > to) return
    if (lastD && r <= lastD) return
    out.push({ date: toISO(r), perShare: profile.perPayPerShare })
  }
  const monthsIn = fn => {
    let y = from.getFullYear(), m = from.getMonth() - 1
    const endKey = to.getFullYear() * 12 + to.getMonth() + 1
    while (y * 12 + m <= endKey) { fn(y + Math.floor(m / 12), ((m % 12) + 12) % 12); m++ }
  }
  const at = (y, m, day) => new Date(y, m, Math.min(day, daysInMonth(y, m)))

  if (profile.freq === 52) {
    let d = new Date(from)
    while (d.getDay() !== profile.payDow) d = addDays(d, 1)
    for (; d <= to; d = addDays(d, 7)) push(d)
  } else if (profile.freq === 24) {
    if (profile.payDays.length === 2) {
      monthsIn((y, m) => profile.payDays.forEach(day => push(at(y, m, day))))
    } else if (lastD) {
      for (let d = addDays(lastD, 14); d <= to; d = addDays(d, 14)) push(d)
    }
  } else if (profile.freq === 12) {
    monthsIn((y, m) => push(at(y, m, profile.payDays[0])))
  } else {
    const months = profile.payMonths || []
    monthsIn((y, m) => { if (months.includes(m + 1)) push(at(y, m, profile.payDays[0])) })
  }
  return out.sort((a, b) => a.date.localeCompare(b.date))
}

/** True if a dividend for this stock was already recorded near `iso`. */
export function isRecordedNear(recordedISOs, iso, freq) {
  const d = parseISO(iso)
  const tol = freq >= 50 ? 3 : freq >= 24 ? 5 : freq >= 12 ? 12 : 25
  return recordedISOs.some(r => Math.abs((parseISO(r) - d) / DAY) <= tol)
}
