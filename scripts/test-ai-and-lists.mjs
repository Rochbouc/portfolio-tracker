// node scripts/test-ai-and-lists.mjs   (uses vite to load the app's modules)
import assert from 'node:assert'
import { createServer } from 'vite'
const store = {}
globalThis.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v) }, removeItem: k => { delete store[k] } }
const server = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' })
const L = await server.ssrLoadModule('/src/lib/undervalued.js')
const G = await server.ssrLoadModule('/src/api/groq.js')
const M = await server.ssrLoadModule('/src/api/marketMovers.js')
const I = await server.ssrLoadModule('/src/api/intrinsicData.js')

// ── 1) undervalued rule ────────────────────────────────────────────
const stocks = [
  { id: 1, symbol: 'RY.TO', name: 'Royal Bank', currency: 'CAD', shares: 10, account_type: 'TFSA' },
  { id: 2, symbol: 'RY.TO', name: 'Royal Bank', currency: 'CAD', shares: 5, account_type: 'RRSP' },     // same stock, 2nd account
  { id: 3, symbol: 'MSFT', name: 'Microsoft', currency: 'USD', shares: 3, account_type: 'TFSA' },
  { id: 4, symbol: 'AAPL', name: 'Apple', currency: 'USD', shares: 4, account_type: 'RRSP' },
  { id: 5, symbol: 'ENB.TO', name: 'Enbridge', currency: 'CAD', shares: 50, account_type: 'RRSP' },
  { id: 6, symbol: 'NODATA', name: 'No data', currency: 'USD', shares: 1, account_type: 'RRSP' },
  { id: 7, symbol: 'SOLD', name: 'Sold out', currency: 'USD', shares: 0, account_type: 'RRSP' },
]
const prices = { 'RY.TO': { price: 100 }, MSFT: { price: 400 }, AAPL: { price: 200 }, 'ENB.TO': { price: 60 } }
const stats = { 'RY.TO': { sma200: 110 }, MSFT: { sma200: 300 }, AAPL: { sma200: 190 }, 'ENB.TO': { sma200: 50 } }
const estimates = { MSFT: { targetAvg: 480 }, AAPL: { targetAvg: 215 } }
const r = L.buildUndervalued({ stocks, prices, stats, estimates, threshold: 10 })
const row = s => r.all.find(x => x.symbol === s)
console.log('undervalued:', r.all.map(x => `${x.symbol} +${x.upside.toFixed(1)}% (${x.basis})`).join(' | '))
assert.equal(row('MSFT').upside, 20)                       // analyst target 480 vs 400
assert.equal(row('MSFT').basis, 'Analyst target')
assert(Math.abs(row('RY.TO').upside - 21) < 1e-9)          // no analyst: 110 × 1.10 = 121 vs 100
assert.equal(row('RY.TO').basis, '200-day avg × 1.10')
assert.deepEqual(row('RY.TO').accounts, ['TFSA', 'RRSP']); assert.equal(row('RY.TO').shares, 15)   // two accounts = one row
assert.equal(row('AAPL'), undefined)                        // 215 vs 200 = +7.5% → below the 10% bar
assert.equal(row('ENB.TO'), undefined)                      // 50 × 1.1 = 55 < 60 price → overvalued
assert.deepEqual(r.noData, ['NODATA'])                      // reported, not invented
assert.deepEqual(r.ca.map(x => x.symbol), ['RY.TO']); assert.deepEqual(r.us.map(x => x.symbol), ['MSFT'])
assert.deepEqual(r.all.map(x => x.symbol), ['RY.TO', 'MSFT'])   // sorted by upside (21 > 20)
assert.equal(L.buildUndervalued({ stocks, prices, stats, estimates, threshold: 5 }).all.some(x => x.symbol === 'AAPL'), true)   // threshold is adjustable
console.log('1) undervalued rule OK (threshold, two accounts merged, CA/US split, sort, no-data)')

// ── 2) Groq: each failure is explained correctly ───────────────────
const resp = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: k => headers[k] ?? null }, json: async () => body })
let calls
const setFetch = fn => { calls = []; globalThis.fetch = async (url, opts) => { calls.push(url + (opts?.body ? ' ' + JSON.parse(opts.body).model : '')); return fn(url, opts) } }
const expectErr = async (kind, p) => { try { await p; assert.fail('should have thrown') } catch (e) { assert.equal(e.kind, kind, `expected ${kind}, got ${e.kind}: ${e.message}`); return e } }
const chat = () => G.groqChat({ messages: [{ role: 'user', content: 'hi' }] })

delete store.groq_api_key
await expectErr('no_key', chat())
store.groq_api_key = '  "gsk_test_key"  '                         // stray quotes/spaces are cleaned
assert.equal(G.getGroqKey(), 'gsk_test_key')

setFetch(u => u.endsWith('/models') ? resp(401, { error: { message: 'Invalid API Key' } }) : resp(200, {}))
const e1 = await expectErr('invalid_key', chat()); assert(/console\.groq\.com\/keys/.test(e1.message))
console.log('2a) invalid key -> explained with where to get a new one')

