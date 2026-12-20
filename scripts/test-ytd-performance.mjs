// node scripts/test-ytd-performance.mjs
import assert from 'node:assert'
import { computeYearPerformance, buildPositions } from '../src/lib/ytdPerformance.js'

const mkdates = y => { const o = []; for (let m = 0; m < 12; m++) for (const d of [3, 10, 17, 24]) o.push(`${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`); return o }
const today = new Date(2026, 11, 18)
const days = ['2025-12-30', ...mkdates(2026)].filter(d => d <= '2026-12-18')
const line = (a, b) => days.map((d, i) => [d, a + (b - a) * i / (days.length - 1)])
const fx1 = days.map(d => [d, 1.0])
const run = (stocks, transactions, dividends, series, live = {}, extra = {}) => {
  const { positions, aliasOf, notes } = buildPositions(stocks, transactions, 2026)
  const r = computeYearPerformance({ positions, aliasOf, dividends, series, livePrices: live, globalCurrency: 'CAD', today, tickerOf: s => s.symbol, ...extra })
  r.notes = notes; r.positions = positions; return r
}
const S = (id, sym, shares, extra = {}) => ({ id, symbol: sym, currency: 'CAD', shares, account_type: 'RRSP', ...extra })
const at = (ser, iso) => ser.find(x => x[0] === iso)[1]

// 1) held all year, 100 -> 110: +100 and +10%
let ser = { ABC: line(100, 110), USDCAD: fx1 }
let r = run([S('a', 'ABC', 10, { purchase_date: '2020-01-01' })], [], [], ser, { ABC: 110 })
assert(Math.abs(r.summary.priceResult - 100) < 1e-6); assert(Math.abs(r.summary.returnPct - 10) < 0.01); assert.equal(r.points[0]['Total Portfolio'], 0)
console.log('1) held all year: +', r.summary.priceResult.toFixed(2), r.summary.returnPct.toFixed(2) + '%')

// 2) mid-year buy recorded as a transaction
const p6 = at(ser.ABC, '2026-06-17')
r = run([S('a', 'ABC', 20, { purchase_date: '2020-01-01' })], [{ stock_id: 'a', symbol: 'ABC', type: 'buy', shares: 10, price: p6, date: '2026-06-17', account_type: 'RRSP' }], [], ser, { ABC: 110 })
assert(Math.abs(r.summary.priceResult - (100 + 10 * (110 - p6))) < 1e-6)
console.log('2) mid-year buy:', r.summary.priceResult.toFixed(2))

// 3) dividends: only this year's count
r = run([S('a', 'ABC', 10, { purchase_date: '2020-01-01' })], [], [{ stock_id: 'a', date: '2026-03-10', amount: 25, currency: 'CAD' }, { stock_id: 'a', date: '2025-12-20', amount: 99, currency: 'CAD' }], ser, { ABC: 110 })
assert.equal(r.summary.dividends, 25); assert(Math.abs(r.summary.totalResult - 125) < 1e-6)
console.log('3) dividends this year only:', r.summary.dividends)

// 4) USD holding, flat price, FX 1.30 -> 1.40: the result is the FX effect only
r = run([S('u', 'XYZ', 10, { currency: 'USD', account_type: 'TFSA', purchase_date: '2020-01-01' })], [], [], { XYZ: days.map(d => [d, 100]), USDCAD: line(1.3, 1.4) }, { XYZ: 100 }, { fallbackFx: 1.4 })
assert(Math.abs(r.summary.priceResult - 100) < 1e-6); console.log('4) FX effect:', r.summary.priceResult.toFixed(2))

// 5) rollover: on Jan 5 2027 the chart restarts at 0 and last year's dividend is not counted
const d27 = ['2026-12-30', '2027-01-04', '2027-01-05']
{
  const { positions, aliasOf } = buildPositions([S('a', 'ABC', 10, { purchase_date: '2020-01-01' })], [], 2027)
  r = computeYearPerformance({ positions, aliasOf, dividends: [{ stock_id: 'a', date: '2026-12-10', amount: 40, currency: 'CAD' }], series: { ABC: [['2026-12-30', 110], ['2027-01-04', 111], ['2027-01-05', 112]], USDCAD: d27.map(d => [d, 1]) }, livePrices: { ABC: 112 }, globalCurrency: 'CAD', today: new Date(2027, 0, 5), tickerOf: s => s.symbol })
  assert.deepEqual(r.points.map(p => p['Total Portfolio']), [0, 10, 20]); assert.equal(r.summary.dividends, 0)
  console.log('5) new year restarts at zero:', r.points.map(p => p.date + ' ' + p['Total Portfolio']).join(' | '))
}

