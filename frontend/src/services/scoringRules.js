// The fixed times in the scoring rules, in one place. Scoring and every label that names a time
// read these, so a label can never drift from what the engine does.
// See docs/scoring_rules_screen_plan.md.
import { fmtClock } from './nudgeTime'

export const FIXED = {
  BED_FULL_FROM: 22 * 60,        // asleep from 22:00 …
  BED_FULL_TO: 23 * 60 + 30,     // … to 23:30 pays full
  BED_HALF_TO: 24 * 60,          // 23:31 to 23:59 pays half
  WAKE_FULL_BY: 8 * 60,          // awake by 08:00 pays full
  WAKE_HALF_BY: 9 * 60,          // 08:01 to 08:59 pays half, exactly 09:00 a quarter
  DINNER_FROM: 21 * 60,          // a dinner from 21:00 costs points
  LATE_NIGHT_FROM: 0,            // a bedtime from 00:00 …
  LATE_NIGHT_TO: 6 * 60,         // … until 05:59 costs points
}

// Points share for a bedtime under the fixed rule, 0 to 1
export function fixedBedShare(min) {
  if (min == null) return 0
  if (min >= FIXED.BED_FULL_FROM && min <= FIXED.BED_FULL_TO) return 1
  if (min > FIXED.BED_FULL_TO && min < FIXED.BED_HALF_TO) return 0.5
  return 0
}

// … and for a wake time
export function fixedWakeShare(min) {
  if (min == null) return 0
  if (min <= FIXED.WAKE_FULL_BY) return 1
  if (min < FIXED.WAKE_HALF_BY) return 0.5
  if (min === FIXED.WAKE_HALF_BY) return 0.25
  return 0
}

export const isLateNightBed = (min) => min != null && min >= FIXED.LATE_NIGHT_FROM && min < FIXED.LATE_NIGHT_TO

// Words for the fixed rules, in the app's 12-hour style
export const fixedBedFullText = () => `${fmtClock(FIXED.BED_FULL_FROM)} to ${fmtClock(FIXED.BED_FULL_TO)}`
export const fixedBedTo = () => fmtClock(FIXED.BED_FULL_TO)
export const fixedWakeBy = () => fmtClock(FIXED.WAKE_FULL_BY)
export const fixedDinnerFrom = () => fmtClock(FIXED.DINNER_FROM)

/** "full", "half", "part" or "none" for points earned out of a maximum */
export function kindOf(points, max) {
  if (!max || points <= 0) return 'none'
  if (points >= max) return 'full'
  return points >= max / 2 ? 'half' : 'part'
}
