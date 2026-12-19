import { useState, useMemo, useEffect } from "react"
import { convertDiv } from "@/lib/dividendFx"
import { getRate } from "@/api/rateContext"
import { getYearContributions } from "@/lib/contributions"
import { cloudSetValue } from "@/api/localData"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from "recharts"
import { TrendingUp, TrendingDown } from "lucide-react"
import { cn } from "@/lib/utils"

// Index data from spreadsheet
// SP500, NASDAQ, DowJones verified against real year-end closing levels
// (price index, no dividends) as of Aug 3, 2026 close: SP500 7,600.50,
// NASDAQ 25,913.90, Dow Jones 53,178.41. TSX verified as of Jul 31, 2026
// close (35,226.14) — most recent verified at time of update, a couple
// trading days behind the others. Russell 2000's 2025 year-end close is an
// estimate derived from its reported ~12.07% full-year return (no single
// verified exact print found); 2026 value (2,982.95) is a real Aug 3, 2026
// close. Update the live year's value periodically; % change for every year
// is derived automatically from consecutive year-end values below.
const INDEX_DATA = {
  SP500:      {2017:2673.61,2018:2506.85,2019:3230.78,2020:3756.07,2021:4766.18,2022:3839.50,2023:4769.83,2024:5881.63,2025:6845.50,2026:7600.50},
  NASDAQ:     {2017:6903.39,2018:6635.28,2019:8972.61,2020:12888.28,2021:15644.97,2022:10466.48,2023:15011.35,2024:19310.79,2025:23419.08,2026:25913.90},
  TSX:        {2017:16209.13,2018:14322.86,2019:17063.43,2020:17433.36,2021:21222.84,2022:19384.92,2023:20958.44,2024:24727.94,2025:31712.76,2026:35226.14},
  DowJones:   {2017:24719.22,2018:23327.46,2019:28538.44,2020:30606.48,2021:36338.30,2022:33147.25,2023:35314.49,2024:42573.73,2025:48063.29,2026:53178.41},
  Russell2000:{2017:1535.51,2018:1348.56,2019:1668.47,2020:1974.86,2021:2245.31,2022:1761.25,2023:2027.07,2024:2230.16,2025:2500.02,2026:2982.95},
}

// Portfolio history from spreadsheet (account summary tab)
const PORTFOLIO_HISTORY_DEFAULTS = [
  {year:2018, invested:0,       marketValue:0,       cashDep:0,        projDiv:3.74,    actDiv:2386.53},
  {year:2019, invested:0,       marketValue:0,       cashDep:0,        projDiv:175.64,  actDiv:170.27},
  {year:2020, invested:35627.76,marketValue:45651.78,cashDep:11318.18, projDiv:800,     actDiv:553.80},
  {year:2021, invested:66147.86,marketValue:89033.34,cashDep:3434.75,  projDiv:1132.50, actDiv:1463},
  {year:2022, invested:72809.95,marketValue:96778.07,cashDep:3533.75,  projDiv:2141.75, actDiv:2956},
  {year:2023, invested:83398,   marketValue:111304,  cashDep:3000,     projDiv:2982.19, actDiv:3325},
  {year:2024, invested:100700.17,marketValue:146150.65,cashDep:8192,   projDiv:4220.99, actDiv:4712.83},
  {year:2025, invested:146150.65,marketValue:193424.97,cashDep:8235,   projDiv:3958.38, actDiv:4677.58},
  {year:2026, invested:193424.97,marketValue:242662.32,cashDep:23520,  projDiv:8142.43, actDiv:3027.14},
]

const STORAGE_KEY = "yoy_portfolio_history_v1"
function load() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) } catch { return null } }
function save(d) { localStorage.setItem(STORAGE_KEY, JSON.stringify(d)); cloudSetValue(STORAGE_KEY, d) }

function fmt(n, dec=0) {
  if (n == null || isNaN(n)) return "—"
  return new Intl.NumberFormat("en-CA",{style:"currency",currency:"CAD",maximumFractionDigits:dec,minimumFractionDigits:dec}).format(n)
}
function fmtPct(n) { if (n == null) return "—"; return (n>=0?"+":"")+n.toFixed(2)+"%" }

const COLORS = {SP500:"#3b82f6",NASDAQ:"#8b5cf6",TSX:"#10b981",DowJones:"#f59e0b",Russell2000:"#ec4899",portfolio:"#1d4ed8",withDiv:"#16a34a"}