// 6) no price history: reported, not invented
r = run([S('a', 'ABC', 10, { purchase_date: '2020-01-01' }), S('z', 'NOPE', 5, { purchase_date: '2020-01-01' })], [], [], ser, { ABC: 110, NOPE: 50 })
assert.deepEqual(r.missing, ['NOPE']); assert(Math.abs(r.summary.priceResult - 100) < 1e-6); console.log('6) missing history reported:', r.missing)

// 7) a position bought earlier, fully sold in June and removed from the list: still counted
const sell = { stock_id: 'gone', symbol: 'ABC.TO', type: 'sell', shares: 10, price: p6, date: '2026-06-17', account_type: 'TFSA' }
const buy = { stock_id: 'gone', symbol: 'ABC.TO', type: 'buy', shares: 10, price: 90, date: '2024-05-01', account_type: 'TFSA' }
r = run([], [buy, sell], [{ stock_id: 'gone', date: '2026-03-10', amount: 5, currency: 'CAD' }, { stock_id: null, date: '2026-04-01', amount: 7, currency: 'CAD' }], { 'ABC.TO': ser.ABC, USDCAD: fx1 })
assert(Math.abs(r.summary.priceResult - 10 * (p6 - 100)) < 1e-6); assert.equal(r.summary.dividends, 12)
console.log('7) sold & removed position:', r.summary.priceResult.toFixed(2), '| dividends incl. MISC:', r.summary.dividends)

// 8) THE BIG ONE: added this year with no buy transaction (purchase date in June).
//    Must NOT be treated as held since January 1.
const newPos = S('n', 'ABC', 10, { purchase_date: '2026-06-17', avg_cost: p6 })
r = run([newPos], [], [], ser, { ABC: 110 })
const expect = 10 * (110 - p6)
console.log('8) added in June w/o buy tx: start value', r.summary.startValue.toFixed(2), '| result', r.summary.priceResult.toFixed(2), 'expected', expect.toFixed(2), '| net purchases', r.summary.netPurchases.toFixed(2))
assert.equal(r.summary.startValue, 0); assert(Math.abs(r.summary.priceResult - expect) < 1e-6)
// ...and the return % is measured on the money actually invested, not on a phantom January value
const flat = run([newPos], [], [], { ABC: line(p6, p6), USDCAD: fx1 }, { ABC: p6 })
assert(Math.abs(flat.summary.priceResult) < 1e-6)

// 9) deleted and re-added holding (new id): its old transactions merge into the new record
const readded = S('new2', 'ABC', 10, { purchase_date: '2026-09-01', avg_cost: 100 })
const oldBuy = { stock_id: 'old2', symbol: 'ABC.TO', type: 'buy', shares: 10, price: 90, date: '2026-02-10', account_type: 'RRSP' }
let bp = buildPositions([readded], [oldBuy], 2026)
assert.equal(bp.positions.length, 1); assert.equal(bp.positions[0].trades.length, 1); assert.equal(bp.positions[0].startShares, 0); assert.equal(bp.aliasOf.old2, 'new2')
console.log('9) re-added holding merged:', bp.positions[0].trades.map(t => t.date + ' +' + t.shares).join(','), '| dividends of the old id map to', bp.aliasOf.old2)

// 10) transactions that claim more shares than are held (PWR-style) are ignored, not turned into phantom losses
bp = buildPositions([S('p', 'PWR.CN', 4000, { account_type: 'TFSA', purchase_date: '2026-03-11', avg_cost: 0.05 })], [{ stock_id: 'x', symbol: 'PWR', type: 'buy', shares: 8000, price: 0.05, date: '2026-03-11', account_type: 'TFSA' }], 2026)
assert.deepEqual(bp.notes.ignoredTx, ['PWR.CN']); assert.equal(bp.positions[0].trades.length, 1); assert.equal(bp.positions[0].trades[0].shares, 4000)
console.log('10) overshooting transactions ignored; shares come from the holding:', bp.positions[0].trades[0].shares)

// 11) an orphan that still "should" be held but isn't in the list is left out (can't tell what happened)
bp = buildPositions([], [{ stock_id: 'g', symbol: 'GRB', type: 'buy', shares: 25000, price: 0.4, date: '2026-02-27', account_type: 'RRSP' }], 2026)
assert.equal(bp.positions.length, 0); assert.deepEqual(bp.notes.leftOut, ['GRB'])
console.log('11) unexplained orphan left out:', bp.notes.leftOut)
console.log('\nall scenarios passed')
