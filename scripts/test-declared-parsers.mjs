// node scripts/test-declared-parsers.mjs
import assert from "node:assert"
import { parseHamilton, parseHarvest, parseLongDate } from "./declaredParsers.mjs"

assert.equal(parseLongDate("December 4, 2026"), "2026-12-04")
assert.equal(parseLongDate("Dec. 21, 2026"), "2026-12-21")

// Hamilton (text as published, tables flattened — layout from the Oct/Nov 2026 releases)
const ham = `Table A includes the Hamilton ETFs that pay monthly cash distributions, all of which trade on the Toronto Stock Exchange, for the period ended October 31, 2026.
The ex-dividend date for these distributions is anticipated to be October 30, 2026, for all unitholders of record on October 30, 2026.
The distributions will be paid in cash, or if the unitholder has enrolled in the dividend reinvestment plan (DRIP), reinvested in additional units of the ETF, on or about November 6, 2026.
Hamilton Enhanced Canadian Covered Call ETF | HDIV | $0.1950 | Monthly |
Hamilton Enhanced U.S. Covered Call ETF | HYLD | $0.1650 | Monthly |
HYLD.U | $0.1700 | Monthly | |
Hamilton Canadian Financials YIELD MAXIMIZER ETF | HMAX | $0.1710 | Monthly |
Table B – Semi-Monthly Distributions
ETF Name | Ticker | Ex-Date and Record Date | Pay Date | Regular Cash Distribution per unit |
Hamilton Enhanced Technology DayMAX ETF | QDAY | 10/30/2026 | 11/06/2026 | $0.2250 |
11/13/2026 | 11/20/2026 | $0.2250 | ||
Hamilton Enhanced U.S. Equity DayMAX ETF | SDAY | 10/30/2026 | 11/06/2026 | $0.1850 |
11/13/2026 | 11/20/2026 | $0.1850 |
Hamilton Enhanced Canadian Equity DayMAX ETF | CDAY | 10/30/2026 | 11/06/2026 | $0.2120 |
11/13/2026 | 11/20/2026 | $0.2120 |`
const h = parseHamilton(ham)
const pick = (arr, s) => arr.filter(e => e.symbol === s)
assert.deepEqual(pick(h, "HDIV").map(e => [e.exDate, e.payDate, e.amount]), [["2026-10-30", "2026-11-06", 0.195]])
assert.equal(pick(h, "HYLD.U")[0].currency, "USD")
assert.equal(pick(h, "HMAX")[0].amount, 0.171)
assert.deepEqual(pick(h, "SDAY").map(e => [e.payDate, e.amount]), [["2026-11-06", 0.185], ["2026-11-20", 0.185]])
assert.equal(pick(h, "CDAY").length, 2)
assert.equal(pick(h, "QDAY")[1].exDate, "2026-11-13")

// Harvest (layout from the Nov 2026 release page)
const harv = `announces the following distributions for Harvest High Income Shares ETFs for the month ending November 30, 2026. The distributions will be paid on or about December 4, 2026 to securityholders of record on November 30, 2026, with an ex-dividend date of November 30, 2026.
| Harvest High Income Shares ETF | Ticker* | Distribution |
| Harvest Eli Lilly High Income Shares ETF | LLYH | $0.1400 per unit |
| Harvest Diversified High Income Shares ETF | HHIS | $0.2700 per unit |
| Harvest Diversified High Income Shares ETF (US) | HHIS.U | $0.2600 per unit |
| Harvest Strategy Inc. Enhanced High Income Shares ETF4 | MSTE | $0.0750 per unit ▼ |
| Harvest Agnico Eagle Enhanced High Income Shares ETF | AEME | $0.2300 per share |
| Harvest International High Income Shares ETF | HHII | $0.1600 per unit |
Note: Harvest ... †Special one-time Distribution – On November 17, Harvest announced a special cash distribution of CAD $0.30 per unit for COSY. The distribution will be paid on or about December 8, 2026 to securityholders of record on November 24, 2026 with ex-dividend of November 24, 2026.`
const v = parseHarvest(harv)
assert.deepEqual(pick(v, "HHIS").map(e => [e.exDate, e.payDate, e.amount, e.currency]), [["2026-11-30", "2026-12-04", 0.27, "CAD"]])
assert.equal(pick(v, "HHIS.U")[0].currency, "USD")
assert.equal(pick(v, "MSTE")[0].amount, 0.075)
assert.equal(pick(v, "HHII")[0].payDate, "2026-12-04")
assert.equal(v.length, 6)
assert.deepEqual(parseHarvest("nothing useful here"), [])
assert.deepEqual(parseHamilton("nothing useful here"), [])
console.log("all parser tests passed")
