import { useState, useEffect } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Repeat, Pause, Play, Trash2 } from "lucide-react"
import { loadRules, saveRules, applyAutoDeposits } from "@/lib/autoDeposits"
import { FREQUENCIES, nextOccurrence } from "@/lib/depositSchedule"

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]
const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}
const ord = n => { if (n >= 31) return "last day"; const t = ["th", "st", "nd", "rd"], v = n % 100; return n + (t[(v - 20) % 10] || t[v] || t[0]) }
const money = (n, cur) => new Intl.NumberFormat("en-CA", { style: "currency", currency: cur || "CAD" }).format(n || 0)

function describe(r) {
  if (r.frequency === "weekly") return `every ${WEEKDAYS[r.weekday]}`
  if (r.frequency === "biweekly") return `every 2 weeks (${WEEKDAYS[r.weekday]})`
  if (r.frequency === "semimonthly") return `twice a month (${ord(r.days[0])} and ${ord(r.days[1])})`
  return `monthly (${ord(r.day)})`
}

export default function AutoDepositsModal({ open, onOpenChange, onChanged, accounts = ["RRSP", "TFSA"] }) {
  const [rules, setRules] = useState([])
  const [account, setAccount] = useState("TFSA")
  const [currency, setCurrency] = useState("CAD")
  const [amount, setAmount] = useState("")
  const [frequency, setFrequency] = useState("monthly")
  const [weekday, setWeekday] = useState(5)
  const [day, setDay] = useState(1)
  const [d1, setD1] = useState(1)
  const [d2, setD2] = useState(15)
  const [from, setFrom] = useState(todayISO())
  const [until, setUntil] = useState("")
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [busy, setBusy] = useState(false)

  useEffect(() => { if (open) { setRules(loadRules()); setMsg(""); setErr(""); setFrom(todayISO()) } }, [open])

  const commit = async (next, note) => {
    saveRules(next)
    const n = await applyAutoDeposits()
    setRules(loadRules())
    setMsg(`${note}${n > 0 ? ` ${n} deposit${n > 1 ? "s" : ""} applied now.` : ""}`)
    if (n > 0) onChanged?.()
  }

  const add = async () => {
    setErr(""); setMsg("")
    const amt = parseFloat(amount)
    if (!account) return setErr("Choose an account")
    if (!(amt > 0)) return setErr("Enter an amount above 0")
    if (!from) return setErr("Choose a start date")
    if (until && until < from) return setErr("The end date is before the start date")
    const inRange = n => Number.isInteger(+n) && +n >= 1 && +n <= 31
    if (frequency === "monthly" && !inRange(day)) return setErr("Day of month must be 1–31")
    if (frequency === "semimonthly" && (!inRange(d1) || !inRange(d2) || +d1 === +d2)) return setErr("Pick two different days of the month (1–31)")
    const rule = {
      id: `ad${Date.now().toString(36)}`, account_type: account, currency, amount: amt, active: true,
      frequency, from, until: until || "", lastApplied: "",
      ...(frequency === "weekly" || frequency === "biweekly" ? { weekday: +weekday } : {}),
      ...(frequency === "monthly" ? { day: +day } : {}),
      ...(frequency === "semimonthly" ? { days: [+d1, +d2] } : {}),
    }
    setBusy(true)
    try { await commit([...loadRules(), rule], "Saved.") ; setAmount("") } finally { setBusy(false) }
  }

  const toggle = r => commit(loadRules().map(x => (x.id === r.id ? { ...x, active: !x.active } : x)), r.active ? "Paused." : "Resumed (any missed deposits are caught up).")
  const remove = r => commit(loadRules().filter(x => x.id !== r.id), "Removed. Deposits already made stay in your records.")

  const today = todayISO()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Repeat className="h-4 w-4" /> Automatic deposits</DialogTitle>
        </DialogHeader>

        <p className="text-xs text-gray-500">
          Each time a deposit is due, it is added to the account's cash and counted as a contribution for the year —
          exactly like pressing Deposit yourself (RRSP/TFSA room updates too). If you don't open the app for a while,
          the missed deposits are added the next time you do, with their correct dates.
        </p>

        {rules.length > 0 && (
          <div className="space-y-1.5">
            {rules.map(r => {
              const nxt = nextOccurrence(r, today)
              return (
                <div key={r.id} className={`flex items-center justify-between gap-2 border rounded-lg px-3 py-2 text-sm ${r.active ? "bg-white" : "bg-gray-50 opacity-70"}`}>
                  <div className="min-w-0">
                    <div className="font-medium text-gray-800">{r.account_type} · {money(r.amount, r.currency)} {r.currency}</div>
                    <div className="text-xs text-gray-500">
                      {describe(r)} · from {r.from}{r.until ? ` to ${r.until}` : ""}
                    </div>
                    <div className="text-xs text-gray-400">
                      {r.active ? (nxt ? `Next: ${nxt}` : "No more deposits scheduled") : "Paused"}
                      {r.lastApplied ? ` · last: ${r.lastApplied}` : ""}
                    </div>
                  </div>
                  <div className="flex gap-1 shrink-0">
                    <button onClick={() => toggle(r)} title={r.active ? "Pause" : "Resume"} className="p-1.5 rounded border text-gray-500 hover:bg-gray-100">
                      {r.active ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                    </button>
                    <button onClick={() => remove(r)} title="Delete" className="p-1.5 rounded border text-red-400 hover:bg-red-50">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="border-t pt-3 space-y-3">
          <div className="text-sm font-medium text-gray-700">Add a deposit rule</div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">Account</Label>
              <Select value={account} onValueChange={setAccount}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{accounts.map(a => <SelectItem key={a} value={a}>{a}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">Currency</Label>
              <Select value={currency} onValueChange={setCurrency}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value="CAD">CAD</SelectItem><SelectItem value="USD">USD</SelectItem></SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">Amount each time</Label>
              <Input type="number" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)} placeholder="0.00" className="bg-white border-gray-300 text-gray-900" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">How often</Label>
              <Select value={frequency} onValueChange={setFrequency}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{FREQUENCIES.map(([v, l]) => <SelectItem key={v} value={v}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>

          {(frequency === "weekly" || frequency === "biweekly") && (
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">Day of the week</Label>
              <Select value={String(weekday)} onValueChange={v => setWeekday(+v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{WEEKDAYS.map((w, i) => <SelectItem key={w} value={String(i)}>{w}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          {frequency === "monthly" && (
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">Day of the month (31 = last day)</Label>
              <Input type="number" min="1" max="31" value={day} onChange={e => setDay(e.target.value)} className="bg-white border-gray-300 text-gray-900" />
            </div>
          )}
          {frequency === "semimonthly" && (
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label className="text-xs text-gray-600">First day of the month</Label>
                <Input type="number" min="1" max="31" value={d1} onChange={e => setD1(e.target.value)} className="bg-white border-gray-300 text-gray-900" /></div>
              <div className="space-y-1"><Label className="text-xs text-gray-600">Second day</Label>
                <Input type="number" min="1" max="31" value={d2} onChange={e => setD2(e.target.value)} className="bg-white border-gray-300 text-gray-900" /></div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">Start date</Label>
              <Input type="date" value={from} onChange={e => setFrom(e.target.value)} className="bg-white border-gray-300 text-gray-900" />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-gray-600">End date (optional)</Label>
              <Input type="date" value={until} onChange={e => setUntil(e.target.value)} className="bg-white border-gray-300 text-gray-900" />
            </div>
          </div>
          {from < today && (
            <p className="text-[11px] text-amber-600">
              This start date is in the past, so the deposits since then will be added now. Deposits dated before your last
              contribution checkpoint are skipped, because that money is already counted.
            </p>
          )}

          {err && <p className="text-xs text-red-500">{err}</p>}
          {msg && <p className="text-xs text-green-600">{msg}</p>}

          <div className="flex gap-2">
            <Button type="button" variant="outline" className="flex-1" onClick={() => onOpenChange(false)}>Close</Button>
            <Button className="flex-1" onClick={add} disabled={busy || !amount}>{busy ? "Saving..." : "Add rule"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
