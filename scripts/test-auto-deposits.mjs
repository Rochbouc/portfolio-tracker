// node scripts/test-auto-deposits.mjs
import assert from 'node:assert'
import { occurrences, nextOccurrence, planDeposits } from '../src/lib/depositSchedule.js'
const R = o => ({ id: 'r1', account_type: 'TFSA', currency: 'CAD', amount: 500, active: true, lastApplied: '', until: '', ...o })

// weekly (Fridays) — Dec 2026: Fridays are 4, 11, 18, 25
assert.deepEqual(occurrences(R({ frequency: 'weekly', weekday: 5, from: '2026-12-01' }), '2026-12-01', '2026-12-31'), ['2026-12-04', '2026-12-11', '2026-12-18', '2026-12-25'])
// biweekly keeps its rhythm from the start date, wherever you start looking
const bi = R({ frequency: 'biweekly', weekday: 5, from: '2026-12-04' })
assert.deepEqual(occurrences(bi, '2026-12-04', '2027-01-31'), ['2026-12-04', '2026-12-18', '2027-01-01', '2027-01-15', '2027-01-29'])
assert.deepEqual(occurrences(bi, '2027-01-02', '2027-01-31'), ['2027-01-15', '2027-01-29'])
// start date that is not the chosen weekday: first deposit is the next such weekday
assert.equal(occurrences(R({ frequency: 'biweekly', weekday: 5, from: '2026-12-01' }), '2026-12-01', '2026-12-31')[0], '2026-12-04')
// twice a month (1st and 15th)
assert.deepEqual(occurrences(R({ frequency: 'semimonthly', days: [1, 15], from: '2026-11-20' }), '2026-11-20', '2027-01-20'), ['2026-12-01', '2026-12-15', '2027-01-01', '2027-01-15'])
// monthly on the 31st lands on the last day of shorter months
assert.deepEqual(occurrences(R({ frequency: 'monthly', day: 31, from: '2027-01-01' }), '2027-01-01', '2027-04-30'), ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
// end date respected
assert.deepEqual(occurrences(R({ frequency: 'monthly', day: 1, from: '2026-10-01', until: '2026-12-01' }), '2026-10-01', '2027-06-01'), ['2026-10-01', '2026-11-01', '2026-12-01'])
// year boundary
assert.deepEqual(occurrences(R({ frequency: 'monthly', day: 15, from: '2026-11-01' }), '2026-11-01', '2027-02-28'), ['2026-11-15', '2026-12-15', '2027-01-15', '2027-02-15'])

// next occurrence
assert.equal(nextOccurrence(R({ frequency: 'monthly', day: 1, from: '2026-01-01' }), '2026-12-19'), '2027-01-01')
assert.equal(nextOccurrence(R({ frequency: 'monthly', day: 1, from: '2026-01-01', active: false }), '2026-12-19'), null)

// planning: a monthly TFSA deposit on the 1st, created Aug 20 2026; the app is opened Dec 19
const rule = R({ id: 'tfsa', frequency: 'monthly', day: 1, from: '2026-08-20' })
let p = planDeposits([rule], new Set(), '2026-12-19', '2026-08-03')
assert.deepEqual(p.due.map(x => x.date), ['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01'])
assert.equal(p.rules[0].lastApplied, '2026-12-01')
// opening the app again the same day does nothing (idempotent)
p = planDeposits(p.rules, new Set(), '2026-12-19', '2026-08-03'); assert.equal(p.due.length, 0)
// a month later: just the new one
p = planDeposits(p.rules, new Set(), '2027-01-02', '2026-08-03'); assert.deepEqual(p.due.map(x => x.date), ['2027-01-01'])
// already-recorded deposit (another device did it) is not applied twice
p = planDeposits([rule], new Set(['auto_tfsa_2026-09-01']), '2026-09-05', '2026-08-03'); assert.equal(p.due.length, 0)
// nothing on/before the contribution checkpoint (2026-08-03) is ever generated, even if the rule starts earlier
p = planDeposits([R({ id: 'x', frequency: 'weekly', weekday: 5, from: '2026-07-01' })], new Set(), '2026-08-14', '2026-08-03')
assert.deepEqual(p.due.map(x => x.date), ['2026-08-07', '2026-08-14'])
// paused rules do nothing, then catch up from where they stopped when resumed
const paused = { ...rule, active: false, lastApplied: '2026-10-01' }
assert.equal(planDeposits([paused], new Set(), '2026-12-19', '2026-08-03').due.length, 0)
p = planDeposits([{ ...paused, active: true }], new Set(), '2026-12-19', '2026-08-03'); assert.deepEqual(p.due.map(x => x.date), ['2026-11-01', '2026-12-01'])
// safety cap
assert(planDeposits([R({ id: 'd', frequency: 'weekly', weekday: 1, from: '2020-01-06' })], new Set(), '2026-12-19', '').due.length <= 120)
console.log('all automatic-deposit scheduling tests passed')
