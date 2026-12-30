// What each scoring rule pays this person, in words and zones, for the Scoring rules screen.
// Pure: weights, the person's own rhythm and last night go in; cards come out. Every fixed time is
// read from scoringRules.js, the same constants scoring uses. See docs/scoring_rules_screen_plan.md.
import { FIXED, kindOf, isLateNightBed } from './scoringRules'
import { sleepBreakdown, sleepPenaltyFor } from './scoring'
import {
  toMin, asNight, REGULAR_MIN, NEAR_MIN, LATE_BED_MIN, MIN_WINDOW_NIGHTS, DINNER_STEP_MIN, DINNER_FLOOR_MIN,
} from './personalTargets'
import { fmtClock } from './nudgeTime'

const clock = (m) => fmtClock(m)
const hourWord = (h) => `${Math.round(h * 10) / 10}`.replace(/\.0$/, '')

/** The bedtime zones the strip draws, in minutes on the asNight scale (21:00 is 1260) */
export function bedZones({ usual, v2 }) {
  const fixedFull = [FIXED.BED_FULL_FROM, FIXED.BED_FULL_TO]
  const fixedHalf = [FIXED.BED_FULL_TO, FIXED.BED_HALF_TO]
  if (usual == null) return { fixedFull, fixedHalf, yoursFull: null, yoursHalf: [] }
  if (v2) {
    return {
      fixedFull, fixedHalf, usual,
      yoursFull: [Math.min(FIXED.BED_FULL_FROM, usual - REGULAR_MIN), usual + REGULAR_MIN],
      yoursHalf: [[usual + REGULAR_MIN, usual + NEAR_MIN]],
    }
  }
  return {
    fixedFull, fixedHalf, usual,
    yoursFull: [usual - REGULAR_MIN, usual + REGULAR_MIN],
    yoursHalf: [[usual - NEAR_MIN, usual - REGULAR_MIN], [usual + REGULAR_MIN, usual + NEAR_MIN]],
  }
}

const lastLine = (label, points, max) => {
  const kind = kindOf(points, max)
  const pts = Math.round(points * 10) / 10
  return { label, kind, points: pts, text: `${label} · ${kind === 'none' ? 'no points' : `${kind} · ${pts} pts`}` }
}

/**
 * The Sleep card. `nights` is how many believable nights the usual is built from (or would be),
 * `last` the sleep row for last night (stored under today's date), or null.
 */
export function sleepCard({ weights, personal, nights = 0, last = null, switchOn = false }) {
  const w = weights.sleep || {}
  const window = personal?.window || null
  const v2 = !!personal?.bedV2
  const mode = window ? 'personal' : switchOn ? 'building' : 'fixed'
  const usualBed = window ? window.bedMin : null
  const usualWake = window?.wakeMin ?? null
  const part = last ? sleepBreakdown(last, weights, personal) : null
  const bedMin = last?.sleep_time ? asNight(toMin(last.sleep_time)) : null

  const bedYours = window
    ? v2
      ? `From ${clock(Math.min(FIXED.BED_FULL_FROM, usualBed - REGULAR_MIN))} up to 45 min past your usual ${clock(usualBed)} pays full, up to 90 min past it half.`
      : `Within 45 min of your usual ${clock(usualBed)} pays full, within 90 min half.`
    : null
  const wakeYours = usualWake != null ? `Within 45 min of your usual ${clock(usualWake)} pays full, within 90 min half.` : null
  const penaltyOn = last ? sleepPenaltyFor(last, weights, personal) : null
  const lateBed = last?.sleep_time ? isLateNightBed(toMin(last.sleep_time)) : false

  return {
    mode, max: weights.sleep_max || 30,
    building: mode === 'building' ? { have: Math.min(nights, MIN_WINDOW_NIGHTS), need: MIN_WINDOW_NIGHTS } : null,
    bed: {
      max: w.sleep_before_1130 || 0, usualMin: usualBed, zones: bedZones({ usual: usualBed, v2 }), lastBedMin: bedMin,
      yours: bedYours,
      fixed: `Asleep ${clock(FIXED.BED_FULL_FROM)} to ${clock(FIXED.BED_FULL_TO)} pays full, to midnight half.`,
      last: part && last.sleep_time ? lastLine(`Last night ${clock(bedMin % 1440)}`, part.bed, w.sleep_before_1130 || 0) : null,
    },
    wake: {
      max: w.wake_by_7 || 0, usualMin: usualWake, yours: wakeYours,
      fixed: `By ${clock(FIXED.WAKE_FULL_BY)} full, by ${clock(FIXED.WAKE_HALF_BY)} half.`,
      last: part && last.wake_time ? lastLine(`Last night ${clock(toMin(last.wake_time))}`, part.wake, w.wake_by_7 || 0) : null,
    },
    hours: {
      max: w.seven_plus_hours || 0,
      text: '7 h or more after screen time pays full. 6 h pays half.',
      last: part && last.sleep_hours
        ? { ...lastLine(`Last night ${hourWord(last.sleep_hours)} h${last.screen_time_hours ? ` − ${hourWord(last.screen_time_hours)} h screen = ${hourWord(part.effectiveHours)} h` : ''}`, part.hours, w.seven_plus_hours || 0) }
        : null,
    },
    late: {
      cost: Math.abs(weights.penalties?.sleep_after_midnight ?? 0),
      yours: window ? `Only a bedtime after midnight that is also ${LATE_BED_MIN}+ min past your usual.` : null,
      fixed: `Any bedtime from midnight to ${clock(FIXED.LATE_NIGHT_TO - 1)}.${window ? ' Used when your own rhythm is off.' : ''}`,
      last: last?.sleep_time ? { applied: penaltyOn < 0, text: penaltyOn < 0 ? `Last night cost ${Math.abs(penaltyOn)} pts` : lateBed ? 'Last night no penalty, close to your usual' : 'Last night no penalty' } : null,
    },
  }
}

