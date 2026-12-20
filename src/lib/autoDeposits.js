import { adjustCash, CashContribution, cloudSetValue, recordCashContributionOn } from "@/api/localData"
import { getRate } from "@/api/rateContext"
import { bumpContributionRoom } from "./contributionRoom"
import { CONTRIB_BASE } from "./contributions"
import { planDeposits } from "./depositSchedule"

export const AUTO_DEPOSITS_KEY = "auto_deposits_v1"

export function loadRules() {
  try { const r = JSON.parse(localStorage.getItem(AUTO_DEPOSITS_KEY) || "[]"); return Array.isArray(r) ? r : [] } catch { return [] }
}
export function saveRules(rules) {
  localStorage.setItem(AUTO_DEPOSITS_KEY, JSON.stringify(rules))
  cloudSetValue(AUTO_DEPOSITS_KEY, rules)
}

const todayISO = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

let running = null
/**
 * Applies every automatic deposit that is due (and was missed while the app was closed).
 * Each one does exactly what Deposit in "Manage Cash Balance" does:
 *   cash balance +amount, a contribution entry (dated the deposit date), and RRSP/TFSA room.
 * Safe to call repeatedly: every deposit has a fixed id, so it can only ever be applied once.
 * Returns the number of deposits applied.
 */
export function applyAutoDeposits() {
  if (!running) {
    running = (async () => {
      try {
        const rules = loadRules()
        if (rules.length === 0) return 0
        const existing = new Set((await CashContribution.list()).map(c => c.id))
        const { due, rules: next } = planDeposits(rules, existing, todayISO(), CONTRIB_BASE.asOf)
        let applied = 0
        for (const { rule, date, id } of due) {
          const rec = await recordCashContributionOn({
            id, account_type: rule.account_type, currency: rule.currency, amount: rule.amount, date, auto: true,
          })
          if (!rec) continue                                   // already recorded (e.g. by another device)
          await adjustCash(rule.account_type, rule.currency, rule.amount)
          const cad = rule.currency === "USD" ? rule.amount * getRate() : rule.amount
          bumpContributionRoom(rule.account_type, cad, Number(date.slice(0, 4)))
          applied++
        }
        if (JSON.stringify(next) !== JSON.stringify(rules)) saveRules(next)
        return applied
      } finally { running = null }
    })()
  }
  return running
}
