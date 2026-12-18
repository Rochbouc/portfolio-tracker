// node scripts/test-declared-parsers.mjs
import assert from "node:assert"
import { parseHamilton, parseHarvest, parseGlobalX, parseEvolve, mapMassiveRecords, parseLongDate } from "./declaredParsers.mjs"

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

// Global X (layout from the Nov 2026 release; link/markup stripped)
const gx = `Table I – Monthly Distributions Ticker Symbol ETF Name Ex-Date and Record Date Pay Date Currency Cash Distribution per Security Exchange
CBIL Global X 0-3 Month T-Bill ETF 11/30/2026 12/07/2026 CAD $0.10100 TSX
CBIL.U CAD $0.10100 TSX
ENCL Global X Enhanced Canadian Oil and Gas Equity Covered Call ETF 11/30/2026 12/07/2026 CAD $0.27000 TSX
NRGY Global X Equal Weight Canadian Oil & Gas Index ETF 11/30/2026 12/07/2026 CAD $0.08000 TSX
QQCC Global X Nasdaq-100 Covered Call ETF 11/30/2026 12/07/2026 CAD $0.13000 TSX
QQCC.U CAD $0.13000 TSX
QQCL Global X Enhanced Nasdaq-100 Covered Call ETF 11/30/2026 12/07/2026 CAD $0.31500 TSX
USCC Global X S&P 500 Covered Call ETF 11/30/2026 12/07/2026 USD $0.12000 TSX
USCL Global X Enhanced S&P 500 Covered Call ETF 11/30/2026 12/07/2026 CAD $0.25000 TSX
CNCC Global X S&P/TSX 60 Covered Call ETF 11/30/2026 12/07/2026 CAD $0.08250 TSX
Table II – Semi-Monthly Distributions Ticker Symbol ETF Name Ex-Date and Record Date Pay Date Currency Cash Distribution per Security Exchange
BCCC Global X Bitcoin Covered Call ETF 11/30/2026 12/07/2026 CAD $0.12500 CBOE
BCCC.U CAD $0.12500 CBOE
BCCC Global X Bitcoin Covered Call ETF 12/15/2026 12/22/2026 CAD $0.12500 CBOE
Distributions for the ETFs will vary from period to period.`
const g = parseGlobalX(gx)
const gp = sym => g.filter(e => e.symbol === sym)
assert.deepEqual(gp("QQCL").map(e => [e.exDate, e.payDate, e.amount, e.currency, e.frequency]), [["2026-11-30", "2026-12-07", 0.315, "CAD", "monthly"]])
assert.equal(gp("USCL")[0].amount, 0.25)
assert.equal(gp("ENCL")[0].payDate, "2026-12-07")
assert.equal(gp("USCC")[0].currency, "USD")
assert.equal(gp("CNCC")[0].amount, 0.0825)               // "S&P/TSX" in the name must not confuse the row
assert.equal(gp("QQCC.U")[0].payDate, "2026-12-07")      // .U row inherits the dates above it
assert.deepEqual(gp("BCCC").map(e => [e.payDate, e.frequency]), [["2026-12-07", "semi-monthly"], ["2026-12-22", "semi-monthly"]])
assert.deepEqual(gp("BCCC.U").map(e => e.payDate), ["2026-12-07"])
assert.equal(g.length, 13)
// reinvested (non-cash) tables must be skipped
assert.deepEqual(parseGlobalX("Table I – Annual Reinvested Distributions Ticker AAPP Global X Apple PowerStock ETF 12/31/2026 01/08/2027 CAD $0.35609 1.69% TSX"), [])

