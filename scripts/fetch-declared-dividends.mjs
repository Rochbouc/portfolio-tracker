// Fetches the latest ETF distribution announcements (Hamilton, Harvest),
// parses ex-date / pay date / amount per unit, and writes
// public/declared-dividends.json for the app to read.
// Runs in GitHub Actions before `vite build` (daily). Never fails the build:
// if a source is down or its layout changed, that source is skipped.
import fs from "node:fs"
import { parseHamilton, parseHarvest } from "./declaredParsers.mjs"

const OUT = new URL("../public/declared-dividends.json", import.meta.url)
const UA = "Mozilla/5.0 (compatible; portfolio-tracker/1.0; personal use)"
const MONTHS = ["january","february","march","april","may","june","july","august","september","october","november","december"]

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html" }, redirect: "follow" })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

// previous, current and next month (the "November" release, published ~23 Nov,
// carries the pay dates for early December)
function monthSlots(now = new Date()) {
  return [-1, 0, 1].map(d => {
    const x = new Date(now.getFullYear(), now.getMonth() + d, 1)
    return { month: MONTHS[x.getMonth()], year: x.getFullYear() }
  })
}

async function hamilton(log) {
  const found = new Set()
  try {
    const list = await get("https://hamiltonetfs.com/category/press-releases/hdiv-press-releases/")
    const re = /https:\/\/hamiltonetfs\.com\/hamilton-etfs-announces-[a-z]+-\d{4}-monthly[^"'\s)<]*cash-distributions[^"'\s)<]*\//g
    for (const m of list.matchAll(re)) found.add(m[0])
  } catch (e) { log.push(`hamilton listing: ${e.message}`) }
  // slug guesses as a fallback
  for (const { month, year } of monthSlots()) {
    for (const mid of ["monthly-upcoming-semi-monthly", "monthly-quarterly-upcoming-semi-monthly"])
      found.add(`https://hamiltonetfs.com/hamilton-etfs-announces-${month}-${year}-${mid}-cash-distributions/`)
  }
  const wanted = monthSlots().map(s => `${s.month}-${s.year}`)
  const urls = [...found].filter(u => wanted.some(w => u.includes(w)))
  const out = []
  for (const url of urls) {
    try {
      const entries = parseHamilton(await get(url))
      if (entries.length) { entries.forEach(e => out.push({ ...e, source: url })); log.push(`hamilton ok ${entries.length} <- ${url}`) }
    } catch (e) { /* 404 for a slug guess is normal */ }
  }
  return out
}

async function harvest(log) {
  const out = []
  for (const { month, year } of monthSlots()) {
    for (const slug of [
      `harvest-high-income-shares-etfs-announces-${month}-${year}-distributions`,
      `harvest-etfs-announces-${month}-${year}-distributions`,
    ]) {
      const url = `https://harvestportfolios.com/${slug}/`
      try {
        const entries = parseHarvest(await get(url))
        if (entries.length) { entries.forEach(e => out.push({ ...e, source: url })); log.push(`harvest ok ${entries.length} <- ${url}`) }
      } catch (e) { /* not published yet / different slug */ }
    }
  }
  return out
}

const log = []
let entries = []
for (const fn of [hamilton, harvest]) {
  try { entries = entries.concat(await fn(log)) } catch (e) { log.push(`${fn.name} failed: ${e.message}`) }
}
// de-duplicate (same symbol + pay date + amount)
const seen = new Set()
entries = entries.filter(e => { const k = `${e.symbol}|${e.payDate}|${e.amount}`; if (seen.has(k)) return false; seen.add(k); return true })
entries.sort((a, b) => a.payDate.localeCompare(b.payDate) || a.symbol.localeCompare(b.symbol))

// Keep the previous file if this run found nothing (e.g. a source was down)
let previous = null
try { previous = JSON.parse(fs.readFileSync(OUT, "utf8")) } catch {}
if (entries.length === 0 && previous?.entries?.length) {
  console.log("No entries parsed — keeping previous declared-dividends.json")
  console.log(log.join("\n"))
  process.exit(0)
}
fs.mkdirSync(new URL("../public/", import.meta.url), { recursive: true })
fs.writeFileSync(OUT, JSON.stringify({ generatedAt: new Date().toISOString(), entries }, null, 1))
console.log(`Wrote ${entries.length} declared dividend entries`)
console.log(log.join("\n"))
