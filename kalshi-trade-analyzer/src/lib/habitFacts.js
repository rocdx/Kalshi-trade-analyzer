import { groupIntoOrders, median, splitByLastResult } from './orders'

// Builds the aggregate facts sent to the LLM. Every number the AI card can
// quote originates here; the model only interprets them.

// Facts resting on fewer orders than this are never sent, so the model can't
// mistake noise for a tendency.
const MIN_SAMPLE = 20
const REENTRY_MINUTES = 30

const sum = (items, pick) => items.reduce((total, item) => total + pick(item), 0)
const dollars = (n) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`
const pct = (n) => `${(n * 100).toFixed(1)}%`

function winRateText(orders) {
  const p = orders.filter((o) => o.won).length / orders.length
  const margin = 1.96 * Math.sqrt((p * (1 - p)) / orders.length)
  return `${pct(p)} (margin of error ±${(margin * 100).toFixed(1)} points)`
}

function roiText(orders) {
  return pct(sum(orders, (o) => o.pnl) / sum(orders, (o) => o.stake))
}

export function computeHabitFacts(bets) {
  const orders = groupIntoOrders(bets)
  const facts = []

  function add(id, label, sample, format) {
    if (sample.length < MIN_SAMPLE) return
    facts.push({ id, label, value: format(sample), n: sample.length })
  }
  function addPerformance(id, label, sample) {
    add(`${id}_win_rate`, `Win rate after fees, ${label}`, sample, winRateText)
    add(`${id}_roi`, `ROI after fees, ${label}`, sample, roiText)
  }
  function addMedianStake(id, label, sample) {
    add(`${id}_stake`, `Median stake per order, ${label}`, sample, (s) =>
      dollars(median(s.map((o) => o.stake)))
    )
  }
  const addShare = (id, label, sample, test) =>
    add(id, label, sample, (s) => pct(s.filter(test).length / s.length))

  // Whole book
  addPerformance('overall', 'all orders', orders)
  addMedianStake('overall', 'all orders', orders)
  add('net_pnl', 'Net profit or loss after fees', orders, (s) =>
    dollars(sum(s, (o) => o.pnl))
  )
  add('gross_pnl', 'Profit or loss before fees', orders, (s) =>
    dollars(sum(s, (o) => o.pnlBeforeFees))
  )
  add('fees', 'Total fees paid', orders, (s) => dollars(sum(s, (o) => o.pnlBeforeFees - o.pnl)))

  // Price paid. Required win rate only means something for orders held to
  // settlement, where each contract pays exactly $1 or $0.
  const requiredText = (s) =>
    pct(sum(s, (o) => o.entryPrice + o.fees / o.quantity) / s.length)
  const settled = orders.filter((o) => o.settled)
  add('settled_required', 'Win rate needed to break even after fees, orders held to settlement', settled, requiredText)
  add('settled_actual', 'Actual win rate, orders held to settlement', settled, winRateText)
  for (let low = 0; low < 100; low += 20) {
    const high = low + 20
    const inBucket = (o) =>
      o.entryPrice * 100 >= low && (o.entryPrice * 100 < high || high === 100)
    const bucket = orders.filter(inBucket)
    const range = `entry price ${low}-${high}c`
    addShare(`price_${low}_share`, `Share of all orders with ${range}`, orders, inBucket)
    addPerformance(`price_${low}`, range, bucket)
    addMedianStake(`price_${low}`, range, bucket)
  }

  // Exits: are winners and losers treated differently?
  const wins = orders.filter((o) => o.won)
  const losses = orders.filter((o) => !o.won)
  const minutesHeld = (s) =>
    `${Math.round(median(s.map((o) => (o.closeTime - o.openTime) / 60000)))} minutes`
  addShare('wins_exited_early', 'Share of winning orders sold before settlement', wins, (o) => !o.settled)
  addShare('losses_exited_early', 'Share of losing orders sold before settlement', losses, (o) => !o.settled)
  add('wins_hold', 'Median hold time, winning orders', wins, minutesHeld)
  add('losses_hold', 'Median hold time, losing orders', losses, minutesHeld)
  addPerformance('sold_early', 'orders sold before settlement', orders.filter((o) => !o.settled))
  addPerformance('held', 'orders held to settlement', settled)

  // Reaction to results
  const { afterWin, afterLoss } = splitByLastResult(orders)
  for (const [id, label, sample] of [
    ['after_win', 'placed within 24 hours after a win (latest known result)', afterWin],
    ['after_loss', 'placed within 24 hours after a loss (latest known result)', afterLoss],
  ]) {
    addMedianStake(id, label, sample)
    addPerformance(id, label, sample)
  }
  const reenteredSoon = (closed) =>
    orders.some((o) => {
      const gap = o.openTime - closed.closeTime
      return gap >= 0 && gap <= REENTRY_MINUTES * 60000
    })
  addShare('reentry_after_win', `Share of wins followed by a new order within ${REENTRY_MINUTES} minutes`, wins, reenteredSoon)
  addShare('reentry_after_loss', `Share of losses followed by a new order within ${REENTRY_MINUTES} minutes`, losses, reenteredSoon)

  // Pace within a day, and repeat orders in one market
  const perDay = new Map()
  const seenTickers = new Set()
  const early = []
  const late = []
  const repeats = []
  for (const order of orders) {
    const day = order.openTime.toDateString()
    const position = (perDay.get(day) ?? 0) + 1
    perDay.set(day, position)
    if (position <= 3) early.push(order)
    if (position >= 6) late.push(order)
    if (seenTickers.has(order.ticker)) repeats.push(order)
    seenTickers.add(order.ticker)
  }
  if (orders.length >= MIN_SAMPLE) {
    const counts = [...perDay.values()]
    facts.push({
      id: 'orders_per_day',
      label: 'Orders per active day, median and busiest day',
      value: `median ${median(counts)}, busiest ${Math.max(...counts)}`,
      n: counts.length,
    })
  }
  for (const [id, label, sample] of [
    ['first_orders', 'first 3 orders of a day', early],
    ['later_orders', '6th order of a day onward', late],
  ]) {
    addMedianStake(id, label, sample)
    addPerformance(id, label, sample)
  }
  addShare('repeat_share', 'Share of orders in a market they had already bet on', orders, (o) => repeats.includes(o))
  addPerformance('repeat', 'orders in a market they had already bet on', repeats)

  // Time of day and week, in the viewer's local time
  const hourBands = [
    ['overnight', 'midnight-6am', 0, 6],
    ['morning', '6am-noon', 6, 12],
    ['afternoon', 'noon-6pm', 12, 18],
    ['evening', '6pm-midnight', 18, 24],
  ]
  for (const [id, label, from, to] of hourBands) {
    const inBand = (o) => o.openTime.getHours() >= from && o.openTime.getHours() < to
    const band = orders.filter(inBand)
    addShare(`${id}_share`, `Share of all orders placed ${label}`, orders, inBand)
    addMedianStake(id, `placed ${label}`, band)
    addPerformance(id, `placed ${label}`, band)
  }
  const isWeekend = (o) => [0, 6].includes(o.openTime.getDay())
  addPerformance('weekend', 'placed on weekends', orders.filter(isWeekend))
  addPerformance('weekday', 'placed on weekdays', orders.filter((o) => !isWeekend(o)))

  // Sizing: do the biggest orders do better than the rest?
  const bySize = orders.slice().sort((a, b) => b.stake - a.stake)
  const quarter = Math.floor(orders.length / 4)
  addPerformance('largest', 'largest 25% of orders by stake', bySize.slice(0, quarter))
  addPerformance('smaller', 'remaining 75% of orders by stake', bySize.slice(quarter))

  // Category and month
  const groupBy = (pick) => {
    const groups = new Map()
    for (const o of orders) groups.set(pick(o), [...(groups.get(pick(o)) ?? []), o])
    return groups
  }
  for (const [sport, group] of groupBy((o) => o.sport)) {
    const id = `category_${sport.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`
    addMedianStake(id, `category ${sport}`, group)
    addPerformance(id, `category ${sport}`, group)
  }
  const monthOf = (o) =>
    o.openTime.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
  for (const [month, group] of groupBy(monthOf)) {
    const id = `month_${month.toLowerCase().replace(' ', '_')}`
    addMedianStake(id, `opened in ${month}`, group)
    add(`${id}_roi`, `ROI after fees, opened in ${month}`, group, roiText)
  }

  return { facts, orderCount: orders.length }
}
