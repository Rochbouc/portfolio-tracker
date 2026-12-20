import { useState, useMemo, useEffect, useCallback } from "react"
import { getRate } from "@/api/rateContext"
import { toYahooTicker } from "@/api/tickerUtils"
import { loadYearHistory } from "@/api/priceHistory"
import { getProjectionYearSummary } from "@/components/analytics/ProjectionAt60"
import { computeYearPerformance, buildPositions } from "@/lib/ytdPerformance"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { ComposedChart, Area, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, ReferenceLine } from "recharts"
import { TrendingUp, RefreshCw } from "lucide-react"
import { cn } from "@/lib/utils"

const COLORS = {
  "Total Portfolio": "#3b82f6", RRSP: "#10b981", TFSA: "#f59e0b", Margin: "#8b5cf6", FHSA: "#06b6d4",
  "Non-Registered": "#ef4444", "Non-Reg": "#ef4444", "Non Registered": "#ef4444",
  "S&P 500": "#0f172a", TSX: "#be185d",
}

const sign = n => (n >= 0 ? "+" : "−")
function fmtMoney(n, cur) {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: cur || "CAD", maximumFractionDigits: 0 }).format(n || 0)
}
function fmtSigned(n, cur) { return `${sign(n)}${fmtMoney(Math.abs(n), cur)}` }
function fmtAxis(n) {
  const a = Math.abs(n)
  const s = a >= 1e6 ? (a / 1e6).toFixed(1) + "M" : a >= 1e3 ? (a / 1e3).toFixed(a >= 1e4 ? 0 : 1) + "K" : a.toFixed(0)
  return `${n < 0 ? "−" : ""}$${s}`
}

function Tip({ active, payload, label, mode, cur }) {
  if (!active || !payload?.length) return null
  return (
    <div className="bg-white border border-gray-200 rounded-lg shadow-lg px-3 py-2 text-xs min-w-[170px]">
      <div className="font-semibold text-gray-600 mb-1.5">{label}</div>
      {payload.filter(p => p.value != null).map((p, i) => (
        <div key={i} className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <div className="w-2 h-2 rounded-sm" style={{ background: p.color }} />
            <span className="text-gray-500">{String(p.name).replace(" %", "")}</span>
          </div>
          <span className={cn("font-semibold", p.value >= 0 ? "text-green-600" : "text-red-500")}>
            {mode === "pct" ? `${sign(p.value)}${Math.abs(p.value).toFixed(2)}%` : fmtSigned(p.value, cur)}
          </span>
        </div>
      ))}
    </div>
  )
}

function Stat({ label, value, tone, sub }) {
  return (
    <div>
      <div className="text-xs text-gray-400">{label}</div>
      <div className={cn("text-sm font-bold", tone === "pos" ? "text-green-600" : tone === "neg" ? "text-red-500" : "text-gray-900")}>{value}</div>
      {sub && <div className="text-[10px] text-gray-400">{sub}</div>}
    </div>
  )
}

