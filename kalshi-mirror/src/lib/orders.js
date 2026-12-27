// Order-level view of the trades, shared by everything that measures behavior.

const DAY_MS = 24 * 60 * 60 * 1000

const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0)

export function median(values) {
  const s = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

// Kalshi writes one row per fill, so a single order can span many rows with
// the same open time. Behavior has to be measured per order: otherwise one
// losing order filled ten times looks like ten losses in a row.
export function groupIntoOrders(bets) {
  const groups = new Map()
  for (const bet of bets) {
    if (!bet.openTime || !bet.closeTime) continue
    const key = `${bet.ticker}|${bet.side}|${bet.openTime.getTime()}`
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(bet)
  }

  return [...groups.values()]
    .map((fills) => {
      const quantity = sum(fills, (f) => f.quantity)
      const stake = sum(fills, (f) => f.quantity * f.entryPrice)
      const pnl = sum(fills, (f) => f.pnl)
      return {
        ticker: fills[0].ticker,
        sport: fills[0].sport,
        openTime: fills[0].openTime,
        closeTime: new Date(Math.max(...fills.map((f) => f.closeTime.getTime()))),
        quantity,
        stake,
        entryPrice: quantity > 0 ? stake / quantity : 0,
        fees: sum(fills, (f) => f.fees),
        pnl,
        pnlBeforeFees: sum(fills, (f) => f.pnlBeforeFees),
        won: pnl > 0,
        settled: fills.every((f) => f.exitPrice === 0 || f.exitPrice === 1),
      }
    })
    .filter((o) => o.quantity > 0)
    .sort((a, b) => a.openTime - b.openTime)
}

// Splits orders by whether the latest result was a win or a loss. That result
// must have been KNOWN when the order was placed, so this looks at the last
// order to CLOSE, not the last one opened, and ignores results over a day old.
export function splitByLastResult(orders) {
  const byClose = orders.slice().sort((a, b) => a.closeTime - b.closeTime)
  const afterWin = []
  const afterLoss = []
  let known = 0
  for (const order of orders) {
    while (known < byClose.length && byClose[known].closeTime <= order.openTime) known++
    const last = byClose[known - 1]
    if (!last || order.openTime - last.closeTime > DAY_MS) continue
    ;(last.won ? afterWin : afterLoss).push(order)
  }
  return { afterWin, afterLoss }
}
