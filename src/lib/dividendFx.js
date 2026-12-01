// Dividends lock the USD/CAD rate on the day they are entered (d.fx_rate).
// All conversions of an ENTERED dividend must use that stored rate so the
// amount never changes when the live rate moves. Older entries with no
// fx_rate fall back to the live rate.
export function divRate(d, liveRate) {
  const r = parseFloat(d?.fx_rate)
  return r > 0 ? r : liveRate
}

export function convertDiv(d, amount, fromCur, toCur, liveRate) {
  if (fromCur === toCur) return amount
  const r = divRate(d, liveRate)
  if (fromCur === "USD" && toCur === "CAD") return amount * r
  if (fromCur === "CAD" && toCur === "USD") return amount / r
  return amount
}
