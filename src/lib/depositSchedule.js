/**
 * Scheduling rules for automatic deposits (pure date logic, no app imports).
 *
 * rule = {
 *   id, account_type, currency, amount, active,
 *   frequency: "weekly" | "biweekly" | "semimonthly" | "monthly",
 *   weekday (0=Sun..6=Sat)  – weekly / biweekly
 *   days: [d1, d2]          – semimonthly (day of month; 31 = last day)
 *   day: n                  – monthly     (31 = last day)
 *   from: "YYYY-MM-DD"      – first possible deposit date
 *   until: "YYYY-MM-DD"|""  – optional last date
 *   lastApplied: "YYYY-MM-DD"|""
 * }
 */
const pad = n => String(n).padStart(2, "0")
const parse = s => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d) }
const fmt = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return fmt(d) }
const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate()
const dayDiff = (a, b) => Math.round((parse(a) - parse(b)) / 86400000)

export const FREQUENCIES = [
  ["weekly", "Every week"],
  ["biweekly", "Every 2 weeks"],
  ["semimonthly", "Twice a month"],
  ["monthly", "Once a month"],
]

/** All deposit dates for a rule within [fromISO, toISO] (also bounded by rule.from / rule.until). */
export function occurrences(rule, fromISO, toISO) {
  const start = rule.from && rule.from > fromISO ? rule.from : fromISO
  const end = rule.until && rule.until < toISO ? rule.until : toISO
  if (!start || !end || start > end) return []
  const out = []

  if (rule.frequency === "weekly") {
    for (let d = start, n = 0; d <= end && n < 4000; d = addDays(d, 1), n++) if (parse(d).getDay() === rule.weekday) out.push(d)
  } else if (rule.frequency === "biweekly") {
    let anchor = rule.from
    for (let i = 0; i < 7 && parse(anchor).getDay() !== rule.weekday; i++) anchor = addDays(anchor, 1)
    let k = Math.max(0, Math.ceil(dayDiff(start, anchor) / 14))
    for (let d = addDays(anchor, 14 * k); d <= end && out.length < 4000; d = addDays(d, 14)) if (d >= start) out.push(d)
  } else if (rule.frequency === "semimonthly" || rule.frequency === "monthly") {
    const days = rule.frequency === "monthly" ? [rule.day] : [...(rule.days || [])].sort((a, b) => a - b)
    const s = parse(start), e = parse(end)
    for (let y = s.getFullYear(), m = s.getMonth(); y * 12 + m <= e.getFullYear() * 12 + e.getMonth(); m++) {
      if (m > 11) { m = 0; y++ }
      for (const day of days) {
        const d = fmt(new Date(y, m, Math.min(Math.max(1, day | 0), daysInMonth(y, m))))
        if (d >= start && d <= end && !out.includes(d)) out.push(d)
      }
    }
  }
  return out.sort()
}

/** Next deposit date strictly after `afterISO` (looks ~13 months ahead), or null. */
export function nextOccurrence(rule, afterISO) {
  if (!rule.active) return null
  return occurrences(rule, addDays(afterISO, 1), addDays(afterISO, 400))[0] || null
}

/**
 * Which deposits are due (on or before today) and have not been applied yet.
 * Nothing on/before `baseAsOfISO` is ever generated: that date is the checkpoint your
 * yearly contribution total was reconciled to, so earlier money is already counted.
 * Returns { due: [{ rule, date, id }], rules: updatedRules }.
 */
export function planDeposits(rules, existingIds, todayISO, baseAsOfISO = "") {
  const due = [], next = []
  for (const r of rules || []) {
    if (!r.active || !r.from) { next.push(r); continue }
    const floors = [r.from]
    if (r.lastApplied) floors.push(addDays(r.lastApplied, 1))
    if (baseAsOfISO) floors.push(addDays(baseAsOfISO, 1))
    const floor = floors.sort().pop()
    const dates = occurrences(r, floor, todayISO).slice(0, 120)      // safety cap per run
    for (const date of dates) {
      const id = `auto_${r.id}_${date}`
      if (!existingIds.has(id)) due.push({ rule: r, date, id })
    }
    next.push(dates.length ? { ...r, lastApplied: dates[dates.length - 1] } : r)
  }
  return { due, rules: next }
}