/** The late-dinner part of the Diet card. `lastDinnerMin` is the most recent dinner's start, or null. */
export function dinnerCard({ weights, personal, lastDinnerMin = null, lastDinnerLimit }) {
  const cost = Math.abs(weights.penalties?.dinner_after_9pm ?? 0)
  const fixedOnly = personal?.dinnerLimitMin == null
  const limit = personal?.dinnerLimitMin ?? FIXED.DINNER_FROM
  const target = personal?.dinnerTargetMin ?? null
  const stepping = personal?.dinnerLimitMin != null && limit > DINNER_FLOOR_MIN
  const steps = []
  if (stepping) {
    const weeks = Math.ceil((limit - DINNER_FLOOR_MIN) / DINNER_STEP_MIN)
    for (let i = 0; i < Math.min(3, weeks); i++) steps.push({ min: limit - i * DINNER_STEP_MIN, when: i === 0 ? 'this week' : i === 1 ? 'next week' : `in ${i} weeks` })
    steps.push({ min: DINNER_FLOOR_MIN, when: `in ${weeks} week${weeks === 1 ? '' : 's'}`, floor: true })
  }
  // That dinner's own limit (it may be an earlier day's), or none: then the fixed rule counts 21:00 itself
  const lastLimit = lastDinnerLimit === undefined ? (fixedOnly ? null : limit) : lastDinnerLimit
  const late = lastDinnerMin != null && lastDinnerMin >= FIXED.DINNER_FROM && (lastLimit == null || lastDinnerMin > lastLimit)
  return {
    cost, limit, target, stepping, steps,
    fixedFrom: FIXED.DINNER_FROM,
    summary: fixedOnly ? `A dinner from ${clock(FIXED.DINNER_FROM)} costs points.` : `A dinner after ${clock(limit)} costs points${stepping ? ' this week' : ''}.`,
    detail: stepping
      ? `The limit is your target (${clock(target)}) plus 30 min of grace, and it steps 15 min earlier each week until it reaches ${clock(DINNER_FLOOR_MIN)}.`
      : personal ? `It has reached the fixed rule: a dinner from ${clock(FIXED.DINNER_FROM)} costs points.` : 'Turn on your own rhythm to start from your usual dinner instead, and step earlier from there.',
    last: lastDinnerMin == null ? null : { late, text: `Last dinner ${clock(lastDinnerMin % 1440)} · ${late ? `cost ${cost} pts` : 'no cost'}` },
  }
}

export function fastingCard({ weights }) {
  const f = weights.fasting || {}
  const min = f.min_hours ?? 12, target = f.target_hours ?? 16
  return { max: f.max_points ?? 10, text: `Dinner to breakfast. Nothing under ${hourWord(min)} h, about 95% at ${hourWord(target)} h, full at ${hourWord(target + 2)} h.` }
}

export function caloriesCard({ weights }) {
  const c = weights.calories || {}
  return {
    max: c.max_points ?? 10,
    text: `Full within ${Math.round((c.tolerance ?? 0.1) * 100)}% of your target, nothing beyond ${Math.round((c.zero_at ?? 0.35) * 100)}%. Only on days with enough calorie data.`,
  }
}

export function workoutCard({ weights }) {
  const w = weights.workout || {}
  const n = (v) => Number(v).toLocaleString()
  return {
    max: weights.workout_max || 35,
    text: `Steps: half at ${n(w.steps_half_threshold ?? 5000)}, full at ${n(w.steps_full_threshold ?? 8000)}, bonus from ${n(w.steps_bonus_start ?? 10000)}. Walk after dinner ${w.post_dinner_walk ?? 0} pts. Exercise ${w.exercise_session ?? 0} pts.`,
  }
}
