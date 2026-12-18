// Parsers for ETF issuers' monthly distribution announcements.
// Input is plain text (HTML already stripped). Output: array of
// { symbol, issuer, frequency, exDate, payDate, amount, currency, note? }
// Dates are ISO (YYYY-MM-DD). Every parser returns [] if it can't find
// what it expects — it never guesses.

const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 }
const pad = n => String(n).padStart(2, "0")

// "December 4, 2026" | "Dec. 4, 2026" -> "2026-12-04"
export function parseLongDate(s) {
  const m = /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(s || "")
  if (!m) return null
  const mo = MONTHS[m[1].slice(0, 3).toLowerCase()]
  return mo ? `${m[3]}-${pad(mo)}-${pad(+m[2])}` : null
}
// "11/06/2026" (MM/DD/YYYY) -> "2026-11-06"
export function parseSlashDate(s) {
  const m = /(\d{2})\/(\d{2})\/(\d{4})/.exec(s || "")
  return m ? `${m[3]}-${m[1]}-${m[2]}` : null
}

export function htmlToText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&amp;/g, "&").replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#36;|&dollar;/g, "$")
    .replace(/[|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

const DATE_LONG = "[A-Za-z]{3,9}\\.?\\s+\\d{1,2},?\\s+\\d{4}"

// ── Hamilton ──────────────────────────────────────────────────────────
// Table A (monthly/quarterly): ticker, $amount, frequency. One ex-date and
// one "on or about <date>" pay date in the text.
// Table B (semi-monthly): ticker, then rows of  ex(MM/DD/YYYY) pay $amount;
// extra rows for the same ETF omit the ticker.
export function parseHamilton(text) {
  const t = htmlToText(text)
  const out = []
  const bIdx = t.search(/Table B/i)
  const tableA = bIdx >= 0 ? t.slice(0, bIdx) : t
  const tableB = bIdx >= 0 ? t.slice(bIdx) : ""

  const exM = new RegExp(`ex-dividend date[^.]{0,80}?anticipated to be (${DATE_LONG})`, "i").exec(tableA)
  const payM = new RegExp(`on or about (${DATE_LONG})`, "i").exec(tableA)
  const exDate = exM ? parseLongDate(exM[1]) : null
  const payDate = payM ? parseLongDate(payM[1]) : null

  if (exDate && payDate) {
    const re = /\b([A-Z]{3,5}(?:\.U)?)\s+\$(\d\.\d{3,4})\s+(Monthly|Quarterly)\b/g
    let m
    while ((m = re.exec(tableA))) {
      out.push({
        symbol: m[1], issuer: "hamilton", frequency: m[3].toLowerCase(),
        exDate, payDate, amount: parseFloat(m[2]),
        currency: m[1].endsWith(".U") ? "USD" : "CAD",
      })
    }
  }

  if (tableB) {
    const re = /(?:\b([A-Z]{3,5}(?:\.U)?)\s+)?(\d{2}\/\d{2}\/\d{4})\s+(\d{2}\/\d{2}\/\d{4})\s+\$(\d\.\d{3,4})/g
    let cur = null, m
    while ((m = re.exec(tableB))) {
      if (m[1]) cur = m[1]
      if (!cur) continue
      const ex = parseSlashDate(m[2]), pay = parseSlashDate(m[3])
      if (!ex || !pay) continue
      out.push({
        symbol: cur, issuer: "hamilton", frequency: "semi-monthly",
        exDate: ex, payDate: pay, amount: parseFloat(m[4]),
        currency: cur.endsWith(".U") ? "USD" : "CAD",
      })
    }
  }
  return out
}

// ── Harvest ───────────────────────────────────────────────────────────
// One sentence gives the pay date / record date / ex-date for the whole
// table; rows are "TICKER $0.2700 per unit|share".
export function parseHarvest(text) {
  const t = htmlToText(text)
  const sent = new RegExp(
    `will be paid on or about (${DATE_LONG}) to (?:securityholders|unitholders) of record on (${DATE_LONG})(?:,? with (?:an )?ex-dividend(?: date)?(?: of)? (${DATE_LONG}))?`, "i"
  ).exec(t)
  if (!sent) return []
  const payDate = parseLongDate(sent[1])
  const exDate = parseLongDate(sent[3] || sent[2])
  if (!payDate || !exDate) return []

  // Rows live after the first sentence; stop before the special-distribution note
  let body = t.slice(sent.index + sent[0].length)
  const cut = body.search(/Special one-time Distribution|For additional information/i)
  if (cut > 0) body = body.slice(0, cut)

  const out = [], seen = new Set()
  const re = /\b([A-Z]{3,5}(?:\.U)?)\s+\$(\d+\.\d{3,4})\s+per\s+(?:unit|share)\b/g
  let m
  while ((m = re.exec(body))) {
    if (seen.has(m[1])) continue
    seen.add(m[1])
    out.push({
      symbol: m[1], issuer: "harvest", frequency: "monthly",
      exDate, payDate, amount: parseFloat(m[2]),
      currency: m[1].endsWith(".U") ? "USD" : "CAD",
    })
  }
  return out
}

// ── Global X Canada ───────────────────────────────────────────────────
// Rows: TICKER  <ETF name>  ex(MM/DD/YYYY)  pay(MM/DD/YYYY)  CAD|USD  $amount  TSX|CBOE
// Units sold in another currency (".U", ".F", ".V") repeat only
// "TICKER CAD $amount TSX" and share the dates of the row above.
// Tables: "Table I – Monthly", "Table II – Semi-Monthly", "Table I A – Quarterly".
// "…Reinvested Distributions" tables are non-cash and are skipped.
export function parseGlobalX(text) {
  const t = htmlToText(text)
  const heads = []
  for (const m of t.matchAll(/Table\s+[IVX]+\s*[AB]?\s*[–-]\s*([A-Za-z\- ]{4,40}?)\s+Distributions/g)) {
    heads.push({ idx: m.index, label: m[1].trim().toLowerCase() })
  }
  const headAt = i => { let h = null; for (const x of heads) if (x.idx <= i) h = x; return h }

  const rows = []
  const main = /\b([A-Z]{3,5}(?:\.[A-Z])?)\s+Global X [^$]{0,160}?(\d{2}\/\d{2}\/\d{4})\s+(\d{2}\/\d{2}\/\d{4})\s+(CAD|USD)\s+\$(\d+\.\d{3,5})\s+(?:TSX|CBOE|NEO|CSE|NYSE)\b/g
  const alt = /\b([A-Z]{3,5}\.[A-Z])\s+(CAD|USD)\s+\$(\d+\.\d{3,5})\s+(?:TSX|CBOE|NEO|CSE|NYSE)\b/g
  for (const m of t.matchAll(main)) rows.push({ idx: m.index, sym: m[1], ex: m[2], pay: m[3], cur: m[4], amt: m[5], full: true })
  for (const m of t.matchAll(alt)) rows.push({ idx: m.index, sym: m[1], cur: m[2], amt: m[3], full: false })
  rows.sort((a, b) => a.idx - b.idx)

  const out = []
  let last = null
  for (const r of rows) {
    if (r.full) last = { ex: parseSlashDate(r.ex), pay: parseSlashDate(r.pay) }
    if (!last || !last.ex || !last.pay) continue
    const h = headAt(r.idx)
    if (!h || /reinvest/.test(h.label)) continue
    const frequency = /semi/.test(h.label) ? "semi-monthly" : /quarter/.test(h.label) ? "quarterly" : /annual/.test(h.label) ? "annual" : "monthly"
    out.push({
      symbol: r.sym, issuer: "globalx", frequency,
      exDate: last.ex, payDate: last.pay, amount: parseFloat(r.amt), currency: r.cur,
    })
  }
  return out
}

// ── Evolve ────────────────────────────────────────────────────────────
// UltraYield ETFs (BIGY, CANY, …) pay twice a month: a row with the ticker,
// then a second row with only the dates and amount.
// "Evolve Funds" (UTES, …) pay monthly: one ex-date / pay date sentence for
// the whole table, rows are  TICKER[ TICKER.B TICKER.U]  $amt[ USD $amt]  Monthly.
export function parseEvolve(text) {
  const t = htmlToText(text)
  const out = []
  const split = t.search(/Evolve Funds\s+Ticker\s+Symbol/i)
  const ultra = split >= 0 ? t.slice(0, split) : t
  const funds = split >= 0 ? t.slice(split) : ""
  const intro = split >= 0 ? t.slice(Math.max(0, split - 900), split) : ""

  const re = new RegExp(`(?:\\b([A-Z]{3,5})\\s+)?(${DATE_LONG})\\s+(${DATE_LONG})\\s+\\$(\\d\\.\\d{3,5})`, "g")
  let cur = null, m
  while ((m = re.exec(ultra))) {
    if (m[1] && !["ETF", "USD", "CAD"].includes(m[1])) cur = m[1]
    if (!cur) continue
    const ex = parseLongDate(m[2]), pay = parseLongDate(m[3])
    if (!ex || !pay) continue
    out.push({ symbol: cur, issuer: "evolve", frequency: "semi-monthly", exDate: ex, payDate: pay, amount: parseFloat(m[4]), currency: "CAD" })
  }

  if (funds) {
    const exM = new RegExp(`all other Evolve Funds,? the ex-dividend date and record date is anticipated to be (${DATE_LONG})`, "i").exec(intro)
      || new RegExp(`ex-dividend date and record date[^.]{0,200}?anticipated to be (${DATE_LONG})`, "i").exec(intro)
    const payM = new RegExp(`Evolve Funds on record date will receive cash distributions payable on or about (${DATE_LONG})`, "i").exec(intro)
    const exDate = exM ? parseLongDate(exM[1]) : null
    const payDate = payM ? parseLongDate(payM[1]) : null
    if (exDate && payDate) {
      const row = /((?:[A-Z]{3,5}(?:\.[A-Z])?\s+){1,5})((?:(?:USD\s+)?\$\d\.\d{3,5}\s+){1,4})((?:(?:Monthly|Quarterly|Annually|Semi-Annually)\s*){1,4})/g
      const stop = new Set(["ETF", "USD", "CAD", "FUND", "INDEX"])
      for (const r of funds.matchAll(row)) {
        const amts = [...r[2].matchAll(/(USD\s+)?\$(\d\.\d{3,5})/g)].map(a => ({ usd: !!a[1], amt: parseFloat(a[2]) }))
        const freqs = r[3].trim().split(/\s+/)
        let syms = r[1].trim().split(/\s+/).filter(s => !stop.has(s))
        syms = syms.slice(-amts.length)
        if (syms.length !== amts.length) continue
        syms.forEach((s, i) => out.push({
          symbol: s, issuer: "evolve", frequency: (freqs[i] || freqs[0] || "Monthly").toLowerCase().replace(/ly$/, "ly"),
          exDate, payDate, amount: amts[i].amt, currency: amts[i].usd || s.endsWith(".U") ? "USD" : "CAD",
        }))
      }
    }
  }
  return out
}

// ── Massive (formerly Polygon.io) — US stocks & ETFs ──────────────────
// Maps /v3/reference/dividends records. Only regular (CD) and special (SC)
// cash dividends are kept; capital-gain distributions are dropped.
const MASSIVE_FREQ = { 52: "weekly", 24: "semi-monthly", 12: "monthly", 4: "quarterly", 2: "semi-annual", 1: "annual" }
export function mapMassiveRecords(results) {
  const out = []
  for (const r of results || []) {
    const symbol = r.ticker, exDate = r.ex_dividend_date, payDate = r.pay_date
    const amount = Number(r.cash_amount ?? r.amount)
    if (!symbol || !exDate || !payDate || !(amount > 0)) continue
    if (r.dividend_type && !["CD", "SC"].includes(r.dividend_type)) continue
    out.push({
      symbol, issuer: "massive", market: "US",
      frequency: r.dividend_type === "SC" ? "special" : (MASSIVE_FREQ[r.frequency] || "monthly"),
      exDate, payDate, amount, currency: r.currency || "USD",
    })
  }
  return out
}
