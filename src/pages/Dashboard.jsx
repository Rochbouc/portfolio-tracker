import { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { convertDiv } from "@/lib/dividendFx"
import { getRate } from "@/api/rateContext"
import { getYearContributions } from "@/lib/contributions"
import { Stock, Transaction, Dividend, CashPosition, CashContribution, adjustCash, setCash, deleteCash, cloudSetValue } from "@/api/localData";
import { fetchQuote, fetchQuoteYTD, searchTickers, fetchUSDCADRate } from "@/api/stockSearch";
import { ensureAnalystEstimate } from "@/api/analystEstimate";
import RangeBar from "@/components/portfolio/RangeBar";
import { getPaySchedule, getKnownRatePerShare, isDividendRefreshDue, refreshDividendScheduleCache, setDividendHistory, getHistoryProfile, getPayoutProfile, enrollDividendPayers, needsLiveSchedule, syncRatesFromHistory } from "@/api/dividendData";
import { projectProfile, isRecordedNear, parseISO, toISO } from "@/api/dividendEngine";
import { applyAutoDeposits } from "@/lib/autoDeposits";
import UndervaluedHoldings from "@/components/portfolio/UndervaluedHoldings";
import { loadDeclaredDividends, declaredFor, declaredFreq, netFactor } from "@/api/declaredDividends";
import { StockLogo as StockLogoShared } from "@/components/ui/StockPopup";
import { logout } from "@/components/auth/Login";
import { ToastProvider, useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import StockDetailPanel from "@/components/portfolio/StockDetailPanel";
import ClosedPositions from "@/components/portfolio/ClosedPositions";
import Watchlist from "@/components/portfolio/Watchlist";
import PositionSummary from "@/components/analytics/PositionSummary";
import { Widget, WidgetGrid, WidgetErrorBoundary } from "@/components/layout/DashboardLayout";
import AddStockForm from "@/components/portfolio/AddStockForm";
import DataBackup from "@/components/portfolio/DataBackup";
import AddTransactionForm from "@/components/transactions/AddTransactionForm";
import TransactionList from "@/components/transactions/TransactionList";
import AddDividendForm from "@/components/dividends/AddDividendForm";
import DividendList from "@/components/dividends/DividendList";
import DividendCharts from "@/components/dividends/DividendCharts";
import DividendActualVsPredicted from "@/components/dividends/DividendActualVsPredicted";
import DividendCalendarView from "@/components/dividends/DividendCalendarView";
import PortfolioPerformanceChart from "@/components/analytics/PortfolioPerformanceChart";
import DividendCalendar from "@/components/dividends/DividendCalendar";
import CashModal from "@/components/portfolio/CashModal";
import ImportStocks from "@/components/settings/ImportStocks";
import TFSATracker from "@/components/settings/TFSATracker";
import LoanTracker from "@/components/settings/LoanTracker";
import YearOverYear from "@/components/analytics/YearOverYear";
import HistoricalDividends from "@/components/analytics/HistoricalDividends";
import ProjectionAt60, { getProjectionYearContribution } from "@/components/analytics/ProjectionAt60";
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend as RLegend } from "recharts";
import { RefreshCw, Plus, Receipt, Coins, TrendingUp, ChevronDown, ChevronUp, Bell, Briefcase, Wallet, Loader2, Send, Search, DollarSign, Pencil, LogOut, Check, X } from "lucide-react";
import { cn } from "@/lib/utils";

function fmt(n, currency) {
  if (n == null || isNaN(n)) return "-";
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: currency || "USD", maximumFractionDigits: 2 }).format(n);
}

// ── Stock Logo — delegates to StockPopup.jsx ──────────────────────
function StockLogo({ symbol, name, size }) {
  return <StockLogoShared symbol={symbol} name={name} size={size || 36} />;
}

function groupByAccount(stocks) {
  const groups = {};
  stocks.forEach(s => {
    const a = s.account_type || "Unassigned";
    if (!groups[a]) groups[a] = [];
    groups[a].push(s);
  });
  // Sort stocks alphabetically within each group
  Object.keys(groups).forEach(a => {
    groups[a].sort((a, b) => (a.symbol || "").localeCompare(b.symbol || ""));
  });
  return groups;
}