// first preferred model retired -> falls through to the next one that exists
G.groqChat.length; store.groq_api_key = 'gsk_other_key'          // new key resets the model cache
setFetch(u => u.endsWith('/models') ? resp(200, { data: [{ id: 'llama-3.3-70b-versatile' }, { id: 'llama-3.1-8b-instant' }] })
  : resp(200, { choices: [{ message: { content: 'ok' } }] }))
assert.equal(await chat(), 'ok'); assert(calls.at(-1).endsWith('llama-3.3-70b-versatile'), calls.at(-1))
console.log('2b) retired model skipped, picked:', calls.at(-1).split(' ').pop())

// listing works but the model call says the model is gone -> try the next model
store.groq_api_key = 'gsk_third_key'
setFetch((u, o) => {
  if (u.endsWith('/models')) return resp(200, { data: [{ id: 'openai/gpt-oss-20b' }, { id: 'llama-3.3-70b-versatile' }] })
  return JSON.parse(o.body).model === 'openai/gpt-oss-20b' ? resp(400, { error: { message: 'The model `openai/gpt-oss-20b` has been decommissioned' } }) : resp(200, { choices: [{ message: { content: 'fallback ok' } }] })
})
assert.equal(await chat(), 'fallback ok'); console.log('2c) decommissioned model -> automatic fallback:', calls.at(-1).split(' ').pop())

// rate limit then success (waits per retry-after)
store.groq_api_key = 'gsk_fourth_key'
let n = 0
setFetch(u => u.endsWith('/models') ? resp(200, { data: [{ id: 'openai/gpt-oss-20b' }] }) : (n++ === 0 ? resp(429, {}, { 'retry-after': '0.01' }) : resp(200, { choices: [{ message: { content: 'after wait' } }] })))
assert.equal(await chat(), 'after wait'); console.log('2d) 429 -> waited and retried')

store.groq_api_key = 'gsk_fifth_key'
setFetch(() => { throw new TypeError('Failed to fetch') })
await expectErr('network', chat()); console.log('2e) network failure -> explained')

// testGroqKey reports ok / not ok
store.groq_api_key = 'gsk_sixth_key'
setFetch(u => u.endsWith('/models') ? resp(401, {}) : resp(200, {}))
const t = await G.testGroqKey(); assert.equal(t.ok, false); assert.equal(t.kind, 'invalid_key')
console.log('2f) testGroqKey ->', t.kind)

// ── 3) market movers: real prices, sorted, cached ──────────────────
assert.equal(M.monthReturn([100, 101], 120), null)                         // too little data
const closes = Array.from({ length: 21 }, (_, i) => 100 + i)              // 100 … 120
assert(Math.abs(M.monthReturn(closes, 130).pct - 30) < 1e-9)               // uses the live price vs the first close
const base = { AAA: 50, BBB: 80, 'CCC.TO': 120 }
setFetch(url => {
  const t = decodeURIComponent(decodeURIComponent(url).split('chart/')[1].split('?')[0])
  const start = 100, live = start * (1 + (t.charCodeAt(0) % 40) / 100)
  const cl = Array.from({ length: 21 }, () => start)
  return resp(200, { chart: { result: [{ meta: { regularMarketPrice: live, shortName: t + ' Inc' }, timestamp: cl.map((_, i) => i), indicators: { quote: [{ close: cl }] } }] } })
})
const mm = await M.loadMarketMovers({ force: true })
console.log('3) movers loaded:', mm.us.length, 'US +', mm.ca.length, 'CA of', mm.total, '| top US:', mm.us.slice(0, 2).map(x => `${x.symbol} +${x.return_pct.toFixed(0)}%`).join(', '))
assert.equal(mm.failed, 0); assert(mm.us.length > 100 && mm.ca.length > 55)
assert(mm.us.every((x, i, a) => i === 0 || a[i - 1].return_pct >= x.return_pct))   // sorted best first
const before = calls.length
const again = await M.loadMarketMovers({}); assert.equal(again.cached, true); assert.equal(calls.length, before)   // cached for 6 h: no new requests
console.log('   cached on the second call (no new requests)')

// ── 4) SMA200 / 52-week from a year of closes ───────────────────────
setFetch(() => resp(200, { chart: { result: [{ meta: { regularMarketPrice: 300, fiftyTwoWeekLow: 100, fiftyTwoWeekHigh: 320 }, timestamp: Array.from({ length: 252 }, (_, i) => i), indicators: { quote: [{ close: Array.from({ length: 252 }, (_, i) => 100 + i) }] } }] } }))
const st = await I.loadStats([{ symbol: 'ZZZ', currency: 'USD', shares: 1, market: 'US' }], { force: true })
const expectedSma = Array.from({ length: 200 }, (_, i) => 100 + 52 + i).reduce((a, b) => a + b, 0) / 200
assert(Math.abs(st.ZZZ.sma200 - expectedSma) < 1e-9); assert.equal(st.ZZZ.price, 300)
console.log('4) 200-day average computed from the last 200 closes:', st.ZZZ.sma200.toFixed(2))
await server.close()
console.log('\nall AI / list tests passed')
process.exit(0)
