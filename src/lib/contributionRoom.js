import { cloudSetValue } from "@/api/localData"

// Keeps the RRSP/TFSA contribution-room widget (Settings tab) in step with deposits.
// - TFSA room is tracked CUMULATIVELY (lifetime unused room carries forward) — stored flat as contribs.TFSA.
// - RRSP room is tracked PER YEAR (this year's contribution vs. this year's limit) — contribs[year].RRSP.
// Shared by the manual Deposit/Withdraw window and the automatic deposits.
export function bumpContributionRoom(account, deltaCAD, year = new Date().getFullYear()) {
  if (account !== "RRSP" && account !== "TFSA") return
  try {
    const contribs = JSON.parse(localStorage.getItem("contribution_tracking") || "{}")
    if (account === "TFSA") {
      const cur = contribs.TFSA || {}
      const contributed = (cur.contributed ?? 55756.68) + deltaCAD
      const next = { ...contribs, TFSA: { room: cur.room ?? 109000, contributed } }
      localStorage.setItem("contribution_tracking", JSON.stringify(next))
      cloudSetValue("contribution_tracking", next)
    } else {
      const yearData = contribs[year] || {}
      const acctData = yearData.RRSP || {}
      const contributed = (acctData.contributed || 0) + deltaCAD
      const next = { ...contribs, [year]: { ...yearData, RRSP: { ...acctData, contributed } } }
      localStorage.setItem("contribution_tracking", JSON.stringify(next))
      cloudSetValue("contribution_tracking", next)
    }
  } catch {}
}
