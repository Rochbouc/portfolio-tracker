import { useState, useEffect, useMemo, useRef, useCallback } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Scale, RefreshCw, Sparkles } from "lucide-react"
import { cn } from "@/lib/utils"
import { buildUndervalued } from "@/lib/undervalued"
import { loadStats, cachedEstimates, fillEstimates } from "@/api/intrinsicData"
import { testGroqKey } from "@/api/groq"

const money = (n, cur) => new Intl.NumberFormat("en-CA", { style: "currency", currency: cur || "USD", maximumFractionDigits: n < 10 ? 3 : 2 }).format(n)

export default function UndervaluedHoldings({ stocks = [], prices = {} }) {
  const [tab, setTab] = useState("all")
  const [threshold, setThreshold] = useState(10)
  const [stats, setStats] = useState({})
  const [estimates, setEstimates] = useState(() => cachedEstimates(stocks))
  const [busy, setBusy] = useState("")                 // "" | "stats" | "ai"
  const [progress, setProgress] = useState("")
  const [error, setError] = useState("")
  const stopRef = useRef(false)

  const symbolKey = useMemo(() => [...new Set(stocks.filter(s => s.shares > 0).map(s => s.symbol))].sort().join("|"), [stocks])

  const refreshStats = useCallback(async (force = false) => {
    if (!stocks.length) return
    setBusy("stats"); setProgress("")
    try { setStats(await loadStats(stocks, { force, onProgress: (d, t) => setProgress(`${d}/${t}`) })) } finally { setBusy(""); setProgress("") }
    setEstimates(cachedEstimates(stocks))
  }, [symbolKey])           // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { refreshStats(false) }, [refreshStats])

  const runAi = async () => {
    setError(""); stopRef.current = false; setBusy("ai"); setProgress("")
    try {
      const t = await testGroqKey()                   // explains a bad key up front instead of 80 failed calls
      if (!t.ok) { setError(t.message); return }
      const r = await fillEstimates(stocks, stats, { onProgress: (d, n) => { setProgress(`${d}/${n}`); setEstimates(cachedEstimates(stocks)) }, shouldStop: () => stopRef.current })
      if (r.error) setError(r.error.message)
    } finally { setBusy(""); setProgress(""); setEstimates(cachedEstimates(stocks)) }
  }

  const res = useMemo(() => buildUndervalued({ stocks, prices, stats, estimates, threshold }), [stocks, prices, stats, estimates, threshold])
  const list = tab === "ca" ? res.ca : tab === "us" ? res.us : res.all
  const aiCount = Object.keys(estimates).length

  return (
    <Card className="bg-white">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-sm flex items-center gap-2">
            <Scale className="h-4 w-4 text-emerald-500" />
            Undervalued Holdings
            <span className="text-xs font-normal text-gray-400">intrinsic value more than</span>
            <input type="number" min="0" max="100" value={threshold} onChange={e => setThreshold(Math.max(0, +e.target.value || 0))}
              className="w-12 text-xs border border-gray-200 rounded px-1 py-0.5 text-gray-700" />
            <span className="text-xs font-normal text-gray-400">% above the price</span>
          </CardTitle>
          <div className="flex items-center gap-2">
            <button onClick={runAi} disabled={!!busy} title="Ask the AI for analyst target prices for the holdings that don't have one yet"
              className="flex items-center gap-1.5 text-xs text-purple-600 border border-purple-200 rounded px-2 py-1 hover:bg-purple-50 disabled:opacity-50">
              <Sparkles className="h-3 w-3" />{busy === "ai" ? `Getting targets… ${progress}` : "Get analyst targets"}
            </button>
            {busy === "ai" && <button onClick={() => { stopRef.current = true }} className="text-xs text-gray-400 underline">stop</button>}
            <button onClick={() => refreshStats(true)} disabled={!!busy} title="Reload prices"
              className="p-1 rounded border text-gray-400 hover:bg-gray-100 disabled:opacity-50">
              <RefreshCw className={cn("h-3 w-3", busy === "stats" && "animate-spin")} />
            </button>
          </div>
        </div>
        <div className="flex gap-1.5 mt-2">
          {[["all", "All", res.all.length], ["ca", "🍁 Canadian", res.ca.length], ["us", "🇺🇸 US", res.us.length]].map(([id, label, n]) => (
            <button key={id} onClick={() => setTab(id)}
              className={cn("text-xs px-2.5 py-1 rounded-full border transition-colors", tab === id ? "bg-gray-900 text-white border-gray-900" : "text-gray-500 border-gray-200 hover:bg-gray-50")}>
              {label} <span className="opacity-70">({n})</span>
            </button>
          ))}
        </div>
        {error && <div className="mt-2 text-xs text-red-600 bg-red-50 rounded px-3 py-2">{error}</div>}
      </CardHeader>

      <CardContent className="p-0">
        {busy === "stats" && Object.keys(stats).length === 0 ? (
          <div className="text-center py-8 text-gray-400 text-xs">Loading prices… {progress}</div>
        ) : list.length === 0 ? (
          <div className="text-center py-8 text-gray-400 text-xs">
            No {tab === "ca" ? "Canadian " : tab === "us" ? "US " : ""}holdings are {threshold}% or more below their intrinsic value right now.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-gray-400">
                  <th className="px-3 py-1.5 text-left font-normal">Stock</th>
                  <th className="px-3 py-1.5 text-right font-normal">Price</th>
                  <th className="px-3 py-1.5 text-right font-normal">Intrinsic value</th>
                  <th className="px-3 py-1.5 text-right font-normal">Upside</th>
                  <th className="px-3 py-1.5 text-left font-normal hidden md:table-cell">Based on</th>
                </tr>
              </thead>
              <tbody>
                {list.map(r => (
                  <tr key={r.symbol} className="border-t border-gray-50 hover:bg-gray-50">
                    <td className="px-3 py-1.5">
                      <div className="font-semibold text-gray-900">{r.symbol}</div>
                      <div className="text-[10px] text-gray-400">{r.name} · {r.accounts.join(", ")}</div>
                    </td>
                    <td className="px-3 py-1.5 text-right text-gray-700">{money(r.price, r.currency)}</td>
                    <td className="px-3 py-1.5 text-right text-gray-700">{money(r.intrinsic, r.currency)}</td>
                    <td className="px-3 py-1.5 text-right font-bold text-green-600">
                      +{r.upside.toFixed(1)}%
                      {r.upside > 100 && <span title="A gap this large usually means a wrong or stale price, or the wrong ticker — check it before trusting it" className="ml-1 text-amber-500 cursor-help">⚠</span>}
                    </td>
                    <td className="px-3 py-1.5 text-gray-400 text-[10px] hidden md:table-cell">{r.basis}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-3 py-2 text-[10px] text-gray-400 border-t border-gray-50">
          Intrinsic value = the analyst target average when there is one ({aiCount} holding{aiCount === 1 ? "" : "s"} have one), otherwise the 200-day average price × 1.10 — the same rule as the stock detail panel.
          Analyst targets come from an AI estimate, not a live feed, so treat the list as a starting point for research. {res.noData.length > 0 && `${res.noData.length} holding${res.noData.length > 1 ? "s" : ""} had no usable data.`}
        </div>
      </CardContent>
    </Card>
  )
}