// Evolve (layout from the Nov 2025 release, dates moved to Nov/Dec 2026)
const ev = `Evolve Announces November 2026 Distributions for UltraYield ETFs and Certain Evolve Funds
UltraYield ETFs Ticker Symbol Ex-Date and Record Date Pay Date Distribution per Unit
Evolve US Equity UltraYield ETF BIGY November 30, 2026 December 7, 2026 $0.20000
December 15, 2026 December 22, 2026 $0.20000
Evolve Canadian Equity UltraYield ETF CANY November 30, 2026 December 7,
2026 $0.21000
December 15, 2026 December 22, 2026 $0.21000
The ex-dividend date and record date for the Distributions of Evolve Funds including the High Interest Savings Account Fund (“HISA”) is anticipated to be November 25, 2026. For the Distributions for all other Evolve Funds, the ex-dividend date and record date is anticipated to be November 30, 2026. Unitholders of Evolve Funds on record date will receive cash distributions payable on or about December 7, 2026.
Evolve Funds Ticker Symbol Distribution per Unit Frequency
Evolve Canadian Aggregate Bond Enhanced Yield Fund AGG $0.10000 Monthly
Evolve Global Materials & Mining Enhanced Yield Index ETF BASE BASE.B $0.20000 $0.20000 Monthly Monthly
Evolve US Banks Enhanced Yield Fund CALL CALL.B CALL.U $0.12500 $0.16000 USD $0.14000 Monthly Monthly Monthly
US Premium Cash Management Fund MUSD.U USD $0.30887 Monthly
Evolve European Banks Enhanced Yield ETF EBNK EBNK.B EBNK.U $0.14500 $0.14500 USD $0.14500 Monthly Monthly Monthly
Evolve Canadian Utilities Enhanced Yield Index Fund UTES $0.13800 Monthly
Distributions for the funds will vary from period to period.`
const e = parseEvolve(ev)
const ep = sym => e.filter(x => x.symbol === sym)
assert.deepEqual(ep("BIGY").map(x => [x.exDate, x.payDate, x.amount]), [["2026-11-30", "2026-12-07", 0.2], ["2026-12-15", "2026-12-22", 0.2]])
assert.deepEqual(ep("CANY").map(x => [x.payDate, x.amount]), [["2026-12-07", 0.21], ["2026-12-22", 0.21]])
assert.deepEqual(ep("UTES").map(x => [x.exDate, x.payDate, x.amount, x.frequency]), [["2026-11-30", "2026-12-07", 0.138, "monthly"]])
assert.equal(ep("CALL.U")[0].amount, 0.14); assert.equal(ep("CALL.U")[0].currency, "USD")
assert.equal(ep("CALL.B")[0].amount, 0.16)
assert.equal(ep("BASE.B")[0].amount, 0.2)
assert.equal(ep("MUSD.U")[0].amount, 0.30887)
assert.equal(ep("EBNK.U")[0].currency, "USD")
assert.equal(ep("AGG")[0].payDate, "2026-12-07")
assert.deepEqual(parseEvolve("nothing useful here"), [])
assert.deepEqual(parseGlobalX("nothing useful here"), [])

// Massive / Polygon v3 records (field names from the API docs)
const mm = mapMassiveRecords([
  { ticker: "QDTE", ex_dividend_date: "2026-12-10", pay_date: "2026-12-11", declaration_date: "2026-12-09", record_date: "2026-12-10", cash_amount: 0.1156, frequency: 52, dividend_type: "CD", currency: "USD" },
  { ticker: "SCHD", ex_dividend_date: "2026-12-10", pay_date: "2026-12-13", cash_amount: 0.27, frequency: 4, dividend_type: "CD" },
  { ticker: "XYZ", ex_dividend_date: "2026-12-10", pay_date: "2026-12-12", cash_amount: 1.5, frequency: 0, dividend_type: "SC" },
  { ticker: "FND", ex_dividend_date: "2026-12-10", pay_date: "2026-12-12", cash_amount: 0.9, dividend_type: "LT" },   // capital-gain distribution: dropped
  { ticker: "NOPAY", ex_dividend_date: "2026-12-10", cash_amount: 0.5, frequency: 4, dividend_type: "CD" },          // no pay date: dropped
])
assert.equal(mm.length, 3)
assert.deepEqual([mm[0].symbol, mm[0].frequency, mm[0].payDate, mm[0].amount], ["QDTE", "weekly", "2026-12-11", 0.1156])
assert.equal(mm[1].frequency, "quarterly"); assert.equal(mm[2].frequency, "special")
console.log("all parser tests passed")