export default function YearOverYearPerformance({ stocks=[], transactions=[], cashContributions=[], dividends=[], prices={}, totalValue=null, cashValue=0, ytdContribOverride=null, totalDividendsReceived=null, estAnnualDividends=null }) {
  const [history, setHistory] = useState(() => load() || PORTFOLIO_HISTORY_DEFAULTS.map(r => ({...r})))
  const [editingRow, setEditingRow] = useState(null)
  const [editDraft,  setEditDraft]  = useState({})
  const [activeIndices, setActiveIndices] = useState(new Set(["SP500","TSX","portfolio"]))

  // Compute live current year
  const currentYear = new Date().getFullYear()
  const USD_CAD = getRate()
  // Live market value in CAD (convert USD stocks)
  const liveMarketValue = stocks.reduce((s,st) => {
    const p   = prices[st.symbol]?.price ?? st.avg_cost
    const val = p * (st.shares||0)
    return s + (st.currency==="USD" ? val * USD_CAD : val)
  }, 0)
  const liveInvested = stocks.reduce((s,st) => {
    const val = st.avg_cost * (st.shares||0)
    return s + (st.currency==="USD" ? val * USD_CAD : val)
  }, 0)

  // Current year contributions (CAD) — ONLY manual cash Deposit/Withdraw
  // entries, never buy/sell transactions or dividends. See
  // src/lib/contributions.js (shared with Dashboard.jsx and
  // PortfolioPerformanceChart.jsx).
  const toCAD = (amount, currency) => currency === "USD" ? amount * USD_CAD : amount
  const currentYearContrib = ytdContribOverride != null
    ? ytdContribOverride  // entered in Projection at 60 (CAD)
    : getYearContributions(cashContributions, toCAD, currentYear)

  // Current year dividends in CAD (same as main page)
  const currentYearDivs = dividends
    .filter(d => d.date?.slice(0,4) === String(currentYear))
    .reduce((s,d) => {
      const cur = d.currency || "CAD"
      return s + convertDiv(d, d.amount||0, cur, "CAD", USD_CAD)
    }, 0)

  // Build full data: historical + live current year
  // Always replace current year with live data — never use stale stored values
  const fullData = useMemo(() => {
    const rows = history.filter(r => r.year !== currentYear)
    const prevYear = rows.find(r => r.year === currentYear - 1)
    // Live value includes cash
    const liveMV    = totalValue || liveMarketValue
    const liveActD  = totalDividendsReceived || currentYearDivs
    const USD_CAD_R = getRate()
    const projDivEst = estAnnualDividends || stocks.reduce((s,st) => {
      const rate = parseFloat(st.annual_dividend)||0
      const val  = rate * (st.shares||0)
      return s + (st.currency==="USD" ? val * USD_CAD_R : val)
    }, 0)
    if (liveMV > 0) {
      rows.push({
        year: currentYear,
        invested: prevYear?.marketValue || liveInvested,
        marketValue: liveMV,
        cashDep: currentYearContrib,
        projDiv: Math.round(projDivEst),
        actDiv: liveActD,
        isLive: true,
      })
    }
    rows.sort((a,b) => a.year - b.year)
    return rows.map((row, i) => {
      const prev = rows[i-1]
      let pctChange = null
      if (prev && prev.marketValue > 0) {
        const gain = row.marketValue - row.cashDep - prev.marketValue
        pctChange = (gain / prev.marketValue) * 100
      }
      let pctWithDiv = null
      if (prev && prev.marketValue > 0) {
        const gainWithDiv = (row.marketValue + row.actDiv) - row.cashDep - prev.marketValue
        pctWithDiv = (gainWithDiv / prev.marketValue) * 100
      }
      const idxChanges = {}
      Object.entries(INDEX_DATA).forEach(([idx, vals]) => {
        const cur  = vals[row.year]
        const prevV = vals[row.year-1]
        if (cur && prevV) idxChanges[idx] = ((cur - prevV) / prevV) * 100
      })
      return { ...row, pctChange, pctWithDiv, idxChanges }
    })
  }, [history, liveMarketValue, currentYearContrib, currentYearDivs, totalValue, cashValue, totalDividendsReceived, estAnnualDividends, stocks])
  // Year-end snapshot: once a day (after prices have loaded) the live row for the
  // current year is saved into the stored history. On Jan 1 that saved row is
  // the finished year and becomes the starting value for the new year — nothing
  // has to be typed in by hand. (Before, the stored current-year row was only a
  // stale default and was never updated.)
  useEffect(() => {
    const live = fullData.find(r => r.isLive)
    if (!live || !(live.marketValue > 0) || Object.keys(prices || {}).length === 0) return
    const today = new Date().toISOString().slice(0, 10)
    if (history.find(r => r.year === currentYear)?.savedAt === today) return
    const snap = {
      year: currentYear,
      invested: Math.round(live.invested),
      marketValue: Math.round(live.marketValue * 100) / 100,
      cashDep: Math.round(live.cashDep * 100) / 100,
      projDiv: live.projDiv,
      actDiv: Math.round(live.actDiv * 100) / 100,
      savedAt: today,
    }
    const updated = [...history.filter(r => r.year !== currentYear), snap].sort((a, b) => a.year - b.year)
    save(updated); setHistory(updated)
  }, [fullData, prices])

  // Chart data
  const chartData = fullData.map(r => ({
    year: String(r.year),
    portfolio: r.pctChange != null ? parseFloat(r.pctChange.toFixed(2)) : null,
    withDiv:   r.pctWithDiv != null ? parseFloat(r.pctWithDiv.toFixed(2)) : null,
    ...Object.fromEntries(Object.entries(r.idxChanges||{}).map(([k,v]) => [k, parseFloat(v.toFixed(2))]))
  }))

  const marketValueChart = fullData.map(r => ({
    year: String(r.year),
    marketValue: Math.round(r.marketValue),
    invested:    Math.round(r.invested),
  }))

  function toggleIndex(idx) {
    setActiveIndices(prev => {
      const next = new Set(prev)
      if (next.has(idx) && next.size > 1) next.delete(idx)
      else next.add(idx)
      return next
    })
  }

  function startEdit(row) {
    setEditingRow(row.year)
    setEditDraft({...row})
  }
  function saveEdit() {
    const updated = history.map(r => r.year === editingRow ? {...r,...editDraft} : r)
    save(updated); setHistory(updated); setEditingRow(null)
  }
  function cancelEdit() { setEditingRow(null) }

  function addYear() {
    const lastYear = Math.max(...history.map(r => r.year))
    const newRow = {year:lastYear+1,invested:0,marketValue:0,cashDep:0,projDiv:0,actDiv:0}
    const updated = [...history, newRow]
    save(updated); setHistory(updated); setEditingRow(newRow.year); setEditDraft(newRow)
  }

  const allIndices = ["SP500","NASDAQ","TSX","DowJones","Russell2000","portfolio"]
  const indexLabels = {SP500:"S&P 500",NASDAQ:"NASDAQ",TSX:"TSX",DowJones:"Dow Jones",Russell2000:"Russell 2000",portfolio:"Portfolio"}

  // Average performance excluding contributions — compounded (CAGR-style),
  // not a simple arithmetic mean, since arithmetic averaging overstates the
  // true average when yearly returns vary a lot (e.g. an early outlier year
  // on a small base). The current live/incomplete year is still fully
  // excluded, so its contribution never enters this calculation.
  const validPcts = fullData.filter(r => r.pctChange != null && !r.isLive).map(r => r.pctChange)
  const avgPct = validPcts.length > 0
    ? (validPcts.reduce((prod, p) => prod * (1 + p / 100), 1) ** (1 / validPcts.length) - 1) * 100
    : null

  return (
    <div className="space-y-4">

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="bg-white p-4">
          <div className="text-xs text-gray-400 mb-1">Avg Annual Return</div>
          <div className={cn("text-xl font-bold", (avgPct||0)>=0?"text-green-600":"text-red-500")}>{fmtPct(avgPct)}</div>
          <div className="text-xs text-gray-400">CAGR, excl. contributions</div>
        </Card>
        <Card className="bg-white p-4">
          <div className="text-xs text-gray-400 mb-1">Live Market Value{cashValue > 0 ? " (incl. cash)" : ""}</div>
          <div className="text-xl font-bold text-blue-700">{fmt(totalValue || liveMarketValue)}</div>
          <div className="text-xs text-gray-400">{currentYear}</div>
        </Card>
        <Card className="bg-white p-4">
          <div className="text-xs text-gray-400 mb-1">YTD Dividends</div>
          <div className="text-xl font-bold text-green-600">{fmt(currentYearDivs)}</div>
          <div className="text-xs text-gray-400">{currentYear}</div>
        </Card>
        <Card className="bg-white p-4">
          <div className="text-xs text-gray-400 mb-1">YTD Contributions</div>
          <div className="text-xl font-bold text-purple-600">{fmt(currentYearContrib)}</div>
          <div className="text-xs text-gray-400">New money added</div>
        </Card>
      </div>

      {/* Performance comparison chart */}
      <Card className="bg-white">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <CardTitle className="text-sm">Year-over-Year % Return (excl. contributions)</CardTitle>
            <div className="flex flex-wrap gap-1.5">
              {allIndices.map(idx => (
                <button key={idx} onClick={() => toggleIndex(idx)}
                  className={cn("text-[10px] px-2 py-0.5 rounded-full border font-medium transition-all",
                    activeIndices.has(idx) ? "text-white border-transparent" : "text-gray-400 border-gray-200 bg-white")}
                  style={activeIndices.has(idx)?{background:COLORS[idx]}:{}}>
                  {indexLabels[idx]}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={chartData} barGap={2} barCategoryGap="20%">
              <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" vertical={false} />
              <XAxis dataKey="year" tick={{fontSize:10}} axisLine={false} tickLine={false} />
              <YAxis tick={{fontSize:10}} axisLine={false} tickLine={false} width={40}
                tickFormatter={v => v+"%"} />
              <Tooltip formatter={(v,name) => [v!=null?v.toFixed(2)+"%":"—", indexLabels[name]||name]} />
              <Legend formatter={name => indexLabels[name]||name} wrapperStyle={{fontSize:"10px"}} />
              {[...activeIndices].map(idx => (
                <Bar key={idx} dataKey={idx} fill={COLORS[idx]} radius={[2,2,0,0]} maxBarSize={20} />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Market value growth chart */}
      <Card className="bg-white">
        <CardHeader className="pb-2"><CardTitle className="text-sm">Portfolio Market Value vs Cost Basis</CardTitle></CardHeader>
        <CardContent>
          <ResponsiveContainer width="100%" height={180}>
            <LineChart data={marketValueChart}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f3f4f6" vertical={false} />
              <XAxis dataKey="year" tick={{fontSize:10}} axisLine={false} tickLine={false} />
              <YAxis tick={{fontSize:10}} axisLine={false} tickLine={false} width={60}
                tickFormatter={v => v>=1e6?`$${(v/1e6).toFixed(1)}M`:v>=1000?`$${(v/1000).toFixed(0)}K`:`$${v}`} />
              <Tooltip formatter={v=>[`$${Number(v).toLocaleString()}`]} />
              <Legend wrapperStyle={{fontSize:"10px"}} />
              <Line type="monotone" dataKey="marketValue" name="Market Value" stroke="#1d4ed8" strokeWidth={2.5} dot={{r:3}} />
              <Line type="monotone" dataKey="invested"    name="Cost Basis"   stroke="#9ca3af" strokeWidth={1.5} strokeDasharray="4 2" dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </CardContent>
      </Card>

      {/* Historical table */}
      <Card className="bg-white">
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm">Year-by-Year History</CardTitle>
            <button onClick={addYear}
              className="text-xs text-blue-600 border border-blue-200 rounded px-2.5 py-1 hover:bg-blue-50 transition-colors">
              + Add Year
            </button>
          </div>
          <p className="text-[10px] text-gray-400 mt-0.5">% Change excludes contributions deposited that year. Click any row to edit.</p>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-[11px]">
              <thead className="bg-gray-50 border-b">
                <tr>
                  {["Year","Market Value","Invested","Cash Dep","% Change*","Proj Div","Act Div","SP500","TSX","NASDAQ","Dow Jones","Russell 2000"].map(h => (
                    <th key={h} className="px-2 py-2 text-left text-gray-500 font-medium whitespace-nowrap">{h}</th>
                  ))}
                  <th className="px-2 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {fullData.map(row => {
                  const isEditing = editingRow === row.year
                  if (isEditing) return (
                    <tr key={row.year} className="bg-blue-50">
                      <td className="px-2 py-1 font-semibold text-blue-700">{row.year}</td>
                      {["marketValue","invested","cashDep","projDiv","actDiv"].map(field => (
                        <td key={field} className="px-1 py-1">
                          <input type="number" value={editDraft[field]||""} onChange={e => setEditDraft(d=>({...d,[field]:parseFloat(e.target.value)||0}))}
                            className="w-20 text-[11px] border border-blue-300 rounded px-1 py-0.5 focus:outline-none" />
                        </td>
                      ))}
                      <td colSpan={6} />
                      <td className="px-2 py-1">
                        <div className="flex gap-1">
                          <button onClick={saveEdit} className="text-green-600 text-xs px-1.5 py-0.5 bg-green-100 rounded hover:bg-green-200">Save</button>
                          <button onClick={cancelEdit} className="text-gray-500 text-xs px-1.5 py-0.5 bg-gray-100 rounded hover:bg-gray-200">Cancel</button>
                        </div>
                      </td>
                    </tr>
                  )
                  return (
                    <tr key={row.year} onClick={() => startEdit(row)}
                      className={cn("hover:bg-blue-50/30 cursor-pointer transition-colors",
                        row.isLive ? "bg-blue-50 font-medium" : "")}>
                      <td className="px-2 py-1.5 font-semibold text-gray-800">
                        {row.year}{row.isLive && <span className="ml-1 text-[9px] text-blue-500">live</span>}
                      </td>
                      <td className="px-2 py-1.5">{row.marketValue > 0 ? fmt(row.marketValue) : "—"}</td>
                      <td className="px-2 py-1.5 text-gray-500">{row.invested > 0 ? fmt(row.invested) : "—"}</td>
                      <td className="px-2 py-1.5 text-gray-500">{row.cashDep > 0 ? fmt(row.cashDep) : "—"}</td>
                      <td className={cn("px-2 py-1.5 font-semibold",
                        row.pctChange==null?"text-gray-300":row.pctChange>=0?"text-green-600":"text-red-500")}>
                        {fmtPct(row.pctChange)}
                      </td>
                      <td className="px-2 py-1.5 text-blue-600">{row.projDiv > 0 ? fmt(row.projDiv) : "—"}</td>
                      <td className="px-2 py-1.5 text-green-600">{row.actDiv > 0 ? fmt(row.actDiv) : "—"}</td>
                      <td className={cn("px-2 py-1.5 text-[10px]",
                        row.idxChanges?.SP500==null?"text-gray-300":row.idxChanges.SP500>=0?"text-green-600":"text-red-500")}>
                        {row.idxChanges?.SP500 != null ? fmtPct(row.idxChanges.SP500) : "—"}
                      </td>
                      <td className={cn("px-2 py-1.5 text-[10px]",
                        row.idxChanges?.TSX==null?"text-gray-300":row.idxChanges.TSX>=0?"text-green-600":"text-red-500")}>
                        {row.idxChanges?.TSX != null ? fmtPct(row.idxChanges.TSX) : "—"}
                      </td>
                      <td className={cn("px-2 py-1.5 text-[10px]",
                        row.idxChanges?.NASDAQ==null?"text-gray-300":row.idxChanges.NASDAQ>=0?"text-green-600":"text-red-500")}>
                        {row.idxChanges?.NASDAQ != null ? fmtPct(row.idxChanges.NASDAQ) : "—"}
                      </td>
                      <td className={cn("px-2 py-1.5 text-[10px]",
                        row.idxChanges?.DowJones==null?"text-gray-300":row.idxChanges.DowJones>=0?"text-green-600":"text-red-500")}>
                        {row.idxChanges?.DowJones != null ? fmtPct(row.idxChanges.DowJones) : "—"}
                      </td>
                      <td className={cn("px-2 py-1.5 text-[10px]",
                        row.idxChanges?.Russell2000==null?"text-gray-300":row.idxChanges.Russell2000>=0?"text-green-600":"text-red-500")}>
                        {row.idxChanges?.Russell2000 != null ? fmtPct(row.idxChanges.Russell2000) : "—"}
                      </td>
                      <td className="px-2 py-1.5 text-gray-300 text-[10px]">✎</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          <div className="px-3 py-2 text-[10px] text-gray-400 border-t">
            * % Change formula: (Market Value − Cash Deposited this year − Prior Year Market Value) ÷ Prior Year Market Value
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
