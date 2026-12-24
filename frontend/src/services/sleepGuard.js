// What counts as a believable night. A sleep timer left running saves nights of 45 or
// 71 hours, which would otherwise earn full sleep points and distort every average.
// See docs/real_data_insights_plan.md, Phase 0.

export const ASK_ABOVE_HOURS     = 14   // longer than this: ask before saving
export const DISCARD_ABOVE_HOURS = 20   // longer than this: never a night's sleep

// 'ok', 'ask' (the timer ran long: confirm) or 'discard' (not a night's sleep)
export function judgeSleepHours(hours) {
  if (!(hours > 0)) return 'ok'
  if (hours > DISCARD_ABOVE_HOURS) return 'discard'
  if (hours > ASK_ABOVE_HOURS) return 'ask'
  return 'ok'
}

export const isImplausibleHours = (hours) => hours > ASK_ABOVE_HOURS

// A night's hours for scoring, averages and badges: an implausible night counts as
// not recorded. The record itself is left alone.
export const believableHours = (hours) => (isImplausibleHours(hours) ? 0 : (hours || 0))

export const isImplausibleNight = (sleep) => isImplausibleHours(sleep?.sleep_hours || 0)
