// Fetches the latest ETF distribution announcements (Hamilton, Harvest),
// parses ex-date / pay date / amount per unit, and writes
// public/declared-dividends.json for the app to read.
// Runs in GitHub Actions before `vite build` (daily). Never fails the build:
// if a source is down or its layout changed, that source is skipped.
import fs from "node:fs"
import { parseHamilton, parseHarvest, parseGlobalX, parseEvolve, mapMassiveRecords } from "./declaredParsers.mjs"

const OUT = new URL("../public/declared-dividends.json", import.meta.url)
const OUT_US = new URL("../public/declared-us.json", import.meta.url)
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

async function globalx(log) {
  const found = new Set()
  try {
    const list = await get("https://www.globalx.ca/category/press-releases")
    const re = /https:\/\/www\.globalx\.ca\/news\/press-releases\/global-x-announces-[a-z]+-\d{4}-[a-z-]*distributions-for-its-suite-of-etfs/g
    for (const m of list.matchAll(re)) if (!m[0].includes("estimated")) found.add(m[0])
  } catch (e) { log.push(`globalx listing: ${e.message}`) }
  for (const { month, year } of monthSlots()) {
    for (const mid of ["monthly-upcoming-semi-monthly", "quarterly-monthly-upcoming-semi-monthly"])
      found.add(`https://www.globalx.ca/news/press-releases/global-x-announces-${month}-${year}-${mid}-distributions-for-its-suite-of-etfs`)
  }
  const wanted = monthSlots().map(s => `${s.month}-${s.year}`)
  const out = []
  for (const url of [...found].filter(u => wanted.some(w => u.includes(w)))) {
    try {
      const entries = parseGlobalX(await get(url))
      if (entries.length) { entries.forEach(e => out.push({ ...e, source: url })); log.push(`globalx ok ${entries.length} <- ${url}`) }
    } catch (e) { /* slug guess that doesn't exist */ }
  }
  return out
}

async function evolve(log) {
  const found = new Set()
  try {
    const list = await get("https://evolveetfs.com/news/")
    const re = /https?:\/\/evolveetfs\.com\/\d{4}\/\d{2}\/evolve-announces-[a-z]+-\d{4}-distributions[^"'\s)<]*\//g
    for (const m of list.matchAll(re)) found.add(m[0].replace("http://", "https://"))
  } catch (e) { log.push(`evolve listing: ${e.message}`) }
  for (const { month, year } of monthSlots()) {
    const mm = String(MONTHS.indexOf(month) + 1).padStart(2, "0")
    const prev = MONTHS.indexOf(month) === 0 ? `${year - 1}/12` : `${year}/${String(MONTHS.indexOf(month)).padStart(2, "0")}`
    for (const path of [`${year}/${mm}`, prev])
      found.add(`https://evolveetfs.com/${path}/evolve-announces-${month}-${year}-distributions-for-ultrayield-etfs-and-certain-evolve-funds/`)
  }
  const wanted = monthSlots().map(s => `${s.month}-${s.year}`)
  const out = []
  for (const url of [...found].filter(u => wanted.some(w => u.includes(w)))) {
    try {
      const entries = parseEvolve(await get(url))
      if (entries.length) { entries.forEach(e => out.push({ ...e, source: url })); log.push(`evolve ok ${entries.length} <- ${url}`) }
    } catch (e) { /* guessed path doesn't exist */ }
  }
  return out
}

// US stocks & ETFs (incl. Roundhill QDTE/XDTE): Massive (formerly Polygon.io)
// official dividends API — declared ex-date, pay date and amount for the whole
// US market in one go. Needs a free API key in the MASSIVE_API_KEY repo secret;
// without it this step is skipped. The key is never printed or shipped to the site.
const sleep = ms => new Promise(r => setTimeout(r, ms))
async function massiveGet(url, log) {
  for (let i = 0; i < 5; i++) {
    const res = await fetch(url, { headers: { "User-Agent": UA } })
    if (res.status === 429) { await sleep(15000); continue }   // free plan: 5 requests / minute
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    return res.json()
  }
  throw new Error("rate limited")
}
async function massive(log) {
  const key = process.env.MASSIVE_API_KEY
  if (!key) { log.push("massive: MASSIVE_API_KEY not set - US declared dividends skipped"); return null }
  const iso = d => d.toISOString().slice(0, 10)
  const now = Date.now()
  const from = iso(new Date(now - 14 * 864e5)), to = iso(new Date(now + 45 * 864e5))
  for (const base of ["https://api.polygon.io/v3/reference/dividends", "https://api.massive.com/v3/reference/dividends"]) {
    try {
      let url = `${base}?ex_dividend_date.gte=${from}&ex_dividend_date.lte=${to}&limit=1000&sort=ex_dividend_date&order=asc&apiKey=${key}`
      const all = []
      let pages = 0
      while (url && pages < 30) {
        const j = await massiveGet(url, log)
        all.push(...mapMassiveRecords(j.results)); pages++
        url = j.next_url ? (j.next_url.includes("apiKey=") ? j.next_url : `${j.next_url}&apiKey=${key}`) : null
        if (url) await sleep(13000)
      }
      if (all.length) { log.push(`massive ok ${all.length} records, ${pages} page(s) via ${new URL(base).host}`); return all }
      log.push(`massive: ${new URL(base).host} returned no records`)
    } catch (e) { log.push(`massive ${new URL(base).host}: ${e.message}`) }
  }
  return null
}

const log = []
let entries = []
for (const fn of [hamilton, harvest, globalx, evolve]) {
  try { entries = entries.concat(await fn(log)) } catch (e) { log.push(`${fn.name} failed: ${e.message}`) }
}
// de-duplicate (same symbol + pay date + amount)
const seen = new Set()
entries = entries.filter(e => { const k = `${e.symbol}|${e.payDate}|${e.amount}`; if (seen.has(k)) return false; seen.add(k); return true })
entries.sort((a, b) => a.payDate.localeCompare(b.payDate) || a.symbol.localeCompare(b.symbol))

// US dividends -> public/declared-us.json (compact rows: symbol, ex, pay, amount, frequency, currency)
try {
  const us = await massive(log)
  if (us && us.length) {
    fs.mkdirSync(new URL("../public/", import.meta.url), { recursive: true })
    fs.writeFileSync(OUT_US, JSON.stringify({ generatedAt: new Date().toISOString(), entries: us.map(e => [e.symbol, e.exDate, e.payDate, e.amount, e.frequency, e.currency]) }))
    console.log(`Wrote ${us.length} US declared dividend entries`)
  }
} catch (e) { log.push(`massive failed: ${e.message}`) }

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
