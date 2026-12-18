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