export default function PortfolioPerformanceChart({
  stocks = [], prices = {}, transactions = [], dividends = [], globalCurrency = "CAD",
  totalGain, totalValue, totalCost, ytdContribOverride = null,
}) {
  const year = new Date().getFullYear()
  const [mode, setMode] = useState("usd")                   // "usd" | "pct"
  const [off, setOff] = useState({})                        // lines the user switched off/on (accounts default off)
  const [state, setState] = useState({ status: "loading", series: null, failed: [], done: 0, total: 0 })

  // Current holdings + positions sold and removed this year, each with a trustworthy
  // share timeline (see buildPositions for how messy data is handled)
  const built = useMemo(() => buildPositions(stocks, transactions, year), [stocks, transactions, year])
  const allStocks = built.positions
  const tickerOf = useCallback(s => toYahooTicker(s.symbol, s), [])
  const tickerKey = useMemo(() => [...new Set(allStocks.map(tickerOf))].sort().join("|"), [allStocks, tickerOf])

  const load = useCallback(async (force = false) => {
    if (!tickerKey) { setState({ status: "ready", series: {}, failed: [], done: 0, total: 0 }); return }
    setState(s => ({ ...s, status: "loading" }))
    try {
      const { series, failed } = await loadYearHistory({
        tickers: tickerKey.split("|"), year, force,
        onProgress: (done, total) => setState(s => ({ ...s, done, total })),
      })
      setState(s => ({ ...s, status: Object.keys(series).length ? "ready" : "error", series, failed }))
    } catch {
      setState(s => ({ ...s, status: "error", series: null }))
    }
  }, [tickerKey, year])
  useEffect(() => { load(false) }, [load])

  const livePrices = useMemo(() => {
    const m = {}
    stocks.forEach(s => { const p = prices[s.symbol]?.price ?? s.current_price; if (p > 0) m[s.symbol] = p })
    return m
  }, [stocks, prices])

  const perf = useMemo(() => {
    if (!state.series) return null
    return computeYearPerformance({
      positions: allStocks, aliasOf: built.aliasOf, dividends, series: state.series, tickerOf,
      livePrices, globalCurrency, fallbackFx: getRate(), today: new Date(), year,
    })
  }, [state.series, allStocks, built, dividends, livePrices, globalCurrency, tickerOf, year])

  // results of earlier years, saved by the Year-over-Year widget
  const earlier = useMemo(() => {
    try {
      const rows = JSON.parse(localStorage.getItem("yoy_portfolio_history_v1") || "[]") || []
      return rows.filter(r => r.year < year && typeof r.pctChange === "number").slice(-3).reverse()
    } catch { return [] }
  }, [year])

  const S = perf?.summary

  // Year result, calculated the way your Projection table does it:
  //   gain   = total now − January 1 balance − money added this year
  //   return = gain ÷ January 1 balance   (the January balance only)
  const base = useMemo(() => getProjectionYearSummary(), [totalValue])
  const haveBase = !!(base && base.prevActual > 0 && totalValue > 0)
  const janBalance = haveBase ? base.prevActual : (S?.startValue || 0)
  const moneyAdded = haveBase ? base.contrib : (ytdContribOverride || 0)
  const yearGain = haveBase ? totalValue - janBalance - moneyAdded : null
  const yearReturn = haveBase ? (yearGain / janBalance) * 100 : (S?.returnPct ?? null)
  const accounts = perf?.accounts || []
  const lineOn = k => (k in off ? off[k] : false)           // accounts & benchmarks start hidden
  const toggle = k => setOff(o => ({ ...o, [k]: !lineOn(k) }))
  const chartPoints = useMemo(() => {
    if (!perf) return []
    if (!haveBase) return perf.points
    return perf.points.map(p => {
      const q = { ...p }
      q["Total Portfolio %"] = +((p["Total Portfolio"] / janBalance) * 100).toFixed(2)
      accounts.forEach(a => { q[`${a} %`] = +((p[a] / janBalance) * 100).toFixed(2) })
      return q
    })
  }, [perf, haveBase, janBalance, accounts])
  const suffix = mode === "pct" ? " %" : ""
  const totalKey = `Total Portfolio${suffix}`
  const tone = n => (n > 0 ? "pos" : n < 0 ? "neg" : undefined)
  const ytdContrib = ytdContribOverride != null ? ytdContribOverride : null

  return (
    <Card className="bg-white">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-blue-500" />
            Portfolio Performance — {year}
            <span className="text-xs font-normal text-gray-400">({globalCurrency}) · starts over every January 1</span>
          </CardTitle>
          <div className="flex items-center gap-2">
            <button onClick={() => load(true)} title="Reload daily prices"
              className="p-1 rounded border text-gray-400 hover:bg-gray-100">
              <RefreshCw className={cn("h-3 w-3", state.status === "loading" && "animate-spin")} />
            </button>
            <div className="flex rounded border overflow-hidden text-xs">
              {[["usd", "$ Result"], ["pct", "% Return"]].map(([v, l]) => (
                <button key={v} onClick={() => setMode(v)}
                  className={cn("px-2 py-1 font-medium transition-colors", mode === v ? "bg-gray-900 text-white" : "bg-white text-gray-400 hover:bg-gray-100")}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>

        {S && (
          <div className="mt-1.5 space-y-1">
            <div className="flex gap-5 flex-wrap">
              <Stat label={`${year} return`} value={yearReturn == null ? "—" : `${sign(yearReturn)}${Math.abs(yearReturn).toFixed(2)}%`} tone={tone(yearReturn)} sub={haveBase ? "gain ÷ Jan 1 balance" : "excl. new money"} />
              <Stat label={`Gain ${year}`} value={fmtSigned(haveBase ? yearGain : S.totalResult, globalCurrency)} tone={tone(haveBase ? yearGain : S.totalResult)} sub={haveBase ? "total now − Jan 1 − money added" : undefined} />
              <Stat label="Jan 1 balance" value={fmtMoney(janBalance, globalCurrency)} />
              <Stat label="Money added" value={fmtMoney(moneyAdded, globalCurrency)} />
              <Stat label="Total now" value={fmtMoney(haveBase ? totalValue : S.endValue, globalCurrency)} />
            </div>
            <div className="text-[11px] text-gray-400">
              The chart shows how your holdings did day by day: {fmtSigned(S.priceResult, globalCurrency)} price change + {fmtSigned(S.dividends, globalCurrency)} dividends.
              {haveBase && " The year gain above also includes cash, so the two can differ slightly."}
            </div>
          </div>
        )}

        {/* lines */}
        {perf && (
          <div className="flex flex-wrap gap-1.5 mt-2">
            <span className="flex items-center gap-1.5 text-xs text-gray-700 px-2 py-0.5">
              <span className="w-3 h-1.5 rounded-sm" style={{ background: COLORS["Total Portfolio"] }} />Total Portfolio
            </span>
            {accounts.map(a => (
              <button key={a} onClick={() => toggle(a)}
                className={cn("flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full border transition-colors",
                  lineOn(a) ? "bg-gray-50 border-gray-300 text-gray-700" : "border-transparent text-gray-300 hover:text-gray-500")}>
                <span className="w-3 h-1.5 rounded-sm" style={{ background: COLORS[a] || "#6b7280" }} />{a}
              </button>
            ))}
            {mode === "pct" && perf.hasSp && (
              <button onClick={() => toggle("S&P 500")}
                className={cn("flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full border transition-colors",
                  lineOn("S&P 500") ? "bg-gray-50 border-gray-300 text-gray-700" : "border-transparent text-gray-300 hover:text-gray-500")}>
                <span className="w-3 h-1.5 rounded-sm" style={{ background: COLORS["S&P 500"] }} />S&amp;P 500
              </button>
            )}
            {mode === "pct" && perf.hasTsx && (
              <button onClick={() => toggle("TSX")}
                className={cn("flex items-center gap-1.5 text-xs px-2 py-0.5 rounded-full border transition-colors",
                  lineOn("TSX") ? "bg-gray-50 border-gray-300 text-gray-700" : "border-transparent text-gray-300 hover:text-gray-500")}>
                <span className="w-3 h-1.5 rounded-sm" style={{ background: COLORS.TSX }} />TSX
              </button>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-1">
        {state.status === "loading" && !perf ? (
          <div className="text-center py-12 text-gray-400 text-sm">
            Loading real daily prices for {year}… {state.total > 0 && `${state.done}/${state.total}`}
          </div>
        ) : !perf || perf.points.length < 2 ? (
          <div className="text-center py-12 text-sm text-gray-400">
            Price history isn't available right now.
            <button onClick={() => load(true)} className="ml-2 underline text-blue-500">Try again</button>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={240}>
            <ComposedChart data={chartPoints} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="gradTotal" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={COLORS["Total Portfolio"]} stopOpacity={0.18} />
                  <stop offset="95%" stopColor={COLORS["Total Portfolio"]} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#f0f0f0" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#9ca3af" }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={40} />
              <YAxis tick={{ fontSize: 10, fill: "#9ca3af" }} axisLine={false} tickLine={false} width={58}
                tickFormatter={v => (mode === "pct" ? `${v}%` : fmtAxis(v))} domain={["auto", "auto"]} />
              <ReferenceLine y={0} stroke="#9ca3af" strokeDasharray="2 2" />
              <Tooltip content={<Tip mode={mode} cur={globalCurrency} />} />
              <Area type="monotone" dataKey={totalKey} name="Total Portfolio" stroke={COLORS["Total Portfolio"]}
                strokeWidth={2.5} fill="url(#gradTotal)" dot={false} isAnimationActive={false} />
              {accounts.filter(lineOn).map(a => (
                <Line key={a} type="monotone" dataKey={`${a}${suffix}`} name={a} stroke={COLORS[a] || "#6b7280"}
                  strokeWidth={1.5} strokeDasharray="4 2" dot={false} isAnimationActive={false} />
              ))}
              {mode === "pct" && lineOn("S&P 500") && perf.hasSp && (
                <Line type="monotone" dataKey="S&P 500 %" name="S&P 500" stroke={COLORS["S&P 500"]} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              )}
              {mode === "pct" && lineOn("TSX") && perf.hasTsx && (
                <Line type="monotone" dataKey="TSX %" name="TSX" stroke={COLORS.TSX} strokeWidth={1.5} dot={false} isAnimationActive={false} />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        )}

        {perf && (
          <div className="mt-2 space-y-0.5 text-[11px] text-gray-400">
            <div>
              Uses real daily closing prices and the dates/prices of your buys and sells; new money you add never counts as a gain.
              {mode === "pct" && haveBase ? " Percent view = result ÷ your January 1 balance." : ""}
              {ytdContrib > 0 && ` Contributed this year: ${fmtMoney(ytdContrib, "CAD")}.`}
            </div>
            {earlier.length > 0 && (
              <div>Earlier years: {earlier.map(r => `${r.year} ${sign(r.pctChange)}${Math.abs(r.pctChange).toFixed(1)}%`).join(" · ")}</div>
            )}
            {perf.missing.length > 0 && (
              <div className="text-amber-600">No price history for {perf.missing.length} holding{perf.missing.length > 1 ? "s" : ""} ({perf.missing.slice(0, 6).join(", ")}{perf.missing.length > 6 ? "…" : ""}) — shown flat, so their price moves aren't included.</div>
            )}
            {state.failed.length > 0 && state.status === "ready" && (
              <div className="text-amber-600">Couldn't load price history for {state.failed.slice(0, 6).join(", ")}{state.failed.length > 6 ? "…" : ""} just now. Use the reload button to retry.</div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