// ── Monthly Dividend Chart ─────────────────────────────────────────
function MonthlyDividendChart({ dividends, stocks, totalDividendsReceived }) {
  const year = new Date().getFullYear()
  const [divCurrency, setDivCurrency] = useState("CAD")
  const USD_CAD = getRate()
  const CAD_USD = 1 / USD_CAD

  const monthly = Array.from({ length: 12 }, (_, i) => ({
    month: new Date(2024, i).toLocaleString("default", { month: "short" }),
    amount: 0,
  }))
  dividends.forEach(d => {
    if (!d.date) return
    // Use string slice to avoid timezone issues
    if (d.date.slice(0,4) !== String(year)) return
    const monthIdx = parseInt(d.date.slice(5,7), 10) - 1  // 0-based
    if (monthIdx < 0 || monthIdx > 11) return
    const stock = stocks?.find(s => s.id === d.stock_id)
    const stockCur = d.currency || stock?.currency || "CAD"
    let amt = d.amount || 0
    amt = convertDiv(d, amt, stockCur, divCurrency, USD_CAD)
    monthly[monthIdx].amount += amt
  })
  // Use totalDividendsReceived from main page if available (matches the main card)
  const total = divCurrency === "CAD" && totalDividendsReceived != null
    ? totalDividendsReceived
    : monthly.reduce((s, m) => s + m.amount, 0)
  return (
    <Card className="mb-4">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-green-500" />
          Monthly Dividend Income - {year}
        </CardTitle>
        <div className="flex items-center gap-3">
          <div className="flex rounded border overflow-hidden text-xs">
            {["USD","CAD"].map(c => (
              <button key={c} onClick={() => setDivCurrency(c)}
                className={cn("px-2 py-0.5 font-medium transition-colors",
                  divCurrency===c ? "bg-gray-800 text-white" : "bg-white text-gray-400 hover:bg-gray-50")}>
                {c === "USD" ? "🇺🇸 USD" : "🍁 CAD"}
              </button>
            ))}
          </div>
          <div className="text-right">
            <div className="text-xs text-gray-400">Total {year}</div>
            <div className="font-bold text-green-600">{fmt(total, divCurrency)}</div>
          </div>
        </div>
      </CardHeader>
      <CardContent className="pt-0">
        <ResponsiveContainer width="100%" height={150}>
          <AreaChart data={monthly}>
            <defs>
              <linearGradient id="dg" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
              </linearGradient>
            </defs>
            <XAxis dataKey="month" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} width={40} tickFormatter={v => "$" + v} />
            <Tooltip formatter={v => [fmt(v, divCurrency), "Dividends"]} />
            <Area type="monotone" dataKey="amount" stroke="#10b981" strokeWidth={2} fill="url(#dg)" dot={{ r: 3, fill: "#10b981" }} />
          </AreaChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

// ── Price Alerts ───────────────────────────────────────────────────
function PriceAlertsPanel() {
  const [alerts, setAlerts] = useState(() => { try { return JSON.parse(localStorage.getItem("price_alerts") || "[]") } catch { return [] } });
  const [symbol, setSymbol]       = useState("");
  const [condition, setCondition] = useState("above");
  const [targetPrice, setTarget]  = useState("");
  const [adding, setAdding]       = useState(false);
  const [triggered, setTriggered] = useState({});

  // Sync with Watchlist — reload alerts when storage changes
  useEffect(() => {
    function onStorage(e) {
      if (e.key === "price_alerts") {
        try { setAlerts(JSON.parse(e.newValue || "[]")) } catch {}
      }
    }
    window.addEventListener("storage", onStorage)
    // Also poll every 2s in case Watchlist is on same tab
    const id = setInterval(() => {
      try {
        const stored = JSON.parse(localStorage.getItem("price_alerts") || "[]")
        setAlerts(prev => JSON.stringify(prev) !== JSON.stringify(stored) ? stored : prev)
      } catch {}
    }, 2000)
    return () => { window.removeEventListener("storage", onStorage); clearInterval(id) }
  }, []);

  function saveAlerts(list) { localStorage.setItem("price_alerts", JSON.stringify(list)); setAlerts(list); cloudSetValue("price_alerts", list); }

  function addAlert() {
    if (!symbol.trim() || !targetPrice) return;
    const alert = { id: Date.now().toString(), symbol: symbol.trim().toUpperCase(), condition, targetPrice: parseFloat(targetPrice), createdAt: new Date().toISOString(), active: true };
    saveAlerts([...alerts, alert]);
    setSymbol(""); setTarget(""); setAdding(false);
  }

  function removeAlert(id) { saveAlerts(alerts.filter(a => a.id !== id)); }
  function toggleAlert(id) { saveAlerts(alerts.map(a => a.id === id ? { ...a, active: !a.active } : a)); }

  // Check alerts against live prices every 60s
  useEffect(() => {
    async function check() {
      const active = alerts.filter(a => a.active);
      if (active.length === 0) return;
      const newTriggered = {};
      await Promise.allSettled(active.map(async a => {
        try {
          const q = await fetchQuote(a.symbol);
          const price = q?.price;
          if (!price) return;
          const hit = a.condition === "above" ? price >= a.targetPrice : price <= a.targetPrice;
          if (hit) newTriggered[a.id] = price;
        } catch {}
      }));
      if (Object.keys(newTriggered).length > 0) setTriggered(prev => ({ ...prev, ...newTriggered }));
    }
    check();
    const id = setInterval(check, 60000);
    return () => clearInterval(id);
  }, [alerts]);

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between pb-3">
        <CardTitle className="text-sm flex items-center gap-2"><Bell className="h-4 w-4" />Price Alerts</CardTitle>
        <Button size="sm" variant="outline" className="h-7 text-xs gap-1" onClick={() => setAdding(v => !v)}>
          <Plus className="h-3 w-3" />{adding ? "Cancel" : "Add Alert"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {adding && (
          <div className="space-y-2 p-3 bg-gray-50 rounded-lg border border-gray-200">
            <div className="grid grid-cols-3 gap-2">
              <input value={symbol} onChange={e => setSymbol(e.target.value.toUpperCase())} placeholder="AAPL"
                className="border border-gray-300 rounded px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-blue-500" />
              <select value={condition} onChange={e => setCondition(e.target.value)}
                className="border border-gray-300 rounded px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-blue-500">
                <option value="above">Above</option>
                <option value="below">Below</option>
              </select>
              <input type="number" value={targetPrice} onChange={e => setTarget(e.target.value)} placeholder="Price"
                className="border border-gray-300 rounded px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-blue-500" />
            </div>
            <Button size="sm" className="w-full text-xs" onClick={addAlert} disabled={!symbol.trim() || !targetPrice}>
              Add Alert
            </Button>
          </div>
        )}
        {alerts.length === 0 && !adding && (
          <div className="text-center py-4 text-gray-400 text-xs">
            <Bell className="h-6 w-6 mx-auto mb-2 opacity-30" />No price alerts set
          </div>
        )}
        {alerts.map(a => {
          const isHit = !!triggered[a.id];
          return (
            <div key={a.id} className={cn("flex items-center justify-between rounded-lg px-3 py-2 border text-xs",
              isHit ? "bg-yellow-50 border-yellow-300" : a.active ? "bg-white border-gray-200" : "bg-gray-50 border-gray-200 opacity-60")}>
              <div className="flex items-center gap-2 min-w-0">
                {isHit && <Bell className="h-3.5 w-3.5 text-yellow-500 flex-shrink-0 animate-pulse" />}
                <div>
                  <span className="font-semibold text-gray-900">{a.symbol}</span>
                  <span className="text-gray-500 ml-1.5">{a.condition === "above" ? "≥" : "≤"} ${a.targetPrice.toFixed(2)}</span>
                  {isHit && <span className="ml-1.5 text-yellow-600 font-medium">🔔 Hit at ${triggered[a.id].toFixed(2)}!</span>}
                </div>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button onClick={() => toggleAlert(a.id)} className={cn("text-[10px] px-1.5 py-0.5 rounded border",
                  a.active ? "border-green-300 text-green-600 bg-green-50" : "border-gray-300 text-gray-400")}>
                  {a.active ? "On" : "Off"}
                </button>
                <button onClick={() => removeAlert(a.id)} className="text-gray-300 hover:text-red-500 p-0.5">✕</button>
              </div>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

// ── Buy Opportunities (real data via Yahoo Finance screener proxy) ──


// Broad market screener lists — US + Canadian stocks, not tied to portfolio
const SCREENER_LISTS = {
  "Undervalued": {
    desc: "Stocks trading below analyst 12-month price target — US & Canadian markets",
    symbols: [
      { symbol: "AAPL",    name: "Apple Inc." },
      { symbol: "GOOGL",   name: "Alphabet Inc." },
      { symbol: "META",    name: "Meta Platforms" },
      { symbol: "AMZN",   name: "Amazon.com" },
      { symbol: "TD.TO",  name: "Toronto-Dominion Bank" },
      { symbol: "CNR.TO", name: "Canadian National Railway" },
      { symbol: "ENB.TO", name: "Enbridge Inc." },
      { symbol: "CP.TO",  name: "Canadian Pacific Kansas City" },
      { symbol: "BNS.TO", name: "Bank of Nova Scotia" },
      { symbol: "CM.TO",  name: "CIBC" },
    ],
  },
  "Strong Buy": {
    desc: "Analyst consensus Strong Buy — top-rated US & Canadian stocks right now",
    symbols: [
      { symbol: "NVDA",    name: "NVIDIA Corp." },
      { symbol: "MSFT",   name: "Microsoft Corp." },
      { symbol: "SHOP.TO",name: "Shopify Inc." },
      { symbol: "ATD.TO", name: "Alimentation Couche-Tard" },
      { symbol: "MFC.TO", name: "Manulife Financial" },
      { symbol: "SLF.TO", name: "Sun Life Financial" },
      { symbol: "WSP.TO", name: "WSP Global" },
      { symbol: "CSU.TO", name: "Constellation Software" },
      { symbol: "V",      name: "Visa Inc." },
      { symbol: "MA",     name: "Mastercard Inc." },
    ],
  },
  "Below 200 SMA": {
    desc: "Stocks below their 200-day moving average — potential recovery entry points",
    symbols: [
      { symbol: "TSLA",   name: "Tesla Inc." },
      { symbol: "PYPL",   name: "PayPal Holdings" },
      { symbol: "DIS",    name: "The Walt Disney Co." },
      { symbol: "UBER",   name: "Uber Technologies" },
      { symbol: "BCE.TO", name: "BCE Inc." },
      { symbol: "TRP.TO", name: "TC Energy Corp." },
      { symbol: "POW.TO", name: "Power Corporation of Canada" },
      { symbol: "MRU.TO", name: "Metro Inc." },
      { symbol: "T.TO",   name: "Telus Corp." },
      { symbol: "RCI.B.TO",name: "Rogers Communications" },
    ],
  },
  "High Dividend": {
    desc: "High dividend yield stocks — income-focused picks, US & Canadian markets",
    symbols: [
      { symbol: "BCE.TO", name: "BCE Inc." },
      { symbol: "ENB.TO", name: "Enbridge Inc." },
      { symbol: "TRP.TO", name: "TC Energy Corp." },
      { symbol: "BNS.TO", name: "Bank of Nova Scotia" },
      { symbol: "T.TO",   name: "Telus Corp." },
      { symbol: "TD.TO",  name: "Toronto-Dominion Bank" },
      { symbol: "BMO.TO", name: "Bank of Montreal" },
      { symbol: "MFC.TO", name: "Manulife Financial" },
      { symbol: "KO",     name: "Coca-Cola Co." },
      { symbol: "PFE",    name: "Pfizer Inc." },
    ],
  },
};

function BuyOpportunitiesPanel() {
  const [criteria, setCriteria] = useState("Undervalued");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [analyzed, setAnalyzed] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [detailStock, setDetailStock] = useState(null); // for logo click detail panel

  const analyze = async (overrideSymbols) => {
    setLoading(true);
    setAnalyzed(true);
    const list = overrideSymbols || SCREENER_LISTS[criteria].symbols;
    try {
      const quotes = await Promise.allSettled(
        list.map(async ({ symbol, name }) => {
          const q = await fetchQuote(symbol);
          return { symbol, name, ...q };
        })
      );
      const valid = quotes
        .filter(r => r.status === "fulfilled" && r.value?.price)
        .map(r => r.value)
        .sort((a, b) => (b.changePercent || 0) - (a.changePercent || 0));
      setResults(valid);
    } catch { setResults([]); }
    finally { setLoading(false); }
  };

  const handleSearch = async () => {
    const sym = searchInput.trim().toUpperCase();
    if (!sym) return;
    setLoading(true);
    setAnalyzed(true);
    try {
      const { searchTickers: _search } = { searchTickers };
      const found = await _search(sym);
      const top = found.slice(0, 8).map(f => ({ symbol: f.symbol, name: f.name }));
      if (top.length > 0) await analyze(top);
      else setResults([]);
    } catch { setResults([]); }
    finally { setLoading(false); }
  };

  useEffect(() => { setResults([]); setAnalyzed(false); }, [criteria]);

  return (
    <>
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center gap-2">
          <div className="w-4 h-4 rounded-full bg-green-500 flex items-center justify-center text-white text-[9px] font-bold">$</div>
          Buy Opportunities
        </CardTitle>
        <div className="flex gap-1 flex-wrap mt-1">
          {Object.keys(SCREENER_LISTS).map(o => (
            <button key={o} onClick={() => setCriteria(o)}
              className={cn("text-xs px-2 py-0.5 rounded border transition-colors",
                criteria === o ? "bg-gray-900 text-white border-gray-900" : "border-gray-300 text-gray-500 hover:border-gray-600 hover:text-gray-800")}>
              {o}
            </button>
          ))}
        </div>
      </CardHeader>
      <CardContent className="pt-1 space-y-2">
        <p className="text-xs text-gray-400">{SCREENER_LISTS[criteria].desc}</p>

        {/* Custom symbol search */}
        <div className="flex gap-1">
          <input
            value={searchInput}
            onChange={e => setSearchInput(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") handleSearch(); }}
            placeholder="Search any stock (e.g. RY.TO, AAPL)..."
            className="flex-1 text-xs border border-gray-300 rounded px-2 py-1.5 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
          />
          <Button size="sm" variant="outline" className="h-7 px-2" onClick={handleSearch} disabled={loading}>
            <Search className="h-3.5 w-3.5" />
          </Button>
        </div>

        {!analyzed && (
          <Button size="sm" className="w-full text-xs gap-1.5" onClick={() => analyze()}>
            <Search className="h-3.5 w-3.5" /> Analyze Market
          </Button>
        )}
        {loading && (
          <div className="flex items-center justify-center py-4 gap-2 text-sm text-gray-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Fetching live prices...
          </div>
        )}
        {!loading && analyzed && results.length > 0 && (
          <div className="space-y-1">
            {results.map(r => (
              <div key={r.symbol} className="flex items-center justify-between py-1.5 px-2 rounded hover:bg-gray-50">
                <div className="flex items-center gap-2 min-w-0">
                  <button
                    onClick={() => setDetailStock({ symbol: r.symbol, name: r.name, shares: 0, avg_cost: r.price, currency: r.currency || "USD" })}
                    className="flex-shrink-0 rounded hover:ring-2 hover:ring-blue-400 transition-all"
                    title={`View details for ${r.symbol}`}
                  >
                    <StockLogo symbol={r.symbol} name={r.name} size={26} />
                  </button>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">{r.symbol}</div>
                    <div className="text-xs text-gray-400 truncate max-w-[110px]">{r.name}</div>
                  </div>
                </div>
                <div className="text-right flex-shrink-0 ml-1">
                  <div className="text-xs font-semibold">{fmt(r.price, r.currency || "USD")}</div>
                  <div className={cn("text-xs font-medium", (r.changePercent || 0) >= 0 ? "text-green-600" : "text-red-600")}>
                    {(r.changePercent || 0) >= 0 ? "+" : ""}{(r.changePercent || 0).toFixed(2)}%
                  </div>
                </div>
              </div>
            ))}
            <Button size="sm" variant="outline" className="w-full text-xs mt-1 gap-1" onClick={() => analyze()}>
              <RefreshCw className="h-3 w-3" /> Refresh
            </Button>
          </div>
        )}
        {!loading && analyzed && results.length === 0 && (
          <div className="text-center py-3 text-xs text-gray-400">
            Could not fetch prices. Check connection.
            <Button size="sm" variant="outline" className="w-full text-xs mt-2" onClick={() => analyze()}>Retry</Button>
          </div>
        )}
      </CardContent>
    </Card>

    {/* Stock detail dialog triggered by logo click */}
    {detailStock && (
      <Dialog open={!!detailStock} onOpenChange={open => { if (!open) setDetailStock(null) }}>
        <DialogContent className="max-w-lg p-0 overflow-hidden">
          <StockDetailPanel
            stock={detailStock}
            quote={null}
            onClose={() => setDetailStock(null)}
          />
        </DialogContent>
      </Dialog>
    )}
  </>
  );
}

// ── Shared AI helpers ──────────────────────────────────────────────
// ── Groq AI — free tier, CORS-enabled, no special headers ─────────
// Get a free key at https://console.groq.com (no credit card needed)
const GROQ_KEY_STORAGE = "groq_api_key";
const getGroqKey = () => localStorage.getItem(GROQ_KEY_STORAGE) || "";
const saveGroqKey = k => { const v = k.trim(); localStorage.setItem(GROQ_KEY_STORAGE, v); cloudSetValue(GROQ_KEY_STORAGE, v); };

function GroqKeyPrompt({ onSaved }) {
  const [val, setVal] = useState("");
  const [err, setErr] = useState("");
  const save = () => {
    if (!val.trim()) { setErr("Please enter a key"); return; }
    if (!val.startsWith("gsk_")) { setErr("Groq keys start with gsk_"); return; }
    saveGroqKey(val.trim());
    onSaved();
  };
  return (
    <div className="space-y-2.5 p-1">
      <div className="rounded-md bg-blue-50 border border-blue-100 p-2.5 text-xs text-blue-800 leading-relaxed">
        <strong>Free AI setup — takes 1 minute:</strong>
        <ol className="mt-1 ml-3 list-decimal space-y-0.5">
          <li>Go to <a href="https://console.groq.com" target="_blank" rel="noreferrer" className="underline font-medium">console.groq.com</a></li>
          <li>Sign up free (no credit card)</li>
          <li>Click <strong>API Keys → Create API Key</strong></li>
          <li>Paste the key below</li>
        </ol>
      </div>
      <div className="flex gap-1">
        <input
          type="password"
          value={val}
          onChange={e => { setVal(e.target.value); setErr(""); }}
          placeholder="gsk_..."
          onKeyDown={e => e.key === "Enter" && save()}
          className="flex-1 text-xs border border-gray-300 rounded px-2 py-1.5 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
        />
        <button onClick={save} className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded hover:bg-blue-700 whitespace-nowrap">
          Save Key
        </button>
      </div>
      {err && <p className="text-xs text-red-500">{err}</p>}
    </div>
  );
}

async function callGroq(system, userMessage, history = [], maxTokens = 800, reasoningEffort = "low") {
  const key = getGroqKey();
  if (!key) throw new Error("NO_KEY");
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: "openai/gpt-oss-20b",   // free, fast Groq model
      max_tokens: maxTokens,
      // gpt-oss-20b is a reasoning model — without this it can spend its
      // whole token budget on internal "thinking" and never actually
      // produce a visible reply. "low" keeps quick Q&A fast and reliable;
      // callers doing more complex analysis can pass "medium"/"high".
      reasoning_effort: reasoningEffort,
      temperature: 0.7,
      messages: [
        { role: "system", content: system },
        ...history,
        { role: "user", content: userMessage },
      ],
    }),
  });
  if (res.status === 401) throw new Error("Invalid API key. Please check your Groq key.");
  if (res.status === 429) throw new Error("Rate limit reached. Please wait a moment and try again.");
  if (!res.ok) throw new Error(`API error ${res.status}`);
  const data = await res.json();
  if (data.error) throw new Error(data.error.message || JSON.stringify(data.error));
  return data.choices?.[0]?.message?.content || "";
}

// ── Shared: fetch live quote context for Groq ─────────────────────
async function fetchLiveContext(symbols) {
  const PROXIES = [
    url => `https://portfolio-tracker-proxy.boucher-roch.workers.dev/?url=${encodeURIComponent(url)}`,
    url => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    url => `https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(url)}`,
    url => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
  ];
  const results = [];
  await Promise.allSettled(symbols.map(async sym => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
    for (const proxy of PROXIES) {
      try {
        const res = await fetch(proxy(url), { signal: AbortSignal.timeout(6000) });
        if (!res.ok) continue;
        const data = await res.json();
        const meta = data?.chart?.result?.[0]?.meta;
        if (!meta) continue;
        const chg = meta.regularMarketPrice - meta.previousClose;
        const chgPct = (chg / meta.previousClose * 100).toFixed(2);
        results.push(
          `${sym}: price $${meta.regularMarketPrice?.toFixed(2)} (${chgPct >= 0 ? "+" : ""}${chgPct}% today), ` +
          `52w high $${meta.fiftyTwoWeekHigh?.toFixed(2)}, 52w low $${meta.fiftyTwoWeekLow?.toFixed(2)}, ` +
          `mktcap ${meta.marketCap ? "$" + (meta.marketCap/1e9).toFixed(1) + "B" : "N/A"}`
        );
        break;
      } catch { continue; }
    }
  }));
  return results.join("\n");
}

// ── AI News Sentiment (Groq + live Yahoo Finance context) ──────────
function AISentimentPanel() {
  const [loading, setLoading]     = useState(false);
  const [results, setResults]     = useState(null);
  const [symbolInput, setSymbol]  = useState("AAPL, MSFT, NVDA, TD.TO, SHOP.TO, ENB.TO, RY.TO, GOOGL");
  const [hasKey, setHasKey]       = useState(!!getGroqKey());

  const refresh = async () => {
    setLoading(true);
    setResults(null);
    try {
      const symbols = symbolInput.split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
      // Step 1: fetch live price data from Yahoo Finance
      const liveCtx = await fetchLiveContext(symbols);
      // Step 2: send to Groq with live data as context
      const today = new Date().toLocaleDateString("en-CA");
      const text = await callGroq(
        `You are a financial analyst. Today is ${today}. The user has provided live market data fetched right now from Yahoo Finance. Use ONLY these real numbers in your analysis — do not invent or substitute different prices.`,
        `Here is today's live market data:\n${liveCtx}\n\nFor each stock above, give exactly one line:\nSYMBOL: Bullish/Neutral/Bearish — one sentence using the actual price and % change shown above. Note this is not financial advice.`
      );
      setResults({ text });
    } catch (err) {
      if (err.message === "NO_KEY") setHasKey(false);
      else setResults({ error: err.message });
    } finally { setLoading(false); }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <span>📰</span> AI News Sentiment
            <span className="text-[10px] font-normal text-green-600 bg-green-50 px-1.5 py-0.5 rounded ml-1">live prices</span>
          </span>
          {hasKey && <button onClick={() => { saveGroqKey(""); setHasKey(false); setResults(null); }} className="text-[10px] text-gray-300 hover:text-gray-500">change key</button>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {!hasKey ? <GroqKeyPrompt onSaved={() => setHasKey(true)} /> : (
          <>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Stocks to analyze (comma separated)</label>
              <textarea value={symbolInput} onChange={e => setSymbol(e.target.value)}
                placeholder="AAPL, TD.TO, SHOP.TO, NVDA..." rows={2}
                className="w-full text-xs border border-gray-300 rounded px-2 py-1.5 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500 resize-none" />
            </div>
            <Button size="sm" className="w-full text-xs gap-1.5" onClick={refresh} disabled={loading}>
              <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
              {loading ? "Fetching live data + analyzing..." : "Get Live Sentiment"}
            </Button>
            {results?.error && <div className="text-xs text-red-500 bg-red-50 rounded p-2">{results.error}</div>}
            {results?.text && (
              <div className="space-y-1 mt-1">
                {results.text.split("\n").filter(l => l.trim()).map((line, i) => (
                  <div key={i} className={cn("text-xs rounded-md px-2.5 py-1.5 leading-relaxed",
                    line.toLowerCase().includes("bullish") ? "bg-green-50 border border-green-100 text-green-800"
                    : line.toLowerCase().includes("bearish") ? "bg-red-50 border border-red-100 text-red-800"
                    : "bg-gray-50 border border-gray-100 text-gray-700")}>
                    {line}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ── AI Stock Assistant (Groq + live Yahoo Finance context) ─────────
// ── Preset research prompt for the AI Stock Assistant's growth-screener button ──
const AGGRESSIVE_GROWTH_PROMPT = `Act as an aggressive-growth hedge fund manager.

I am looking for stocks with the potential to outperform the market over the next 3-5 years.

Requirements:
- High risk, high reward
- Market cap under $100 billion preferred
- Exclude mega-caps such as Microsoft, Apple, Amazon, Alphabet, Meta, Nvidia, Tesla, Berkshire Hathaway and JPMorgan.
- Focus on companies benefiting from major trends:
 • Artificial Intelligence
 • Data Centers
 • Cybersecurity
 • Defense Technology
 • Robotics
 • Quantum Computing
 • Energy Infrastructure
 • Nuclear Energy
 • Space Technology
 • Digital Assets / Blockchain
 • Healthcare Innovation

Based on your knowledge, identify companies that are commonly discussed in financial media, hedge fund commentary, analyst notes, and growth-investor communities as being tied to these trends. You don't have live web access, so be upfront if a name or claim might be dated rather than presenting it as current.

For each stock provide:
- Ticker
- Country (US or Canada)
- Market Cap
- Why it is trending
- Revenue growth rate
- Profitability trend
- Competitive advantage
- Key catalysts for the next 12-24 months
- Biggest risks
- Expected upside if the investment thesis succeeds

Then rank:
1. Top 10 US stocks
2. Top 10 Canadian stocks
3. Top 5 highest conviction ideas regardless of country

Finally, build a $100,000 aggressive portfolio with allocation percentages and explain why each position deserves its weight.`;

function AIAssistantPanel() {
  const [msgs, setMsgs]   = useState([{ role: "assistant", text: "Hi! Ask me about any stock — I'll pull today's live price data before answering." }]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [hasKey, setHasKey]   = useState(!!getGroqKey());
  const histRef = useRef([]);
  const endRef  = useRef(null);

  const SUGGESTIONS = ["What's today's price of NVDA?", "Compare TD.TO vs RY.TO today", "Is SHOP.TO up or down this week?", "Top Canadian dividend stocks?"];

  // Preset long-form research prompt — see AGGRESSIVE_GROWTH_PROMPT below.
  // Note: Groq's openai/gpt-oss-20b has no live web/browsing access, so
  // it can't actually pull real-time Reddit/StockTwits/analyst data. The
  // system prompt below tells it to be upfront about that instead of
  // inventing specific "trending today" claims it can't verify.
  const runAggressiveGrowthScreen = () => send(AGGRESSIVE_GROWTH_PROMPT, { maxTokens: 3500, skipLiveContext: true, reasoningEffort: "medium" });

  const send = async (text, opts = {}) => {
    const q = (text || input).trim();
    if (!q || loading) return;
    setInput("");
    histRef.current = [...histRef.current, { role: "user", content: q }];
    setMsgs(m => [...m, { role: "user", text: q }]);
    setLoading(true);
    try {
      // Extract ticker-like tokens from the question to prefetch live data
      const tickers = [...q.matchAll(/\b([A-Z]{1,5}(?:\.[A-Z]{2})?)\b/g)]
        .map(m => m[1])
        .filter(t => t.length >= 2 && !["IS","THE","AND","FOR","OR","IN","AT","VS","TO","UP","ON","BE","MY","WE"].includes(t))
        .slice(0, 5);
      let liveCtx = "";
      if (tickers.length > 0 && !opts.skipLiveContext) {
        liveCtx = await fetchLiveContext(tickers);
      }
      const today = new Date().toLocaleDateString("en-CA");
      const systemPrompt = `You are a stock market assistant for US (NYSE/NASDAQ) and Canadian (TSX/TSX-V) markets. Today is ${today}.${liveCtx ? `\n\nLive market data fetched right now:\n${liveCtx}\n\nUse these exact numbers when discussing these stocks.` : ""}\nBe concise and specific. Always note this is not financial advice.`;
      const reply = await callGroq(systemPrompt, q, histRef.current.slice(0, -1), opts.maxTokens || 800, opts.reasoningEffort || "low");
      histRef.current = [...histRef.current, { role: "assistant", content: reply }];
      setMsgs(m => [...m, { role: "assistant", text: reply }]);
    } catch (err) {
      if (err.message === "NO_KEY") { setHasKey(false); return; }
      setMsgs(m => [...m, { role: "assistant", text: `Error: ${err.message}` }]);
    } finally {
      setLoading(false);
      setTimeout(() => endRef.current?.scrollIntoView({ behavior: "smooth" }), 100);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <span>🤖</span> AI Stock Assistant
            <span className="text-[10px] font-normal text-green-600 bg-green-50 px-1.5 py-0.5 rounded ml-1">live prices</span>
          </span>
          {hasKey && <button onClick={() => { saveGroqKey(""); setHasKey(false); }} className="text-[10px] text-gray-300 hover:text-gray-500">change key</button>}
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {!hasKey ? (
          <div className="px-4 pb-4 pt-1"><GroqKeyPrompt onSaved={() => setHasKey(true)} /></div>
        ) : (
          <>
            <div className="px-4 pt-1 pb-2">
              <button onClick={runAggressiveGrowthScreen} disabled={loading}
                className="w-full text-left text-xs px-2.5 py-2 rounded-lg border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100 hover:border-purple-300 transition-colors flex items-center gap-1.5 font-medium disabled:opacity-50">
                🚀 Aggressive Growth Stock Screener
              </button>
            </div>
            {msgs.length === 1 && (
              <div className="px-4 pb-2 flex flex-col gap-1">
                {SUGGESTIONS.map((s, i) => (
                  <button key={i} onClick={() => send(s)}
                    className="text-left text-xs px-2.5 py-1.5 rounded border border-gray-200 text-gray-600 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-700 transition-colors">
                    {s}
                  </button>
                ))}
              </div>
            )}
            <div className="max-h-72 overflow-y-auto px-4 py-2 space-y-2">
              {msgs.map((m, i) => (
                <div key={i} className={cn(
                  "text-xs rounded-lg px-3 py-2 leading-relaxed whitespace-pre-wrap",
                  m.role === "assistant" ? "bg-gray-100 text-gray-800" : "bg-blue-600 text-white ml-6"
                )}>
                  {m.text}
                </div>
              ))}
              {loading && (
                <div className="flex items-center gap-2 text-xs text-gray-400 bg-gray-50 rounded-lg px-3 py-2">
                  <Loader2 className="h-3 w-3 animate-spin" /> Fetching live data...
                </div>
              )}
              <div ref={endRef} />
            </div>
            <div className="p-3 border-t flex gap-2">
              <input value={input} onChange={e => setInput(e.target.value)}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); send(); } }}
                placeholder="Ask about any stock, e.g. SHOP.TO..."
                className="flex-1 text-xs border border-gray-300 rounded-md px-2.5 py-2 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500" />
              <Button size="sm" className="h-8 w-8 p-0 flex-shrink-0" onClick={() => send()} disabled={loading || !input.trim()}>
                <Send className="h-3.5 w-3.5" />
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ── Main Dashboard ─────────────────────────────────────────────────
// ── Exchange Rate Widget ──────────────────────────────────────────
function ExchangeRateWidget() {
  const [rate,    setRate]    = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("usd_cad_rate_v1"))
      if (saved?.rate && saved.rate > 1.0 && saved.rate < 2.0) return saved.rate
    } catch {}
    return 1.40  // fallback until live rate fetched
  })
  const [live,    setLive]    = useState(null)
  const [loading, setLoading] = useState(false)
  const [lastUpd, setLastUpd] = useState(null)
  const STORAGE_KEY = "usd_cad_rate_v1"

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY))
      if (saved?.rate) { setRate(saved.rate); setLive(saved.rate); setLastUpd(saved.ts) }
    } catch {}
  }, [])

  async function fetchLive() {
    setLoading(true)
    try {
      const proxies = ["https://portfolio-tracker-proxy.boucher-roch.workers.dev/?url=", "https://api.allorigins.win/raw?url=", "https://api.codetabs.com/v1/proxy/?quest=", "https://corsproxy.io/?url="]
      for (const proxy of proxies) {
        try {
          const res = await fetch(`${proxy}${encodeURIComponent("https://query2.finance.yahoo.com/v8/finance/chart/USDCAD=X?interval=1d&range=1d")}`, { signal: AbortSignal.timeout(6000) })
          const data = await res.json()
          const r = data?.chart?.result?.[0]?.meta?.regularMarketPrice
          if (r && r > 0) {
            setLive(r); setRate(r); setLastUpd(new Date().toLocaleTimeString())
            const val = JSON.stringify({ rate: r, ts: new Date().toLocaleTimeString() })
            localStorage.setItem(STORAGE_KEY, val)
            window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: val }))
            break
          }
        } catch {}
      }
    } catch {}
    setLoading(false)
  }

  const [editMode, setEditMode] = useState(false)
  const [draft,    setDraft]    = useState("")

  function saveManual() {
    const n = parseFloat(draft)
    if (!isNaN(n) && n > 0) {
      setRate(n); setLive(null)
      const val = JSON.stringify({ rate: n, ts: "manual" })
      localStorage.setItem(STORAGE_KEY, val)
      window.dispatchEvent(new StorageEvent("storage", { key: STORAGE_KEY, newValue: val }))
    }
    setEditMode(false)
  }

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs text-gray-400 mb-1">Current Rate</div>
          <div className="flex items-baseline gap-2">
            <span className="text-3xl font-bold text-gray-900">{rate.toFixed(4)}</span>
            <span className="text-sm text-gray-500">CAD per USD</span>
          </div>
          {lastUpd && <div className="text-[10px] text-gray-400 mt-0.5">{live ? `Live · Updated ${lastUpd}` : `Manual · ${lastUpd}`}</div>}
        </div>
        <div className="text-right">
          <div className="text-xs text-gray-400 mb-1">1 USD =</div>
          <div className="text-xl font-bold text-blue-600">${rate.toFixed(4)} CAD</div>
          <div className="text-xs text-gray-400 mt-0.5">1 CAD = ${(1/rate).toFixed(4)} USD</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-center text-xs">
        {[100,1000,10000].map(n => (
          <div key={n} className="bg-gray-50 rounded-lg p-2">
            <div className="text-gray-400">USD {n.toLocaleString()}</div>
            <div className="font-semibold text-gray-800">${(n*rate).toLocaleString("en-CA",{maximumFractionDigits:0})} CAD</div>
          </div>
        ))}
      </div>

      <div className="flex gap-2">
        <button onClick={fetchLive} disabled={loading}
          className="flex-1 flex items-center justify-center gap-1.5 text-xs border border-blue-200 text-blue-600 rounded-lg py-2 hover:bg-blue-50 transition-colors">
          <RefreshCw className={`h-3.5 w-3.5 ${loading?"animate-spin":""}`}/>
          {loading ? "Fetching…" : "Get Live Rate"}
        </button>
        {editMode ? (
          <div className="flex-1 flex items-center gap-1">
            <input autoFocus type="number" step="0.0001" value={draft} onChange={e=>setDraft(e.target.value)}
              onKeyDown={e=>{if(e.key==="Enter")saveManual();if(e.key==="Escape")setEditMode(false)}}
              className="flex-1 border border-gray-300 rounded-lg px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-blue-400"/>
            <button onClick={saveManual} className="text-green-500 p-1"><Check className="h-3.5 w-3.5"/></button>
            <button onClick={()=>setEditMode(false)} className="text-gray-400 p-1"><X className="h-3.5 w-3.5"/></button>
          </div>
        ) : (
          <button onClick={()=>{setDraft(String(rate));setEditMode(true)}}
            className="flex-1 flex items-center justify-center gap-1.5 text-xs border border-gray-200 text-gray-600 rounded-lg py-2 hover:bg-gray-50 transition-colors">
            <Pencil className="h-3.5 w-3.5"/> Set Manually
          </button>
        )}
      </div>
      <p className="text-[10px] text-gray-400">This rate is used for all USD↔CAD conversions in the app. Click "Get Live Rate" to fetch from Yahoo Finance.</p>
    </div>
  )
}

function DashboardInner() {
  const { toast } = useToast();
  const [stocks, setStocks] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [dividends, setDividends] = useState([]);
  // Prices start hydrated from the last successful fetch (localStorage),
  // not blank — this is what actually fixes the "feels broken" perception:
  // the page shows real (if a few minutes old) numbers instantly on load,
  // then the background refresh quietly replaces them with fresh ones,
  // instead of showing nothing while waiting on a slow/rate-limited proxy.
  const PRICES_CACHE_KEY = "cached_prices_v1";
  const [prices, setPricesRaw] = useState(() => {
    try { return JSON.parse(localStorage.getItem(PRICES_CACHE_KEY) || "{}"); } catch { return {}; }
  });
  const setPrices = useCallback((updater) => {
    setPricesRaw(prev => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      try { localStorage.setItem(PRICES_CACHE_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);
  const [refreshing, setRefreshing] = useState(false);
  const [rate, setRate] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("usd_cad_rate_v1"))
      if (saved?.rate && saved.rate > 1.0 && saved.rate < 2.0) return saved.rate
    } catch {}
    return 1.40
  });
  const [showAddStock, setShowAddStock] = useState(false);
  const [showAddTx, setShowAddTx] = useState(false);
  const [showAddDiv, setShowAddDiv] = useState(false);
  const [editingStock, setEditingStock] = useState(null);
  const [expandedStock, setExpandedStock] = useState(null);
  // While a stock's detail panel is open, background batch fetchers (price
  // refresh, sector/forecast, YTD, dividend refresh) pause between batches
  // instead of continuing to compete for the same rate-limited proxy — so
  // clicking a stock actually gets priority, not just "no artificial delay
  // in the code" while still standing in line behind background traffic.
  const backgroundFetchPaused = useRef(false);
  useEffect(() => { backgroundFetchPaused.current = !!expandedStock; }, [expandedStock]);
  async function waitWhilePaused() {
    while (backgroundFetchPaused.current) await new Promise(res => setTimeout(res, 200));
  }
  const [holdingSearch, setHoldingSearch] = useState("");
  const [expandedAccount, setExpandedAccount] = useState({});
  const [accountCurrency, setAccountCurrency] = useState({});
  const [activeTab, setActiveTab] = useState("holdings");
  const [tabOrder,  setTabOrder]  = useState(() => {
    const defaults = [
      { id:"holdings",    label:"Holdings" },
      { id:"positions",   label:"Positions" },
      { id:"watchlist",   label:"Watchlist" },
      { id:"closed",      label:"Closed" },
      { id:"dividends",   label:"Dividends" },
      { id:"divcalendar", label:"Div Calendar" },
      { id:"transactions",label:"Transactions" },
      { id:"yoy",         label:"Year over Year" },
      { id:"histdiv",     label:"Dividend History" },
      { id:"analytics",   label:"Analytics" },
      { id:"projection",  label:"Projection at 60" },
      { id:"settings",    label:"Settings" },
    ]
    try {
      const saved = JSON.parse(localStorage.getItem("tab_order") || "null")
      if (!saved || saved.length === 0) return defaults
      const savedIds = saved.map(t => t.id)
      const newTabs  = defaults.filter(t => !savedIds.includes(t.id))
      return [...saved, ...newTabs]
    } catch { return defaults }
  });

  function handleReorderTabs(newOrder) { setTabOrder(newOrder); localStorage.setItem("tab_order", JSON.stringify(newOrder)); }
  const [cashPositions, setCashPositions] = useState([]);
  const [, bumpProj] = useState(0);  // re-render when Projection contributions change
  const [cashContributions, setCashContributions] = useState([]);
  const [globalCurrency, setGlobalCurrency] = useState("CAD");
  const [showCashModal, setShowCashModal] = useState(false);
  const [cashModalAccount, setCashModalAccount] = useState("");
  const [cashModalCurrency, setCashModalCurrency] = useState("CAD");

  // Guards against overlapping loadAll() calls resolving out of order —
  // e.g. adding two stocks in quick succession fires two loadAll() calls,
  // and if the first (older) one happens to finish its Firestore round-trip
  // after the second (newer) one, it would silently overwrite the more
  // up-to-date state with a stale snapshot missing the latest addition.
  const loadAllGeneration = useRef(0);
  const enrolAttempted = useRef(null);
  // Confirmed distributions published by ETF issuers (see scripts/fetch-declared-dividends.mjs)
  const [declaredVersion, setDeclaredVersion] = useState(0);
  useEffect(() => { loadDeclaredDividends().then(() => setDeclaredVersion(v => v + 1)); }, []);
  const loadAll = useCallback(async () => {
    const myGeneration = ++loadAllGeneration.current;
    // automatic deposits that came due (including any missed while the app was closed)
    await applyAutoDeposits().catch(() => {});
    const [s, t, d, cp, cc] = await Promise.all([Stock.list(), Transaction.list(), Dividend.list(), CashPosition.list(), CashContribution.list()]);
    // Learn each holding's real pay schedule + per-payment amounts from the
    // dividends you have recorded (feeds the calendar and the auto suggestions).
    setDividendHistory(s, d, t);

    // Auto-repair annual_dividend records saved as TOTAL instead of PER-SHARE
    // (a past AddStockForm bug — every other part of the app multiplies
    // annual_dividend × shares itself, so a total-valued record gets counted
    // shares× too high). Detected by comparing the stored value against an
    // independently-derived per-share reference: prefer the app's own known
    // per-share dividend table (covers most held tickers, no dependency on
    // dividend_yield ever having been set), falling back to yield × price
    // when a stock isn't in that table. Only flags stocks where the stored
    // value is close to (reference × shares) and not close to the reference
    // itself. Self-guarding: once fixed, a stock's ratio no longer looks
    // bugged, so this is safe to run every load.
    const divFixes = [];
    for (const st of s) {
      const shares = parseFloat(st.shares) || 0;
      const storedAnnual = parseFloat(st.annual_dividend) || 0;
      if (shares <= 1 || storedAnnual <= 0) continue;
      if (getHistoryProfile(st.symbol)) continue; // rates for stocks with recorded payments are handled by syncRatesFromHistory below

      let referencePerShare = getKnownRatePerShare(st.symbol);
      if (!referencePerShare) {
        const yieldPct = parseFloat(st.dividend_yield) || 0;
        const price = parseFloat(st.current_price) || parseFloat(st.avg_cost) || 0;
        if (yieldPct > 0 && price > 0) referencePerShare = (yieldPct / 100) * price;
      }
      if (!referencePerShare || referencePerShare <= 0) continue;

      const ratio = storedAnnual / referencePerShare;
      const closeToSharesMultiple = Math.abs(ratio - shares) / shares < 0.3;
      const closeToPerShare = Math.abs(ratio - 1) < 0.5;
      if (closeToSharesMultiple && !closeToPerShare) {
        divFixes.push({ id: st.id, annual_dividend: parseFloat((storedAnnual / shares).toFixed(4)) });
      }
    }
    if (divFixes.length > 0) {
      await Promise.all(divFixes.map(f => Stock.update(f.id, { annual_dividend: f.annual_dividend }).catch(() => {})));
      for (const f of divFixes) {
        const idx = s.findIndex(x => x.id === f.id);
        if (idx !== -1) s[idx] = { ...s[idx], annual_dividend: f.annual_dividend };
      }
    }

    // Backfill annual_dividend for stocks that have NONE at all — e.g. a
    // newly added stock whose live yield lookup failed at add-time (proxy
    // issues), leaving it silently stuck at 0 forever, contributing nothing
    // to Est. Annual Dividends until the once-a-month live refresh happens
    // to reach it. The reference table doesn't depend on the network at
    // all, so backfilling from it here means a new dividend-paying stock
    // counts immediately instead of waiting up to 30 days.
    const divBackfills = [];
    for (const st of s) {
      const shares = parseFloat(st.shares) || 0;
      const storedAnnual = parseFloat(st.annual_dividend) || 0;
      if (shares <= 0 || storedAnnual > 0) continue;
      const referencePerShare = getKnownRatePerShare(st.symbol);
      if (referencePerShare > 0) {
        divBackfills.push({ id: st.id, annual_dividend: parseFloat(referencePerShare.toFixed(4)) });
      }
    }
    if (divBackfills.length > 0) {
      await Promise.all(divBackfills.map(f => Stock.update(f.id, { annual_dividend: f.annual_dividend }).catch(() => {})));
      for (const f of divBackfills) {
        const idx = s.findIndex(x => x.id === f.id);
        if (idx !== -1) s[idx] = { ...s[idx], annual_dividend: f.annual_dividend };
      }
    }

    // Immediately backfill the PAY SCHEDULE (day/months/day-of-week) for
    // any stock that has neither a hardcoded reference entry nor a live-
    // cached one yet — e.g. a stock you just added, or an ETF not in the
    // reference table. Without this, a new stock's schedule would only
    // ever get filled in by the once-a-month global refresh, meaning it
    // could silently be missing from the calendar and auto-dividend
    // suggestions for weeks. Fire-and-forget (doesn't block the page) and
    // self-limiting — once a stock has real schedule data, this stops
    // touching it, so it's safe to run on every load.
    const needsSchedule = s.filter(needsLiveSchedule);
    if (needsSchedule.length > 0) {
      refreshDividendScheduleCache(needsSchedule).catch(() => {});
    }

    // Keep stored annual rates in line with what you actually receive (from your
    // own recorded payments). Idempotent: once updated, the rate is within 15% of
    // history and is left alone on later loads.
    const rateSync = syncRatesFromHistory(s);
    if (rateSync.length > 0) {
      await Promise.all(rateSync.map(u => Stock.update(u.id, { annual_dividend: u.annual_dividend, dividend_yield: u.dividend_yield }).catch(() => {})));
      for (const u of rateSync) {
        const idx = s.findIndex(x => x.id === u.id);
        if (idx !== -1) s[idx] = { ...s[idx], annual_dividend: u.annual_dividend, dividend_yield: u.dividend_yield };
        console.info(`[dividends] ${u.symbol}: annual rate ${u.from} -> ${u.annual_dividend} per share (from your recorded payments)`);
      }
    }

    // Auto-enrol dividend payers: any held stock with no annual_dividend gets
    // one — from your own recorded payments when you have them, otherwise a
    // live lookup (this is what makes a newly added stock/ETF join the
    // auto-dividend list). Background + attempted once per stock per session
    // so a failed save can never loop.
    enrolAttempted.current = enrolAttempted.current || new Set();
    const toEnrol = s.filter(st => !enrolAttempted.current.has(st.id));
    if (toEnrol.length > 0) {
      toEnrol.forEach(st => enrolAttempted.current.add(st.id));
      enrollDividendPayers(toEnrol).then(async updates => {
        if (!updates || updates.length === 0) return;
        await Promise.all(updates.map(u => Stock.update(u.id, { annual_dividend: u.annual_dividend, dividend_yield: u.dividend_yield }).catch(() => {})));
        loadAll();
      }).catch(() => {});
    }

    // Auto-clear implausible annual_dividend values — data providers
    // occasionally return garbage dividend figures for illiquid microcaps
    // and penny stocks (seen in practice: a $0.03 CNSX stock stored with a
    // 960% dividend yield). A dividend implying more than 150% yield is
    // essentially never real — even the highest legitimate covered-call /
    // options-income ETFs in a typical portfolio top out well under 100% —
    // so treat it as corrupted and clear it rather than let it silently
    // inflate the estimate. Skipped if the app's own known-dividend table
    // independently confirms the rate really is that high.
    const yieldSanityFixes = [];
    for (const st of s) {
      const storedAnnual = parseFloat(st.annual_dividend) || 0;
      if (storedAnnual <= 0) continue;
      const price = parseFloat(st.current_price) || 0;
      const storedYieldPct = parseFloat(st.dividend_yield) || 0;
      // Prefer computing implied yield directly from annual_dividend ÷ price
      // when price is available (most accurate); current_price isn't always
      // persisted back onto the stock record after the initial add, so fall
      // back to whatever dividend_yield percentage is already stored.
      const impliedYieldPct = price > 0 ? (storedAnnual / price) * 100 : storedYieldPct;
      if (impliedYieldPct <= 150) continue;
      const knownRate = getKnownRatePerShare(st.symbol);
      if (knownRate && Math.abs(knownRate - storedAnnual) / storedAnnual < 0.5) continue; // independently confirmed legitimate
      yieldSanityFixes.push({ id: st.id });
    }
    if (yieldSanityFixes.length > 0) {
      await Promise.all(yieldSanityFixes.map(f => Stock.update(f.id, { annual_dividend: 0, dividend_yield: 0 }).catch(() => {})));
      for (const f of yieldSanityFixes) {
        const idx = s.findIndex(x => x.id === f.id);
        if (idx !== -1) s[idx] = { ...s[idx], annual_dividend: 0, dividend_yield: 0 };
      }
    }

    // Force-correct currency on all dividend records using stock as source of truth
    const fixed = d.map(div => {
      if (!div.stock_id) return div;  // cash entries keep their stored currency
      const stock = s.find(st => st.id === div.stock_id);
      if (!stock) return div;
      // Stock currency is authoritative — override wrong stored value
      const correctCur = stock.currency || "USD";
      if (div.currency === correctCur) return div;
      return { ...div, currency: correctCur };
    });
    // Persist corrected records back to storage
    const toFix = fixed.filter((div, i) => div.currency !== d[i].currency);
    if (toFix.length > 0) {
      await Promise.all(toFix.map(div => Dividend.update(div.id, div).catch(() => {})));
    }
    // If a newer loadAll() call has started since this one began, discard
    // this (now-stale) result instead of letting it overwrite more current
    // state — this is the actual fix for out-of-order async responses.
    if (myGeneration !== loadAllGeneration.current) return;
    setStocks(s); setTransactions(t); setDividends(fixed); setCashPositions(cp); setCashContributions(cc);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  // Monthly live dividend refresh: once every ~30 days, re-check real
  // rate/yield/pay-date data from Yahoo for every held stock (not just ones
  // missing data) so a dividend increase, cut, or schedule change gets
  // picked up automatically instead of relying on the hardcoded reference
  // table going stale. Runs in the background after the page has already
  // rendered — never blocks the initial load — and only updates a stock's
  // stored annual_dividend/dividend_yield when the live value differs
  // meaningfully (>2%) from what's currently stored, to avoid noisy
  // rounding-driven updates.
  // Real prices take priority on load — these background fetchers now wait
  // for the actual first price refresh to finish (not a guessed delay)
  // before starting anything, so they can never compete with it for the
  // same rate-limited proxy right when the page loads. Set true once the
  // first price refresh completes (see refreshPrices below). Declared here,
  // before any effect that reads it, since referencing a const before its
  // declaration crashes the component.
  const [initialPriceRefreshDone, setInitialPriceRefreshDone] = useState(false);

  useEffect(() => {
    if (stocks.length === 0 || !initialPriceRefreshDone) return;
    if (!isDividendRefreshDue()) return;
    let cancelled = false;
    const t = setTimeout(() => {
      if (cancelled) return;
      (async () => {
        const fresh = await refreshDividendScheduleCache(stocks);
        if (cancelled) return;
        const updates = [];
        for (const st of stocks) {
          const f = fresh[st.symbol];
          if (!f || !(f.annualRatePerShare > 0)) continue;
          if (getHistoryProfile(st.symbol)) continue; // your own recorded payments take priority over web data
          const stored = parseFloat(st.annual_dividend) || 0;
          const pctDiff = stored > 0 ? Math.abs(f.annualRatePerShare - stored) / stored : 1;
          if (stored <= 0 || pctDiff > 0.02) {
            updates.push({
              id: st.id,
              annual_dividend: parseFloat(f.annualRatePerShare.toFixed(4)),
              dividend_yield: f.yieldDecimal ? parseFloat((f.yieldDecimal * 100).toFixed(4)) : st.dividend_yield,
            });
          }
        }
        if (updates.length > 0) {
          await Promise.all(updates.map(u => Stock.update(u.id, { annual_dividend: u.annual_dividend, dividend_yield: u.dividend_yield }).catch(() => {})));
          if (!cancelled) await loadAll();
        }
      })();
    }, 8000);  // small buffer after prices finish, before the heaviest fetcher starts
    return () => { cancelled = true; clearTimeout(t); };
  }, [stocks.length > 0, initialPriceRefreshDone]);

  // Sector + 12-month analyst forecast + YTD % for the main holdings list —
  // same cache keys the watchlist uses, so a symbol looked up from either
  // place only ever gets fetched once. Groq-based (see api/analystEstimate);
  // requires a Groq key to be set, same as the existing per-stock dropdown.
  const EXT_INFO_CACHE_KEY = "watchlist_ext_info_cache_v3";
  const YTD_CACHE_KEY = "holdings_ytd_cache_v1";
  const loadExtInfoCache = () => { try { return JSON.parse(localStorage.getItem(EXT_INFO_CACHE_KEY) || "{}"); } catch { return {}; } };
  const saveExtInfoCache = c => localStorage.setItem(EXT_INFO_CACHE_KEY, JSON.stringify(c));
  const loadYtdCache = () => { try { return JSON.parse(localStorage.getItem(YTD_CACHE_KEY) || "{}"); } catch { return {}; } };
  const saveYtdCache = c => localStorage.setItem(YTD_CACHE_KEY, JSON.stringify(c));
  const [stockExtInfo, setStockExtInfo] = useState(() => loadExtInfoCache());
  const [stockYtdMap, setStockYtdMap]   = useState(() => loadYtdCache());

  useEffect(() => {
    const symbols = [...new Set(stocks.map(s => s.symbol).filter(Boolean))];
    if (symbols.length === 0 || !initialPriceRefreshDone) return;

    const needExt = symbols.filter(sym => stockExtInfo[sym] === undefined);
    if (needExt.length > 0) {
      // Small buffer after prices finish — Groq is a separate service from
      // the Yahoo/CORS-proxy pipeline used for prices, so this doesn't
      // compete for the same resource, but still avoid piling everything
      // onto the page at the exact same instant prices finish.
      const t = setTimeout(() => {
        (async () => {
          const cache = loadExtInfoCache();
          for (let i = 0; i < needExt.length; i += 2) {
            await waitWhilePaused();
            const batch = needExt.slice(i, i + 2);
            const results = await Promise.allSettled(batch.map(async sym => {
              const stock = stocks.find(s => s.symbol === sym) || {};
              const q = prices[sym] || {};
              const est = await ensureAnalystEstimate(sym, stock.name || q.shortName || sym, q.price, q.fiftyTwoWeekLow, q.fiftyTwoWeekHigh, null, q.currency || stock.currency);
              if (!est) return [sym, null];
              return [sym, {
                sector: stock.sector || est.sector || null,
                targetLow: est.targetLow ?? null,
                targetHigh: est.targetHigh ?? null,
                numAnalysts: est.analysts ?? null,
              }];
            }));
            // Only cache successes — a failed/rate-limited call (common when
            // batching many Groq requests back to back) must NOT be cached as
            // null, or that stock silently never gets a forecast again. Not
            // caching failures just means it retries next page load, which is
            // cheap and self-healing.
            results.forEach(r => { if (r.status === "fulfilled" && r.value[1]) cache[r.value[0]] = r.value[1]; });
            if (i + 2 < needExt.length) await new Promise(res => setTimeout(res, 1200));
          }
          saveExtInfoCache(cache);
          setStockExtInfo(prev => ({ ...prev, ...cache }));
        })();
      }, 1000);
      return () => clearTimeout(t);
    }
  }, [stocks.map(s => s.symbol).sort().join(","), initialPriceRefreshDone]);

  useEffect(() => {
    const symbols = [...new Set(stocks.map(s => s.symbol).filter(Boolean))];
    if (symbols.length === 0 || !initialPriceRefreshDone) return;

    const needYtd = symbols.filter(sym => stockYtdMap[sym] === undefined);
    if (needYtd.length > 0) {
      // YTD goes through the same Yahoo/CORS-proxy pipeline as live prices —
      // wait a bit after prices actually finish (not a guessed delay) so it
      // doesn't compete for that same rate-limited resource.
      const t = setTimeout(() => {
        (async () => {
          const cache = loadYtdCache();
          for (let i = 0; i < needYtd.length; i += 3) {
            await waitWhilePaused();
            const batch = needYtd.slice(i, i + 3);
            const results = await Promise.allSettled(batch.map(async sym => [sym, await fetchQuoteYTD(sym, stocks.find(s => s.symbol === sym) || {})]));
            results.forEach(r => { if (r.status === "fulfilled") cache[r.value[0]] = r.value[1] ?? null; });
            if (i + 3 < needYtd.length) await new Promise(res => setTimeout(res, 400));
          }
          saveYtdCache(cache);
          setStockYtdMap(prev => ({ ...prev, ...cache }));
        })();
      }, 5000);
      return () => clearTimeout(t);
    }
  }, [stocks.map(s => s.symbol).sort().join(","), initialPriceRefreshDone]);

  const priceRefreshInFlight = useRef(false);
  const refreshPrices = useCallback(async () => {
    if (stocks.length === 0) return;
    // Guard against overlapping runs — if a cycle is still in flight (e.g.
    // the 60s interval fires again before the previous cycle finished),
    // skip rather than stack another full pass on top of it. Multiple
    // overlapping cycles hammering the same free CORS proxy at once was
    // the actual cause of prices going from "loads fine" to "unreliable
    // and slow" — worse than doing nothing extra.
    if (priceRefreshInFlight.current) return;
    priceRefreshInFlight.current = true;
    setRefreshing(true);
    try {
      // Fetch live USD/CAD rate first
      const liveRate = await fetchUSDCADRate();
      if (liveRate) setRate(liveRate);
    } catch {}
    try {
      // Fetch in small staggered batches rather than all at once — firing
      // a request per stock simultaneously (this portfolio can have 70+)
      // reliably gets a chunk of them silently rate-limited by the free
      // CORS proxy. Each batch's results are applied to `prices`
      // immediately as they arrive (not saved up until the very end), so
      // the page fills in progressively instead of showing nothing for the
      // whole cycle. Batch size/delay tuned to finish well within the 60s
      // refresh interval so cycles can't stack on top of each other.
      const symbols = stocks.map(s => s.symbol);
      const found = {};
      const batchSize = 12, delayMs = 150;
      async function runBatches(symbolList) {
        for (let i = 0; i < symbolList.length; i += batchSize) {
          await waitWhilePaused();
          const batch = symbolList.slice(i, i + batchSize);
          const results = await Promise.allSettled(batch.map(async sym => {
            const stock = stocks.find(s => s.symbol === sym);
            const q = await fetchQuote(sym, stock || {});
            return [sym, q];
          }));
          const batchMap = {};
          results.forEach(r => { if (r.status === "fulfilled" && r.value[1]) { batchMap[r.value[0]] = r.value[1]; found[r.value[0]] = r.value[1]; } });
          if (Object.keys(batchMap).length > 0) setPrices(prev => ({ ...prev, ...batchMap }));
          if (i + batchSize < symbolList.length) await new Promise(res => setTimeout(res, delayMs));
        }
      }
      await runBatches(symbols);
      // One retry pass for anything that came back empty — recovers most
      // transient rate-limit misses without noticeably slowing things down.
      const missing = symbols.filter(sym => !found[sym]);
      if (missing.length > 0) {
        await new Promise(res => setTimeout(res, 500));
        await runBatches(missing);
      }
    } catch { }
    finally { setRefreshing(false); priceRefreshInFlight.current = false; setInitialPriceRefreshDone(true); }
  }, [stocks]);

  // Always kick off one fresh refresh as soon as stocks are loaded — even
  // though `prices` is now pre-populated from the local cache for an
  // instant first paint, that cached data can be stale and must not be
  // mistaken for "already refreshed". Guarded to fire once per mount, not
  // on every `stocks` reference change.
  const didInitialPriceRefresh = useRef(false);
  useEffect(() => {
    if (stocks.length > 0 && !didInitialPriceRefresh.current) {
      didInitialPriceRefresh.current = true;
      refreshPrices();
    }
  }, [stocks]);
  // Sync rate from ExchangeRateWidget (Settings) via localStorage
  useEffect(() => {
    function onStorage(e) {
      if (e.key === "usd_cad_rate_v1") {
        try {
          const saved = JSON.parse(e.newValue)
          if (saved?.rate && saved.rate > 1.0 && saved.rate < 2.0) setRate(saved.rate)
        } catch {}
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  // Always auto-refresh every 60 seconds
  useEffect(() => {
    if (stocks.length === 0) return;
    const id = setInterval(refreshPrices, 60000);
    return () => clearInterval(id);
  }, [refreshPrices]);

  // Exchange rate approximation (live rates would need an API key)
  const CAD_USD = 0.73;  // 1 CAD = 0.73 USD
  const USD_CAD = rate;  // live rate fetched from Yahoo Finance

  function toGlobalCurrency(amount, stockCurrency) {
    if (!amount) return 0;
    if (stockCurrency === globalCurrency) return amount;
    if (globalCurrency === "USD" && stockCurrency === "CAD") return amount * CAD_USD;
    if (globalCurrency === "CAD" && stockCurrency === "USD") return amount * USD_CAD;
    return amount;
  }

  // Value of the stock holdings only (used for gain/loss, which excludes cash)
  const holdingsValue = stocks.reduce((s, st) => {
    const p = prices[st.symbol]?.price ?? st.avg_cost;
    return s + toGlobalCurrency(p * st.shares, st.currency || "USD");
  }, 0);
  // Cash across all accounts, converted to the display currency
  const totalCash = cashPositions.reduce((s, cp) =>
    s + toGlobalCurrency(cp.balance || 0, cp.currency || "CAD"), 0);
  // Current value = holdings + cash
  const totalValue = holdingsValue + totalCash;
  const totalCost = stocks.reduce((s, st) =>
    s + toGlobalCurrency(st.avg_cost * st.shares, st.currency || "USD"), 0);

  // Total gain excludes current-year contributions
  const currentYear = new Date().getFullYear();
  // Reconciled base as of a checkpoint date + new buys since, resets to $0
  // every Jan 1. See src/lib/contributions.js (shared with
  // PortfolioPerformanceChart.jsx and YearOverYear.jsx).
  // This year's contribution = the number entered in Projection at 60 (CAD)
  const projYearContribCAD = getProjectionYearContribution();
  const currentYearContribs = projYearContribCAD != null
    ? toGlobalCurrency(projYearContribCAD, "CAD")
    : getYearContributions(cashContributions, toGlobalCurrency, currentYear);
  const totalGain    = holdingsValue - totalCost;  // cash is not a gain
  const totalGainPct = totalCost > 0 ? (totalGain / totalCost) * 100 : 0;
  const thisYear = new Date().getFullYear();
  // All-time dividend totals — all entries including cash
  const totalDividendsCAD = dividends.reduce((s, d) => {
    const cur = d.currency || stocks.find(st => st.id === d.stock_id)?.currency || "CAD";
    return s + convertDiv(d, d.amount||0, cur, "CAD", USD_CAD);
  }, 0);
  const totalDividendsUSD = dividends.reduce((s, d) => {
    const cur = d.currency || stocks.find(st => st.id === d.stock_id)?.currency || "CAD";
    return s + convertDiv(d, d.amount||0, cur, "USD", USD_CAD);
  }, 0);
  // Historical dividends from past years (manual entries in Dividend History tab + archives)
  const historicalDivTotal = useMemo(() => {
    try {
      const rate = USD_CAD  // live rate
      let total = 0
      // From Dividend History tab — key is "SYMBOL|ACCOUNT", value is {year: amount}
      // Use stockCurrencyMap to determine if each entry is USD or CAD
      const hist = JSON.parse(localStorage.getItem("historical_dividends_per_stock_v2") || "{}")
      Object.entries(hist).forEach(([key, yearMap]) => {
        // key = "SYMBOL|ACCOUNT" e.g. "TD|RRSP" or "SCHD|RRSP"
        const [sym, acct] = key.split("|")
        const stock = stocks.find(s => s.symbol === sym && s.account_type === acct)
        const cur = stock?.currency || "CAD"
        Object.values(yearMap).forEach(amt => {
          const n = parseFloat(amt) || 0
          total += cur === "USD" ? n * rate : n
        })
      })
      // From year-end archives (already split CAD/USD)
      const archive = JSON.parse(localStorage.getItem("dividend_archive") || "{}")
      // The archive is a SUMMARY of a year's entries, which stay in the dividends list
      // ("nothing is deleted"). Counting both would double the year, so an archived
      // year is only added when its individual entries are no longer in the list.
      Object.entries(archive).forEach(([archYear, yr]) => {
        if (dividends.some(d => d.date?.startsWith(String(archYear)))) return
        total += (yr.CAD || 0) + (yr.USD || 0) * rate
      })
      return total
    } catch { return 0 }
  }, [stocks, USD_CAD, dividends]);
  // Current year only — stock entries only
  // Current year — ALL dividends including cash (for main card total)
  const thisYearDivsCAD = dividends.filter(d => d.date?.slice(0,4) === String(thisYear)).reduce((s, d) => {
    const cur = d.currency || stocks.find(st => st.id === d.stock_id)?.currency || "CAD";
    return s + convertDiv(d, d.amount||0, cur, "CAD", USD_CAD);
  }, 0);
  const thisYearDivsUSD = dividends.filter(d => d.date?.slice(0,4) === String(thisYear)).reduce((s, d) => {
    const cur = d.currency || stocks.find(st => st.id === d.stock_id)?.currency || "CAD";
    return s + convertDiv(d, d.amount||0, cur, "USD", USD_CAD);
  }, 0);
  const totalDividendsReceived = globalCurrency === "CAD" ? thisYearDivsCAD : thisYearDivsUSD;

  // Per-account breakdown: separate CAD stocks, USD stocks, and cash (sold) entries
  const thisYearByAccount = useMemo(() => {
    const map = {}  // { RRSP: { CAD: 0, USD: 0, cashCAD: 0, cashUSD: 0 }, ... }
    dividends
      .filter(d => d.date?.slice(0,4) === String(thisYear))
      .forEach(d => {
        const stock  = stocks.find(s => s.id === d.stock_id)
        const isCash = !d.stock_id
        const acct   = d.account_type || stock?.account_type || "Other"
        // Use stored currency first, then stock currency — never default to USD for CAD stocks
        const cur    = d.currency || stock?.currency || (stock?.market === "TSE" || stock?.market === "CA" ? "CAD" : "USD")
        const amt    = d.amount || 0
        if (!map[acct]) map[acct] = { CAD: 0, USD: 0, cashCAD: 0, cashUSD: 0 }
        if (isCash) {
          if (cur === "CAD") map[acct].cashCAD += amt
          else               map[acct].cashUSD += amt
        } else {
          if (cur === "CAD") map[acct].CAD += amt
          else               map[acct].USD += amt
        }
      })
    return map
  }, [dividends, stocks, thisYear])

  // CAD vs USD split for current year (native amounts, not converted)
  const thisYearNativeCAD = dividends
    .filter(d => d.date?.slice(0,4) === String(thisYear))
    .reduce((s, d) => {
      const cur = d.currency || stocks.find(st => st.id === d.stock_id)?.currency || "USD"
      return cur === "CAD" ? s + (d.amount||0) : s
    }, 0)
  const thisYearNativeUSD = dividends
    .filter(d => d.date?.slice(0,4) === String(thisYear))
    .reduce((s, d) => {
      const cur = d.currency || stocks.find(st => st.id === d.stock_id)?.currency || "USD"
      return cur === "USD" ? s + (d.amount||0) : s
    }, 0)

  // All-time cash dividend totals per account (stock_id = null = sold stock entries)
  const cashDivTotals = useMemo(() => {
    const byAcct = {}  // { RRSP: { CAD: 0, USD: 0 }, TFSA: { CAD: 0, USD: 0 } }
    dividends.forEach(d => {
      if (d.stock_id) return  // skip active stock entries
      const acct = d.account_type || "Other"
      const cur  = d.currency || "USD"
      const amt  = d.amount || 0
      if (!byAcct[acct]) byAcct[acct] = { CAD: 0, USD: 0 }
      byAcct[acct][cur] = (byAcct[acct][cur] || 0) + amt
    })
    return byAcct
  }, [dividends, thisYear])

  // RRSP/TFSA contribution data from Settings
  const contributionData = useMemo(() => {
    try {
      const data = JSON.parse(localStorage.getItem("contribution_tracking") || "{}")
      const yr = new Date().getFullYear()
      return { year: yr, RRSP: data[yr]?.RRSP || {}, TFSA: data[yr]?.TFSA || {}, room: data.room || {} }
    } catch { return { year: new Date().getFullYear(), RRSP: {}, TFSA: {}, room: {} } }
  }, [])

  // Same source as the dividend calendar: each holding's payout profile (learned from your
  // recorded payments, otherwise the live/table schedule) gives the annual amount per share,
  // so this card and the calendar's monthly amounts agree. A holding with no profile falls
  // back to its stored annual_dividend.
  const estAnnualDividends = stocks.reduce((s, st) => {
    const prof = getPayoutProfile(st);
    const perShare = prof && prof.annualPerShare > 0 ? prof.annualPerShare : (parseFloat(st.annual_dividend) || 0);
    return s + toGlobalCurrency(perShare * (st.shares || 0), st.currency || "USD");
  }, 0);

  // ── Pending dividend suggestions ──────────────────────────────────
  // Finds stocks with a payment due in the past 35 days not yet recorded
  const pendingDividendSuggestions = useMemo(() => {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 35);
    const to   = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1);
    const suggestions = [];
    stocks.forEach(st => {
      if (!st.shares || st.shares <= 0) return;
      // Profile = learned from your recorded payments when available,
      // else the live/table schedule. lastDate is cleared so a second account
      // holding the same symbol still gets its own suggestion.
      const recorded = dividends.filter(d => d.stock_id === st.id && d.date).map(d => d.date.slice(0, 10));

      // 1) A confirmed (declared) distribution from the issuer wins: exact
      //    pay date and amount. Used whenever one falls inside the window.
      const decl = declaredFor(st, toISO(from)).filter(e => e.payDate <= toISO(to));
      if (decl.length > 0) {
        const d0 = decl[decl.length - 1];
        const f = declaredFreq(d0);
        if (!isRecordedNear(recorded, d0.payDate, f)) {
          // scale to what you actually receive (e.g. ~15% under the declared amount for some US funds)
          const nf = netFactor(dividends.filter(d => d.stock_id === st.id), declaredFor(st), st.shares, st);
          const amt = parseFloat((d0.amount * st.shares * nf).toFixed(2));
          if (amt > 0) suggestions.push({
            symbol: st.symbol, name: st.name || st.symbol, amount: amt, date: d0.payDate,
            type: "projected", declared: true, stock_id: st.id,
            daysAgo: Math.round((today - parseISO(d0.payDate)) / 86400000),
          });
        }
        return;
      }

      // 2) Otherwise the learned / table schedule.
      const base = getPayoutProfile(st);
      if (!base || !(base.perPayPerShare > 0)) return;
      const profile = { ...base, lastDate: null };
      const projected = projectProfile(profile, from, to);
      if (projected.length === 0) return;
      const latest = projected[projected.length - 1];   // most recent expected payment
      if (isRecordedNear(recorded, latest.date, profile.freq)) return;
      const amount = parseFloat((latest.perShare * st.shares).toFixed(2));
      if (!(amount > 0)) return;
      suggestions.push({
        symbol:   st.symbol,
        name:     st.name || st.symbol,
        amount,
        date:     latest.date,
        type:     "projected",
        stock_id: st.id,
        daysAgo:  Math.round((today - parseISO(latest.date)) / 86400000),
      });
    });
    return suggestions.sort((a, b) => a.daysAgo - b.daysAgo).slice(0, 15);
  }, [stocks, dividends, declaredVersion]);
  const divStocks = stocks.filter(s => s.dividend_yield);
  const avgYield = divStocks.length > 0 ? divStocks.reduce((s, st) => s + (parseFloat(st.dividend_yield) || 0), 0) / divStocks.length : 0;

  const handleAddStock = async (data) => {
    if (editingStock) { await Stock.update(editingStock.id, data); toast({ title: "Stock updated" }); }
    else {
      const created = await Stock.create(data);
      // Record the opening purchase as a Buy transaction so it shows in
      // Transactions and can be matched when the stock is sold (Closed tab).
      // No cash adjustment here: Add Stock never deducted cash.
      if (created && data.shares > 0 && data.avg_cost > 0) {
        await Transaction.create({
          stock_id:     created.id,
          symbol:       data.symbol,
          stock_name:   data.name,
          account_type: data.account_type || "",
          type:         "buy",
          shares:       parseFloat(data.shares),
          price:        parseFloat(data.avg_cost),
          date:         data.purchase_date || new Date().toISOString().slice(0, 10),
        });
      }
      toast({ title: "Stock added" });
    }
    setEditingStock(null); await loadAll();
  };
  const handleDeleteStock = async (id) => {
    if (!confirm("Delete this stock?")) return;
    await Stock.delete(id); toast({ title: "Stock removed" });
    if (expandedStock?.id === id) setExpandedStock(null);
    await loadAll();
  };
  const handleEditStock = (stock) => { setEditingStock(stock); setShowAddStock(true); };
  const handleAddTransaction = async (data) => {
    const stock = stocks.find(s => s.id === data.stock_id);
    // Warn before a sell would exceed what's actually held in that specific
    // position — this is exactly how a transaction meant for one account
    // (e.g. RRSP) can silently wipe out a same-symbol position in a
    // different account (e.g. TFSA) if the wrong one got selected.
    if (stock && data.type === "sell" && data.shares > (stock.shares || 0) + 0.0001) {
      const proceed = confirm(
        `You're selling ${data.shares} shares of ${stock.symbol} (${stock.account_type || "no account set"}), but that position only holds ${stock.shares} shares.\n\nIf you meant a different account holding the same stock, cancel and re-check which one is selected.\n\nContinue anyway?`
      );
      if (!proceed) return;
    }
    // Remember the average cost at the moment of sale so Closed Positions can
    // compute P&L even when no matching buy transaction exists in history.
    if (stock && data.type === "sell" && data.cost_basis == null) {
      data = { ...data, cost_basis: stock.avg_cost || 0 };
    }
    await Transaction.create(data);
    if (stock) {
      const txValue = parseFloat((data.shares * data.price).toFixed(2));
      const acct    = data.account_type || stock.account_type || "Unassigned";
      const cur     = stock.currency || "USD";
      if (data.type === "buy") {
        // Deduct cash for purchase — creates cash position if needed
        await adjustCash(acct, cur, -txValue);
        const newShares  = (stock.shares || 0) + data.shares;
        const newAvgCost = ((stock.shares * stock.avg_cost) + txValue) / newShares;
        await Stock.update(stock.id, { shares: parseFloat(newShares.toFixed(4)), avg_cost: parseFloat(newAvgCost.toFixed(4)) });
        toast({ title: `${stock.symbol} bought — ${cur} $${txValue.toFixed(2)} deducted from ${acct} cash` });
      } else if (data.type === "sell") {
        // Add cash from sale — creates cash position if needed
        await adjustCash(acct, cur, txValue);
        const newShares = (stock.shares || 0) - data.shares;
        if (newShares <= 0.0001) {
          await Stock.delete(stock.id);
          toast({ title: `${stock.symbol} sold — position closed, ${cur} $${txValue.toFixed(2)} added to ${acct} cash` });
        } else {
          await Stock.update(stock.id, { shares: parseFloat(newShares.toFixed(4)) });
          toast({ title: `${stock.symbol} sold — ${cur} $${txValue.toFixed(2)} added to ${acct} cash` });
        }
      }
    } else {
      toast({ title: "Transaction added" });
    }
    await loadAll();
  };
  const handleDeleteTransaction = async (id) => { await Transaction.delete(id); await loadAll(); };
  const handleEditTransaction = async (id, data) => { await Transaction.update(id, data); await loadAll(); };
  const handleDeleteCash = async (account, currency) => {
    if (!confirm(`Delete ${currency} cash balance for ${account}?`)) return;
    await deleteCash(account, currency);
    await loadAll();
  };
  const handleAddDividend = async (data) => {
    const stock = data.stock_id ? stocks.find(s => s.id === data.stock_id) : null;
    const cur   = data.currency || stock?.currency || "CAD";
    const acct  = data.account_type || stock?.account_type || "Unassigned";
    const amt   = parseFloat(data.amount) || 0;
    // Lock today's USD/CAD rate on this dividend permanently.
    const fx = parseFloat(data.fx_rate) > 0 ? parseFloat(data.fx_rate) : getRate();
    await Dividend.create({ ...data, currency: cur, account_type: acct, fx_rate: fx });
    if (amt > 0) {
      // Add dividend amount to the account's cash balance in native currency
      await adjustCash(acct, cur, amt);
      const label = data.symbol || stock?.symbol || "Cash";
      toast({ title: `${label} dividend — ${cur} $${amt.toFixed(2)} added to ${acct} cash` });
    }
    await loadAll();
  };
  const handleDeleteDividend = async (id) => { await Dividend.delete(id); await loadAll(); };
  const handleEditDividend = async (id, data) => { await Dividend.update(id, data); await loadAll(); };

  const grouped = groupByAccount(stocks);
  const filteredGrouped = holdingSearch.trim()
    ? Object.fromEntries(Object.entries(grouped).map(([acct, acctStocks]) => [
        acct,
        acctStocks.filter(s =>
          s.symbol?.toLowerCase().includes(holdingSearch.toLowerCase()) ||
          s.name?.toLowerCase().includes(holdingSearch.toLowerCase()) ||
          s.sector?.toLowerCase().includes(holdingSearch.toLowerCase())
        )
      ]).filter(([, acctStocks]) => acctStocks.length > 0))
    : grouped;

  // Build cash lookup: { accountName: { USD: 0, CAD: 0 } }
  const cashByAccount = {};
  cashPositions.forEach(cp => {
    if (!cashByAccount[cp.account_type]) cashByAccount[cp.account_type] = {};
    cashByAccount[cp.account_type][cp.currency] = cp.balance || 0;
  });

  // All unique accounts (from stocks + cash positions)
  const allAccountNames = [...new Set([
    ...Object.keys(grouped),
    ...cashPositions.map(cp => cp.account_type),
  ])];
  const toggleAccount = a => setExpandedAccount(p => ({ ...p, [a]: p[a] === false ? undefined : false }));
  const toggleStock = stock => setExpandedStock(p => p?.id === stock.id ? null : stock);

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b sticky top-0 z-40 shadow-sm">
        <div className="max-w-screen-xl mx-auto px-4 py-3 flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-xl font-bold text-gray-900">Stock Portfolio</h1>
            <p className="text-xs text-gray-400">Track your Canadian &amp; US investments</p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {refreshing && <span className="text-xs text-gray-400 flex items-center gap-1"><RefreshCw className="h-3 w-3 animate-spin" /> Updating prices…</span>}
            {!refreshing && rate && <span className="text-xs text-gray-400">US$1 = C${rate.toFixed(4)}</span>}
            <Button variant="outline" size="sm" onClick={() => setShowAddTx(true)} className="gap-1.5 bg-white">
              <Receipt className="h-3.5 w-3.5" /> Add Transaction
            </Button>
            <Button variant="outline" size="sm" onClick={() => setShowAddDiv(true)} className="gap-1.5 bg-white">
              <Coins className="h-3.5 w-3.5" /> Add Dividend
            </Button>
            <Button size="sm" onClick={() => { setEditingStock(null); setShowAddStock(true); }} className="gap-1.5">
              <Plus className="h-3.5 w-3.5" /> Add Stock
            </Button>
            {/* Master currency switch */}
            <div className="flex rounded-md border border-gray-200 overflow-hidden text-xs">
              {["CAD","USD"].map(cur => (
                <button key={cur} onClick={() => setGlobalCurrency(cur)}
                  className={cn("px-2.5 py-1.5 font-semibold transition-colors",
                    globalCurrency === cur ? "bg-gray-900 text-white" : "bg-white text-gray-400 hover:bg-gray-50")}>
                  {cur === "CAD" ? "🍁 CAD" : "🇺🇸 USD"}
                </button>
              ))}
            </div>
            <button onClick={() => { if(confirm("Sign out?")) logout() }}
              className="p-2 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors" title="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-screen-xl mx-auto px-4 py-4">
        <Widget id="perf_chart" tabId="main" title="Portfolio Performance" defaultSize="full">
          <PortfolioPerformanceChart stocks={stocks} dividends={dividends} ytdContribOverride={projYearContribCAD} cashValue={totalCash} prices={prices} transactions={transactions} cashContributions={cashContributions} globalCurrency={globalCurrency} totalGain={totalGain} totalValue={totalValue} totalCost={totalCost} />
        </Widget>

        {/* Stats cards — each individually resizable/removable */}
        <div className="mb-4">
          <div className="flex flex-wrap gap-3">
            {[
              { id:"card_value",   label: totalCash > 0 ? "Portfolio Value (incl. cash)" : "Portfolio Value",   value: fmt(totalValue, globalCurrency), sub: <span className={cn("text-xs font-semibold", totalGainPct >= 0 ? "text-green-600" : "text-red-500")}>{totalGainPct >= 0 ? "+" : ""}{totalGainPct.toFixed(2)}%</span>, icon: <Wallet className="h-5 w-5" /> },
              { id:"card_gain",    label: "Total Gain/Loss",   value: <span className={totalGain >= 0 ? "text-green-600" : "text-red-500"}>{totalGain >= 0 ? "+" : ""}{fmt(totalGain, globalCurrency)}</span>, sub: null, icon: <TrendingUp className="h-5 w-5" /> },
              { id:"card_div",     label: `Dividends Received ${new Date().getFullYear()}`, value: fmt(totalDividendsReceived, globalCurrency), sub: `All time: ${fmt((globalCurrency==="CAD"?totalDividendsCAD:totalDividendsUSD) + historicalDivTotal, globalCurrency)}`, icon: <Coins className="h-5 w-5" /> },
              { id:"card_est",     label: "Est. Annual Dividends", value: fmt(estAnnualDividends, globalCurrency), sub: avgYield > 0 ? `${avgYield.toFixed(2)}% avg yield` : null, icon: <TrendingUp className="h-5 w-5" /> },
            ].map(s => (
              <Widget key={s.id} id={s.id} tabId="main" title={s.label} defaultSize="third">
                <div className="p-4 flex items-start justify-between">
                  <div>
                    <div className="text-xs text-gray-400">{s.label}</div>
                    <div className="text-xl font-bold text-gray-900 mt-0.5">{s.value}</div>
                    {s.sub && <div className="mt-0.5 text-xs text-gray-500">{s.sub}</div>}
                  </div>
                  <div className="text-gray-300 mt-1">{s.icon}</div>
                </div>
              </Widget>
            ))}
          </div>

          {/* Per-account dividend breakdown — one card per account */}
          {Object.keys(thisYearByAccount).length > 0 && (
            <div className="flex flex-wrap gap-3 mt-3">
              {Object.entries(thisYearByAccount)
                .sort((a,b) => a[0].localeCompare(b[0]))
                .map(([acct, amts]) => {
                  const acctTotal = globalCurrency === "CAD"
                    ? amts.CAD + amts.USD * USD_CAD
                    : amts.CAD / USD_CAD + amts.USD
                  return (
                    <Widget key={acct} id={`acct_${acct}`} tabId="main" title={`${acct} ${thisYear}`} defaultSize="third">
                      <div className="p-4">
                        <div className="flex items-center justify-between mb-2">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-gray-700">{acct}</span>
                            <span className="text-[10px] text-gray-400">{thisYear}</span>
                          </div>
                          <span className="text-xs font-semibold text-green-600">{fmt(acctTotal, globalCurrency)}</span>
                        </div>
                        <div className="space-y-1">
                          {amts.CAD > 0 && (
                            <div className="flex justify-between items-center text-xs">
                              <span className="text-red-500">🍁 CAD stocks</span>
                              <span className="font-medium text-gray-800">C${amts.CAD.toFixed(2)}</span>
                            </div>
                          )}
                          {amts.USD > 0 && (
                            <div className="flex justify-between items-center text-xs">
                              <span className="text-blue-500">🇺🇸 USD stocks</span>
                              <span className="font-medium text-gray-800">US${amts.USD.toFixed(2)}</span>
                            </div>
                          )}
                          {(amts.cashCAD > 0 || amts.cashUSD > 0) && (
                            <div className="border-l-2 border-amber-300 pl-2 mt-1.5">
                              <div className="text-[10px] text-amber-600 font-medium mb-0.5">💰 Cash (sold stocks)</div>
                              {amts.cashCAD > 0 && (
                                <div className="flex justify-between items-center text-xs pl-1">
                                  <span className="text-red-400">🍁 CAD</span>
                                  <span className="font-medium text-gray-700">C${amts.cashCAD.toFixed(2)}</span>
                                </div>
                              )}
                              {amts.cashUSD > 0 && (
                                <div className="flex justify-between items-center text-xs pl-1">
                                  <span className="text-blue-400">🇺🇸 USD</span>
                                  <span className="font-medium text-gray-700">US${amts.cashUSD.toFixed(2)}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </Widget>
                  )
                })}
            </div>
          )}
        </div>

        {/* Main + Sidebar */}
        <div className="flex gap-4">
          <div className="flex-1 min-w-0">
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm overflow-hidden">
              <div className="px-2 pt-2">
                <div className="flex gap-1 overflow-x-auto pb-1 flex-wrap">
                  {tabOrder.map(tab => (
                    <button key={tab.id} onClick={() => setActiveTab(tab.id)}
                      className={cn("px-3 py-1.5 text-sm font-medium rounded-lg whitespace-nowrap transition-colors",
                        activeTab === tab.id
                          ? "bg-gray-900 text-white"
                          : "text-gray-500 hover:text-gray-700 hover:bg-gray-100")}>
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="p-3">

                {/* HOLDINGS */}
                {activeTab === "holdings" && (
                  <WidgetGrid tabId="holdings" defaultWidgets={[
                    { id:"stocks", title:"Your Stocks", defaultSize:"full" },
                    { id:"undervalued", title:"Undervalued Holdings", defaultSize:"full" },
                  ]} renderWidget={w => (
                    <Widget key={w.id} id={w.id} title={w.title} tabId="holdings" defaultSize={w.defaultSize}>
                      {w.id === "undervalued" && <UndervaluedHoldings stocks={stocks} prices={prices} />}
                      {w.id === "stocks" && (
                        <Card className="bg-white border-0 shadow-none">
                          <CardHeader className="pb-2 flex flex-row items-center justify-between">
                            <CardTitle className="text-sm text-gray-700">Your Stocks</CardTitle>
                            <div className="flex items-center gap-2">
                              {/* Search bar */}
                              <div className="relative">
                                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-gray-400 pointer-events-none" />
                                <input
                                  type="text" value={holdingSearch}
                                  onChange={e => setHoldingSearch(e.target.value)}
                                  placeholder="Search..."
                                  className="pl-8 pr-7 py-1 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400 w-36"
                                />
                                {holdingSearch && (
                                  <button onClick={() => setHoldingSearch("")}
                                    className="absolute right-2 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                                    <X className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                              <span className="text-xs text-gray-400">{stocks.length} holdings</span>
                              <button onClick={() => { setCashModalAccount(""); setCashModalCurrency("CAD"); setShowCashModal(true); }}
                                className="flex items-center gap-1 text-xs text-blue-600 border border-blue-200 rounded px-2 py-0.5 hover:bg-blue-50 transition-colors">
                                <DollarSign className="h-3 w-3" /> Manage Cash
                              </button>
                            </div>
                          </CardHeader>
                          <CardContent className="p-0">
                            {stocks.length === 0 && allAccountNames.length === 0 ? (
                              <div className="text-center py-16 text-gray-400 text-sm">No stocks yet. Click <strong className="text-gray-600">Add Stock</strong> to get started.</div>
                            ) : (
                              (holdingSearch ? Object.keys(filteredGrouped) : allAccountNames).map(account => {
                                const acctStocks = filteredGrouped[account] || [];
                                const cash = cashByAccount[account] || {};
                                const cashUSD = cash["USD"] || 0;
                                const cashCAD = cash["CAD"] || 0;
                                const isOpen = expandedAccount[account] !== false;
                                const acctCurrency = accountCurrency[account] || "CAD";
                                // One currency for the value AND the gain/loss. An account that holds both CAD and USD
                                // stocks can't be shown "natively", so it falls back to CAD.
                                const mixedCur = new Set(acctStocks.map(st => st.currency || "USD")).size > 1;
                                const displayCur = acctCurrency === "native" ? (mixedCur ? "CAD" : (acctStocks[0]?.currency || "USD")) : acctCurrency;
                                const toDisp = (amt, cur) => {
                                  const c = cur || "USD";
                                  if (c === displayCur) return amt;
                                  return displayCur === "CAD" ? amt * rate : amt / rate;   // USD→CAD or CAD→USD at the live rate
                                };
                                const displayValue = acctStocks.reduce((sum, st) => { const p = prices[st.symbol]?.price ?? st.avg_cost; return sum + toDisp(p * st.shares, st.currency); }, 0);
                                const ac = acctStocks.reduce((sum, st) => sum + toDisp(st.avg_cost * st.shares, st.currency), 0);
                                const ag = displayValue - ac;
                                const agp = ac > 0 ? (ag / ac) * 100 : 0;
                                // Holdings whose live price is very different from the last saved price — usually a bad quote
                                const priceCheck = acctStocks.filter(st => {
                                  const live = prices[st.symbol]?.price, ref = st.current_price || st.avg_cost;
                                  return live > 0 && ref > 0 && Math.abs(live / ref - 1) > 0.4;
                                });
                                const hasCash = cashUSD > 0 || cashCAD > 0;
                                return (
                                  <div key={account} className="border-b last:border-b-0">
                                    <div className="flex items-center justify-between px-4 py-3 hover:bg-gray-50">
                                      <button onClick={() => toggleAccount(account)} className="flex items-center gap-2 flex-1 text-left">
                                        <Briefcase className="h-4 w-4 text-gray-400" />
                                        <span className="font-semibold text-sm text-gray-700">{account}</span>
                                        <span className="text-xs text-gray-400">{acctStocks.length} holding{acctStocks.length !== 1 ? "s" : ""}</span>
                                        {hasCash && <span className="text-xs text-green-600 bg-green-50 px-1.5 py-0.5 rounded">+ cash</span>}
                                        {priceCheck.length > 0 && (
                                          <span title={priceCheck.map(st => `${st.symbol}: live ${prices[st.symbol].price} vs saved ${st.current_price || st.avg_cost}`).join("\n")}
                                            className="text-xs text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">⚠ check price: {priceCheck.slice(0, 2).map(st => st.symbol).join(", ")}{priceCheck.length > 2 ? "…" : ""}</span>
                                        )}
                                      </button>
                                      <div className="flex items-center gap-2">
                                        <div className="flex rounded border overflow-hidden text-[10px]">
                                          {["native","USD","CAD"].map(c => (
                                            <button key={c} onClick={e => { e.stopPropagation(); setAccountCurrency(p => ({...p,[account]:c})); }}
                                              className={cn("px-1.5 py-0.5 font-medium transition-colors", acctCurrency === c ? "bg-gray-800 text-white" : "bg-white text-gray-400 hover:bg-gray-100")}>
                                              {c === "native" ? "—" : c}
                                            </button>
                                          ))}
                                        </div>
                                        <div className="text-right min-w-[100px]">
                                          <div className="font-semibold text-sm text-gray-900">{new Intl.NumberFormat("en-CA",{style:"currency",currency:displayCur,maximumFractionDigits:0}).format(displayValue)}</div>
                                          {acctStocks.length > 0 && (<div className={cn("text-xs font-medium", ag >= 0 ? "text-green-600" : "text-red-500")}>{ag >= 0 ? "+" : ""}{fmt(ag, displayCur)} ({agp.toFixed(2)}%)</div>)}
                                        </div>
                                        <button onClick={() => toggleAccount(account)}>{isOpen ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}</button>
                                      </div>
                                    </div>
                                    {/* Per-account CAD / USD / Grand total breakdown */}
                                    {(() => {
                                      const cadStocks = acctStocks.filter(s => s.currency === "CAD")
                                      const usdStocks = acctStocks.filter(s => s.currency === "USD")
                                      const cadTotal  = cadStocks.reduce((s,st) => s + (prices[st.symbol]?.price ?? st.avg_cost) * st.shares, 0)
                                      const usdTotal  = usdStocks.reduce((s,st) => s + (prices[st.symbol]?.price ?? st.avg_cost) * st.shares, 0)
                                      const grandCAD  = cadTotal + usdTotal * rate
                                      if (cadStocks.length === 0 && usdStocks.length === 0) return null
                                      return (
                                        <div className="flex items-center gap-4 px-4 py-1.5 bg-gray-50 border-t border-gray-100 text-xs flex-wrap">
                                          {cadStocks.length > 0 && (
                                            <span className="flex items-center gap-1 text-gray-600">
                                              <span className="text-red-400">🍁</span>
                                              <span className="text-gray-400">CAD stocks:</span>
                                              <span className="font-semibold text-gray-700">C${cadTotal.toLocaleString("en-CA",{maximumFractionDigits:0})}</span>
                                            </span>
                                          )}
                                          {usdStocks.length > 0 && (
                                            <span className="flex items-center gap-1 text-gray-600">
                                              <span className="text-blue-400">🇺🇸</span>
                                              <span className="text-gray-400">USD stocks:</span>
                                              <span className="font-semibold text-gray-700">US${usdTotal.toLocaleString("en-CA",{maximumFractionDigits:0})}</span>
                                            </span>
                                          )}
                                          {cadStocks.length > 0 && usdStocks.length > 0 && (
                                            <span className="flex items-center gap-1 text-gray-600 border-l border-gray-200 pl-3">
                                              <span className="text-gray-400">Total:</span>
                                              <span className="font-bold text-gray-800">C${grandCAD.toLocaleString("en-CA",{maximumFractionDigits:0})}</span>
                                            </span>
                                          )}
                                          {(cashCAD > 0 || cashUSD > 0) && (
                                            <span className="flex items-center gap-1 text-gray-600 border-l border-gray-200 pl-3">
                                              <span className="text-amber-500">💰</span>
                                              <span className="text-gray-400">Cash:</span>
                                              {cashCAD > 0 && <span className="font-semibold text-gray-700">C${cashCAD.toLocaleString("en-CA",{maximumFractionDigits:2})}</span>}
                                              {cashUSD > 0 && <span className="font-semibold text-gray-700">US${cashUSD.toLocaleString("en-CA",{maximumFractionDigits:2})}</span>}
                                            </span>
                                          )}
                                        </div>
                                      )
                                    })()}
                                    {isOpen && (
                                      <div>
                                        {acctStocks.map(stock => {
                                          const q = prices[stock.symbol];
                                          const hasLivePrice = !!q?.price;
                                          const p = q?.price ?? stock.avg_cost;
                                          const mv = p * stock.shares;
                                          const costBasis = stock.avg_cost * stock.shares;
                                          const totalGain = mv - costBasis;
                                          const totalGainPct = costBasis > 0 ? (totalGain / costBasis) * 100 : 0;
                                          const dayChange = q ? (q.changePercent || 0) : null;
                                          const stockDivs = dividends.filter(d => d.stock_id === stock.id).reduce((s, d) => s + (d.amount || 0), 0);
                                          const totalWithDiv = totalGain + stockDivs;
                                          const totalWithDivPct = costBasis > 0 ? (totalWithDiv / costBasis) * 100 : 0;
                                          const isExp = expandedStock?.id === stock.id;
                                          // Show warning if prices have been loaded but this stock has none
                                          const pricesLoaded = Object.keys(prices).length > 0 && !refreshing;
                                          const noPriceWarning = pricesLoaded && !hasLivePrice;
                                          const rowExt = stockExtInfo[stock.symbol];
                                          const rowYtd = stockYtdMap[stock.symbol] ?? null;
                                          const rowYieldPct = q?.trailingAnnualDividendYield != null ? q.trailingAnnualDividendYield * 100
                                                             : q?.divYield != null ? q.divYield * 100
                                                             : null;
                                          return (
                                            <div key={stock.id} className="ml-6 border-l border-gray-100">
                                              <div className={cn("flex items-center justify-between py-2.5 px-4 hover:bg-gray-50 cursor-pointer", noPriceWarning && "bg-amber-50/40")} onClick={() => toggleStock(stock)}>
                                                <div className="flex items-center gap-2.5 min-w-0">
                                                  <StockLogo symbol={stock.symbol} name={stock.name} size={34} />
                                                  <div className="min-w-0">
                                                    <div className="font-semibold text-sm text-gray-900 flex items-center gap-1.5 flex-wrap">
                                                      {stock.symbol}
                                                      <span className="text-xs font-normal text-gray-400">{stock.market || "US"}</span>
                                                      {rowYieldPct != null && rowYieldPct > 0 && (
                                                        <span className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded font-medium">
                                                          {rowYieldPct.toFixed(2)}% yield
                                                        </span>
                                                      )}
                                                      {rowExt?.sector && (
                                                        <span className="text-[10px] text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">{rowExt.sector}</span>
                                                      )}
                                                      {rowYtd != null && (
                                                        <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-medium border",
                                                          rowYtd >= 0 ? "text-green-700 bg-green-50 border-green-200" : "text-red-700 bg-red-50 border-red-200")}>
                                                          {rowYtd >= 0 ? "+" : ""}{rowYtd.toFixed(1)}% YTD
                                                        </span>
                                                      )}
                                                      {noPriceWarning && (
                                                        <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 border border-amber-200" title={`No live price found for ${stock.symbol}. Check the ticker symbol or exchange.`}>
                                                          ? no live data
                                                        </span>
                                                      )}
                                                    </div>
                                                    <div className="text-xs text-gray-400 truncate">{(stock.name || "").toLowerCase()}</div>
                                                    {noPriceWarning && (
                                                      <div className="text-[10px] text-amber-600 mt-0.5">
                                                        Showing avg cost ${stock.avg_cost?.toFixed(2)} · Yahoo ticker: {stock.symbol}{stock.currency === "CAD" ? ".TO/.V/.CN" : ""}
                                                      </div>
                                                    )}
                                                  </div>
                                                </div>
                                                <div className="flex items-center gap-2">
                                                  <div className="text-right">
                                                    <div className={cn("font-semibold text-sm", noPriceWarning ? "text-amber-700" : "text-gray-900")}>
                                                      {fmt(mv, stock.currency || "USD")}
                                                      {noPriceWarning && <span className="ml-1 text-amber-500 text-xs">*</span>}
                                                    </div>
                                                    {dayChange != null && (<div className={cn("text-xs font-medium", dayChange >= 0 ? "text-green-600" : "text-red-500")}>{dayChange >= 0 ? "▲" : "▼"} {Math.abs(dayChange).toFixed(2)}% today</div>)}
                                                    {!noPriceWarning && <div className={cn("text-xs font-medium", totalGain >= 0 ? "text-green-600" : "text-red-500")}>{totalGain >= 0 ? "+" : ""}{fmt(totalGain, stock.currency || "USD")} ({totalGainPct.toFixed(2)}%) total</div>}
                                                    {!noPriceWarning && stockDivs > 0 && (<div className={cn("text-xs font-medium", totalWithDiv >= 0 ? "text-blue-600" : "text-red-500")}>{totalWithDiv >= 0 ? "+" : ""}{fmt(totalWithDiv, stock.currency || "USD")} ({totalWithDivPct.toFixed(2)}%) w/ div</div>)}
                                                  </div>
                                                  <div className="flex gap-0.5">
                                                    <button onClick={e => { e.stopPropagation(); handleEditStock(stock); }} className="p-1.5 rounded hover:bg-gray-200 text-gray-400 hover:text-gray-700 text-xs transition-colors" title="Edit">✎</button>
                                                    <button onClick={e => { e.stopPropagation(); handleDeleteStock(stock.id); }} className="p-1.5 rounded hover:bg-red-100 text-gray-400 hover:text-red-600 text-xs transition-colors" title="Delete">✕</button>
                                                  </div>
                                                  {isExp ? <ChevronUp className="h-4 w-4 text-gray-400 flex-shrink-0" /> : <ChevronDown className="h-4 w-4 text-gray-400 flex-shrink-0" />}
                                                </div>
                                              </div>
                                              <div className="px-4 pb-2">
                                                <RangeBar low={q?.fiftyTwoWeekLow ?? q?.week52Low} high={q?.fiftyTwoWeekHigh ?? q?.week52High} current={q?.price}
                                                  label="52-week range"
                                                  gradientClass="bg-gradient-to-r from-red-300 via-yellow-200 to-green-400"
                                                  markerClass="bg-blue-500" />
                                                <RangeBar low={rowExt?.targetLow} high={rowExt?.targetHigh} current={q?.price}
                                                  label={`12-month forecast${rowExt?.numAnalysts ? ` (${rowExt.numAnalysts} analysts)` : ""}`}
                                                  gradientClass="bg-gradient-to-r from-orange-200 via-blue-200 to-purple-300"
                                                  markerClass="bg-indigo-600" />
                                              </div>
                                              {isExp && (<div className="pb-3 px-4"><StockDetailPanel stock={stock} quote={q} onClose={() => setExpandedStock(null)} /></div>)}
                                            </div>
                                          );
                                        })}
                                        {(cashUSD > 0 || cashCAD > 0) && (
                                          <div className="ml-6 border-l border-gray-100 bg-green-50/30">
                                            {cashUSD > 0 && (
                                              <div className="flex items-center justify-between py-2 px-4 hover:bg-green-50">
                                                <div className="flex items-center gap-2.5">
                                                  <div className="w-[34px] h-[34px] rounded bg-green-100 flex items-center justify-center flex-shrink-0"><DollarSign className="h-4 w-4 text-green-600" /></div>
                                                  <div>
                                                    <div className="font-semibold text-sm text-gray-900">USD Cash</div>
                                                    <div className="text-xs text-gray-400">{account} · US Dollar</div>
                                                  </div>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                  <div className="font-semibold text-sm text-gray-900">{fmt(cashUSD, "USD")}</div>
                                                  <button onClick={() => { setCashModalAccount(account); setCashModalCurrency("USD"); setShowCashModal(true); }}
                                                    className="p-1.5 rounded hover:bg-gray-200 text-gray-400 hover:text-gray-700 transition-colors" title="Edit cash">
                                                    <Pencil className="h-3 w-3" />
                                                  </button>
                                                  <button onClick={() => handleDeleteCash(account, "USD")}
                                                    className="p-1.5 rounded hover:bg-red-100 text-gray-300 hover:text-red-500 transition-colors" title="Delete cash balance">
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                                                  </button>
                                                </div>
                                              </div>
                                            )}
                                            {cashCAD > 0 && (
                                              <div className="flex items-center justify-between py-2 px-4 hover:bg-green-50">
                                                <div className="flex items-center gap-2.5">
                                                  <div className="w-[34px] h-[34px] rounded bg-green-100 flex items-center justify-center flex-shrink-0"><DollarSign className="h-4 w-4 text-green-600" /></div>
                                                  <div>
                                                    <div className="font-semibold text-sm text-gray-900">CAD Cash</div>
                                                    <div className="text-xs text-gray-400">{account} · Canadian Dollar</div>
                                                  </div>
                                                </div>
                                                <div className="flex items-center gap-1.5">
                                                  <div className="font-semibold text-sm text-gray-900">{fmt(cashCAD, "CAD")}</div>
                                                  <button onClick={() => { setCashModalAccount(account); setCashModalCurrency("CAD"); setShowCashModal(true); }}
                                                    className="p-1.5 rounded hover:bg-gray-200 text-gray-400 hover:text-gray-700 transition-colors" title="Edit cash">
                                                    <Pencil className="h-3 w-3" />
                                                  </button>
                                                  <button onClick={() => handleDeleteCash(account, "CAD")}
                                                    className="p-1.5 rounded hover:bg-red-100 text-gray-300 hover:text-red-500 transition-colors" title="Delete cash balance">
                                                    <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                                                  </button>
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                        {!hasCash && (<div className="ml-6 border-l border-gray-100 px-4 py-2"><button onClick={() => { setCashModalAccount(account); setCashModalCurrency("CAD"); setShowCashModal(true); }} className="text-xs text-gray-400 hover:text-blue-600 flex items-center gap-1 transition-colors"><DollarSign className="h-3 w-3" /> Add cash balance to this account</button></div>)}
                                      </div>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </CardContent>
                        </Card>
                      )}
                    </Widget>
                  )} />
                )}

                {/* POSITIONS SUMMARY */}
                {activeTab === "positions" && (
                  <div className="p-4">
                    <PositionSummary
                      cashValue={totalCash}
                      stocks={stocks}
                      prices={prices}
                      dividends={dividends}
                      globalCurrency={globalCurrency}
                      totalDividendsReceived={totalDividendsReceived}
                      totalValue={totalValue}
                      totalCost={totalCost}
                      totalGain={totalGain}
                      totalGainPct={totalGainPct}
                    />
                  </div>
                )}

                {/* WATCHLIST */}
                {activeTab === "watchlist" && (
                  <WidgetGrid tabId="watchlist" defaultWidgets={[{ id:"watchlist", title:"Watchlist", defaultSize:"full" }]}
                    renderWidget={w => (
                      <Widget key={w.id} id={w.id} title={w.title} tabId="watchlist" defaultSize="full">
                        <Watchlist stocks={stocks} prices={prices} dividends={dividends} globalCurrency={globalCurrency} />
                      </Widget>
                    )} />
                )}

                {/* CLOSED */}
                {activeTab === "closed" && (
                  <ClosedPositions transactions={transactions} dividends={dividends} stocks={stocks} />
                )}

                {/* DIVIDENDS */}
                {activeTab === "dividends" && (
                  <WidgetGrid tabId="dividends" defaultWidgets={[
                    { id:"monthly",    title:"Monthly Dividend Income",       defaultSize:"full" },
                    { id:"actual_vs",  title:"Actual vs Predicted Dividends", defaultSize:"full" },
                    { id:"charts",     title:"Dividend Charts",               defaultSize:"half" },
                    { id:"list",       title:"Dividend History",              defaultSize:"full" },
                  ]} renderWidget={w => (
                    <Widget key={w.id} id={w.id} title={w.title} tabId="dividends" defaultSize={w.defaultSize}>
                      {w.id === "monthly"   && <MonthlyDividendChart dividends={dividends} stocks={stocks} totalDividendsReceived={totalDividendsReceived} />}
                      {w.id === "actual_vs" && <DividendActualVsPredicted dividends={dividends} stocks={stocks} globalCurrency={globalCurrency} />}
                      {w.id === "charts"    && <DividendCharts dividends={dividends} stocks={stocks} globalCurrency={globalCurrency} />}
                      {w.id === "list"      && <DividendList dividends={dividends} stocks={stocks} onDelete={handleDeleteDividend} onEdit={handleEditDividend} globalCurrency={globalCurrency} />}
                    </Widget>
                  )} />
                )}

                {/* TRANSACTIONS */}
                {activeTab === "transactions" && (
                  <TransactionList transactions={transactions} stocks={stocks} onDelete={handleDeleteTransaction} onEdit={handleEditTransaction} />
                )}

                {/* ANALYTICS — all charts from every tab */}
                {activeTab === "analytics" && (() => {
                    const sectors = {};
                    stocks.forEach(s => { const sec = s.sector || "Other"; const val = (prices[s.symbol]?.price ?? s.avg_cost) * s.shares; sectors[sec] = (sectors[sec] || 0) + val; });
                    const secData  = Object.entries(sectors).map(([name, value]) => ({ name, value })).sort((a,b) => b.value - a.value);
                    const secTotal = secData.reduce((s,d) => s + d.value, 0);
                    const colors   = ["#3b82f6","#10b981","#f59e0b","#ef4444","#8b5cf6","#06b6d4","#84cc16","#f97316","#ec4899","#6b7280"];
                    return (
                    <div className="space-y-4">
                      <WidgetErrorBoundary title="Portfolio Performance"><PortfolioPerformanceChart stocks={stocks} dividends={dividends} ytdContribOverride={projYearContribCAD} cashValue={totalCash} prices={prices} transactions={transactions} cashContributions={cashContributions} globalCurrency={globalCurrency} totalGain={totalGain} totalValue={totalValue} totalCost={totalCost} /></WidgetErrorBoundary>
                      <div className="flex flex-wrap gap-4">
                        <div className="flex-1 min-w-[300px]">
                          <WidgetErrorBoundary title="Sector Allocation">
                            <Card className="border shadow-sm">
                              <CardHeader className="pb-1"><CardTitle className="text-sm">Sector Allocation</CardTitle></CardHeader>
                              <CardContent className="pt-2">
                                <ResponsiveContainer width="100%" height={260}>
                                  <PieChart>
                                    <Pie data={secData} cx="50%" cy="50%" outerRadius={90} dataKey="value" nameKey="name"
                                      label={({name, percent}) => `${name} ${(percent*100).toFixed(1)}%`} labelLine={false}>
                                      {secData.map((d,i) => <Cell key={i} fill={colors[i%colors.length]}/>)}
                                    </Pie>
                                    <Tooltip formatter={(v,name) => [fmt(v, globalCurrency), name]}/>
                                  </PieChart>
                                </ResponsiveContainer>
                                <div className="space-y-1.5 mt-2">
                                  {secData.map((d,i) => (
                                    <div key={d.name} className="flex items-center gap-2">
                                      <div className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{background:colors[i%colors.length]}}/>
                                      <span className="text-xs text-gray-700 flex-1">{d.name}</span>
                                      <span className="text-xs font-semibold text-gray-700">{fmt(d.value, globalCurrency)}</span>
                                      <span className="text-xs text-gray-400 w-10 text-right">{((d.value/secTotal)*100).toFixed(1)}%</span>
                                    </div>
                                  ))}
                                </div>
                              </CardContent>
                            </Card>
                          </WidgetErrorBoundary>
                        </div>
                        <div className="flex-1 min-w-[300px]">
                          <WidgetErrorBoundary title="Monthly Dividend Income"><MonthlyDividendChart dividends={dividends} stocks={stocks} totalDividendsReceived={totalDividendsReceived} /></WidgetErrorBoundary>
                        </div>
                      </div>
                      <WidgetErrorBoundary title="Actual vs Predicted"><DividendActualVsPredicted dividends={dividends} stocks={stocks} globalCurrency={globalCurrency} /></WidgetErrorBoundary>
                      <div className="flex flex-wrap gap-4">
                        <div className="flex-1 min-w-[300px]"><WidgetErrorBoundary title="Dividend Charts"><DividendCharts dividends={dividends} stocks={stocks} globalCurrency={globalCurrency} /></WidgetErrorBoundary></div>
                      </div>
                      <WidgetErrorBoundary title="Year over Year"><YearOverYear stocks={stocks} ytdContribOverride={projYearContribCAD} cashValue={totalCash} transactions={transactions} cashContributions={cashContributions} dividends={dividends} prices={prices} totalValue={totalValue} totalDividendsReceived={totalDividendsReceived} estAnnualDividends={estAnnualDividends} /></WidgetErrorBoundary>
                    </div>
                  )})()
                }

                {/* PROJECTION AT 60 */}
                {activeTab === "projection" && (
                  <ProjectionAt60 stocks={stocks} prices={prices} totalValue={totalValue} onContribChange={() => bumpProj(x => x + 1)} />
                )}

                {/* DIVIDEND CALENDAR */}
                {activeTab === "divcalendar" && (
                  <WidgetGrid tabId="divcalendar" defaultWidgets={[
                    { id:"calview", title:"Dividend Calendar", defaultSize:"full" },
                  ]} renderWidget={w => (
                    <Widget key={w.id} id={w.id} title={w.title} tabId="divcalendar" defaultSize="full">
                      <DividendCalendarView dividends={dividends} stocks={stocks} globalCurrency={globalCurrency} />
                    </Widget>
                  )} />
                )}

                {/* YEAR OVER YEAR */}
                {activeTab === "yoy" && (
                  <YearOverYear stocks={stocks} ytdContribOverride={projYearContribCAD} cashValue={totalCash} transactions={transactions} cashContributions={cashContributions} dividends={dividends} prices={prices} totalValue={totalValue} totalDividendsReceived={totalDividendsReceived} estAnnualDividends={estAnnualDividends} />
                )}

                {/* DIVIDEND HISTORY */}
                {activeTab === "histdiv" && (
                  <div className="space-y-4">
                    {/* Account breakdown cards — same as main page */}
                    {Object.keys(thisYearByAccount).length > 0 && (
                      <div className="flex flex-wrap gap-3">
                        {Object.entries(thisYearByAccount)
                          .sort((a,b)=>a[0].localeCompare(b[0]))
                          .map(([acct, amts]) => {
                            const acctTotal = amts.CAD + amts.USD * USD_CAD
                            return (
                              <Widget key={acct} id={`histdiv_acct_${acct}`} tabId="histdiv" title={`${acct} ${thisYear}`} defaultSize="third">
                                <div className="p-4">
                                  <div className="flex items-center justify-between mb-2">
                                    <span className="text-xs font-bold text-gray-700">{acct} {thisYear}</span>
                                    <span className="text-sm font-bold text-green-600">{fmt(acctTotal, globalCurrency)}</span>
                                  </div>
                                  <div className="space-y-1 text-xs">
                                    {amts.CAD > 0 && <div className="flex justify-between"><span className="text-red-500">🍁 CAD stocks</span><span className="font-medium">C${amts.CAD.toFixed(2)}</span></div>}
                                    {amts.USD > 0 && <div className="flex justify-between"><span className="text-blue-500">🇺🇸 USD stocks</span><span className="font-medium">US${amts.USD.toFixed(2)}</span></div>}
                                    {amts.cashCAD > 0 && <div className="flex justify-between text-amber-600"><span>💰 Cash CAD</span><span>C${amts.cashCAD.toFixed(2)}</span></div>}
                                    {amts.cashUSD > 0 && <div className="flex justify-between text-amber-600"><span>💰 Cash USD</span><span>US${amts.cashUSD.toFixed(2)}</span></div>}
                                  </div>
                                </div>
                              </Widget>
                            )
                          })}
                      </div>
                    )}
                    <HistoricalDividends dividends={dividends} stocks={stocks} globalCurrency={globalCurrency} />
                  </div>
                )}

                {/* SETTINGS */}
                {activeTab === "settings" && (
                  <WidgetGrid tabId="settings" defaultWidgets={[
                    { id:"fx",     title:"Exchange Rate",             defaultSize:"half" },
                    { id:"tfsa",   title:"TFSA Contribution Room",    defaultSize:"half" },
                    { id:"loans",  title:"Margin & Loans",            defaultSize:"half" },
                    { id:"import", title:"Import Stocks",             defaultSize:"half" },
                    { id:"backup", title:"Data Backup",               defaultSize:"full" },
                  ]} renderWidget={w => (
                    <Widget key={w.id} id={w.id} title={w.title} tabId="settings" defaultSize={w.defaultSize}>
                      {w.id === "fx" && <ExchangeRateWidget />}
                      {w.id === "tfsa"   && <TFSATracker transactions={transactions} stocks={stocks} />}
                      {w.id === "loans"  && <LoanTracker stocks={stocks} />}
                      {w.id === "import" && <ImportStocks onImported={() => loadAll()} />}
                      {w.id === "backup" && <DataBackup onRestored={loadAll} stocks={stocks} prices={prices} />}
                    </Widget>
                  )} />
                )}

              </div>
            </div>
          </div>

          {/* Sidebar */}
          <div className="w-72 flex-shrink-0 space-y-3 hidden lg:block">
            <PriceAlertsPanel />
            <BuyOpportunitiesPanel />
            <AISentimentPanel />
            <AIAssistantPanel />
          </div>
        </div>
      </div>

      <AddStockForm open={showAddStock} onOpenChange={v => { if (!v) setEditingStock(null); setShowAddStock(v); }} onSubmit={handleAddStock} editStock={editingStock} />
      <AddTransactionForm open={showAddTx} onOpenChange={setShowAddTx} stocks={stocks} onSubmit={handleAddTransaction} />
      <AddDividendForm open={showAddDiv} onOpenChange={setShowAddDiv} stocks={stocks} onSubmit={handleAddDividend} suggestions={pendingDividendSuggestions} transactions={transactions} />
      <CashModal
        open={showCashModal}
        onOpenChange={setShowCashModal}
        onSaved={loadAll}
        initialAccount={cashModalAccount}
        initialCurrency={cashModalCurrency}
      />
    </div>
  );
}

export default function Dashboard() {
  return <ToastProvider><DashboardInner /></ToastProvider>;
}
