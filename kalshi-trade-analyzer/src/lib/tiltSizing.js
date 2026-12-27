import { median, splitByLastResult } from './orders'

function round2(n) {
  return Math.round(n * 100) / 100
}

// Everything here takes orders from groupIntoOrders, sorted by open time.

// Below this many orders in a bucket, an average is more noise than signal —
// flag it rather than presenting it as a reliable tendency (per CLAUDE.md's
// honesty rules).
const SMALL_SAMPLE_THRESHOLD = 10

// Trailing window for the rolling-average chart. A real calendar-time
// window (not a fixed bet count), so it can't be secretly diluted by bets
// from weeks apart just because they happen to be "the last 20." Easy to
// tune — nothing else in this file needs to change if you adjust it.
export const DEFAULT_WINDOW_HOURS = 48

// Typical (median) stake after a win vs. after a loss. Median because a single
// outsized order can swing an average enough to fake or hide a pattern.
export function computeStakeAfterOutcome(orders) {
  const { afterWin, afterLoss } = splitByLastResult(orders)
  const typicalStake = (group) =>
    group.length ? round2(median(group.map((o) => o.stake))) : 0

  const stakeAfterWin = typicalStake(afterWin)
  const stakeAfterLoss = typicalStake(afterLoss)
  const pctDiff =
    stakeAfterWin > 0
      ? Math.round(((stakeAfterLoss - stakeAfterWin) / stakeAfterWin) * 1000) / 10
      : null

  return {
    stakeAfterWin,
    stakeAfterLoss,
    countAfterWin: afterWin.length,
    countAfterLoss: afterLoss.length,
    pctDiff,
    hasEnoughData: afterWin.length > 0 && afterLoss.length > 0,
    isSmallSample:
      afterWin.length < SMALL_SAMPLE_THRESHOLD ||
      afterLoss.length < SMALL_SAMPLE_THRESHOLD,
  }
}

// Trailing-window rolling average stake, sampled at each order's own
// timestamp: "as of this order, what was the average stake over the last
// `windowHours`?" Slides continuously as you move through the orders.
//
// Honesty guard: when the gap since the previous order exceeds the window
// itself, the two points share no window overlap — connecting them with a
// line would visually claim continuous activity that didn't happen. So a
// null point is inserted there, which breaks the line (Recharts doesn't
// connect across null by default) instead of smoothing over a dead stretch.
export function computeRollingStakeSeries(orders, windowHours = DEFAULT_WINDOW_HOURS) {
  const windowMs = windowHours * 60 * 60 * 1000

  const points = []
  let start = 0

  for (let i = 0; i < orders.length; i++) {
    const t = orders[i].openTime.getTime()

    while (orders[start].openTime.getTime() < t - windowMs) start++

    const windowOrders = orders.slice(start, i + 1)
    const avgStake =
      windowOrders.reduce((sum, o) => sum + o.stake, 0) / windowOrders.length

    if (i > 0) {
      const prevT = orders[i - 1].openTime.getTime()
      if (t - prevT > windowMs) {
        points.push({ time: prevT + 1, rollingAvg: null })
      }
    }

    points.push({ time: t, rollingAvg: round2(avgStake) })
  }

  return points
}

// One point per losing order, at its real timestamp, for the loss-marker
// overlay. `y` is a constant — the chart plots these on their own hidden
// axis so they render as a flat row of ticks regardless of the stake
// axis's scale.
export function computeLossTicks(orders) {
  return orders
    .filter((o) => !o.won)
    .map((o) => ({ time: o.openTime.getTime(), y: 0 }))
}
