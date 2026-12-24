// Sets what the logs say should have happened beside what the scale did, and says plainly
// what could explain a gap. Pure. See docs/real_data_insights_plan.md, Phase 1.
//
// The wording is always "your logs and weight suggest": the data cannot tell a high
// activity setting from food that was not logged, so neither is blamed.
import { differenceInCalendarDays, parseISO } from 'date-fns'

export const KCAL_PER_KG = 7700
export const WINDOW_DAYS = 45            // the look-back; does not restart when a correction is applied
export const GATES = {
  basic:  { spanDays: 28, weighIns: 8,  days: 14 },
  strong: { spanDays: 42, weighIns: 16, days: 28 },   // needed before a correction may pass 20%
}
const MIN_GAP_KCAL   = 150
const SAME_AS_NOW    = 60       // an offset this close to the one in force is "already applied"
const NORMAL_SHIFT   = 0.2
const PLATEAU_DAYS   = 42
const PLATEAU_MIN_WEIGH_INS = 12
const FLAT_KG_PER_WEEK = 0.15
const EXPECTED_MIN_KG_PER_WEEK = 0.3

const clamp = (v, limit) => Math.max(-limit, Math.min(limit, v))
const avg = (list, fn) => (list.length ? list.reduce((s, x) => s + fn(x), 0) / list.length : 0)

// Least-squares slope in kg per day, with its standard error
export function slopeStats(entries) {
  const sorted = [...entries].sort((a, b) => a.date.localeCompare(b.date))
  const n = sorted.length
  if (n < 3) return { slope: 0, se: Infinity, n }
  const first = parseISO(sorted[0].date)
  const pts = sorted.map(e => ({ x: differenceInCalendarDays(parseISO(e.date), first), y: e.weight_kg }))
  const mx = pts.reduce((s, p) => s + p.x, 0) / n
  const my = pts.reduce((s, p) => s + p.y, 0) / n
  const sxx = pts.reduce((s, p) => s + (p.x - mx) ** 2, 0)
  if (!sxx) return { slope: 0, se: Infinity, n }
  const slope = pts.reduce((s, p) => s + (p.x - mx) * (p.y - my), 0) / sxx
  const sse = pts.reduce((s, p) => s + (p.y - (my + slope * (p.x - mx))) ** 2, 0)
  return { slope, se: Math.sqrt(sse / (n - 2) / sxx), n }
}

const spanOf = (sorted) => (sorted.length > 1 ? differenceInCalendarDays(parseISO(sorted[sorted.length - 1].date), parseISO(sorted[0].date)) : 0)

/**
 * days:    energy days for the window, each with eaten, burned, burn.adjust, counts,
 *          formulaBase (maintenance before any correction), formulaMaintenance (as shown),
 *          bmr, goalKcal (the signed daily goal)
 * weights: [{ date, weight_kg }] in the window
 * current: { maintenanceOffset, burnOffset } in force now
 * floorKcal: the lowest target the app will ever show
 */
export function buildReality({ days, weights, current = {}, floorKcal = 1500 }) {
  const counted = days.filter(d => d.counts)
  const sorted  = [...weights].sort((a, b) => a.date.localeCompare(b.date))
  const have = { days: counted.length, weighIns: sorted.length, spanDays: spanOf(sorted) }
  const meets = (g) => have.days >= g.days && have.weighIns >= g.weighIns && have.spanDays >= g.spanDays
  if (!meets(GATES.basic)) return { ready: false, need: GATES.basic, have }

  const { slope, se } = slopeStats(sorted)
  const eaten      = avg(counted, d => d.eaten)
  const netAvg     = avg(counted, d => d.net)
  const rawBurn    = avg(counted, d => d.burned - (d.burn?.adjust || 0))
  const formulaBase = avg(counted, d => d.formulaBase ?? d.formulaMaintenance)
  const bmr        = avg(counted, d => d.bmr || 0)
  const goalKcal   = avg(counted, d => d.goalKcal || 0)
  const latest     = counted[counted.length - 1]

  // `days` are measured on the basis in force now with no correction applied (see
  // recalc.js rebaseConfig), so working maintenance and the suggested offsets are absolute.
  // What the app predicts today includes the correction already in force.
  const netNow      = netAvg - (current.burnOffset || 0)
  const actualNet   = slope * KCAL_PER_KG
  const working     = eaten - actualNet                     // what keeps the weight steady, in what was logged
  const gap         = netNow - actualNet                    // above zero: the logs predict more gain than happened
  const seKcal      = se * KCAL_PER_KG
  const strong      = meets(GATES.strong) && Math.abs(gap) > 2 * seKcal

  const out = {
    ready: true, need: GATES.basic, have, strong,
    expectedKgPerWeek: Math.round((netNow * 7 / KCAL_PER_KG) * 100) / 100,
    actualKgPerWeek:   Math.round(slope * 7 * 100) / 100,
    uncertaintyKgPerWeek: Number.isFinite(se) ? Math.round(2 * se * 7 * 100) / 100 : null,
    workingMaintenance: Math.round(working),
    estimateMaintenance: Math.round(latest?.formulaMaintenance ?? formulaBase),
    avgEaten: Math.round(eaten),
    belowResting: bmr > 0 && working < bmr,
    suggestion: null,
  }
  if (Math.abs(gap) < MIN_GAP_KCAL) return out

  const maintenanceOffset = Math.round(clamp(working - formulaBase, formulaBase * NORMAL_SHIFT))
  const burnWanted = working - rawBurn
  const burnLimit  = strong ? Infinity : rawBurn * NORMAL_SHIFT
  let burnOffset   = Math.round(clamp(burnWanted, burnLimit))
  // Nobody burns less than they do at rest, whatever the logs add up to
  const burnFloor  = bmr > 0 ? Math.ceil(bmr - rawBurn) : -Infinity
  const atFloor    = burnOffset < burnFloor
  if (atFloor) burnOffset = burnFloor

  if (Math.abs(maintenanceOffset - (current.maintenanceOffset || 0)) < SAME_AS_NOW
    && Math.abs(burnOffset - (current.burnOffset || 0)) < SAME_AS_NOW) {
    // The correction is already as far as it is allowed to go, and the logs and the scale still differ
    out.atLimit = { gapKcal: Math.round(gap / 10) * 10 }
    return out
  }

  out.suggestion = {
    change: Math.round(gap / 10) * 10,
    maintenanceOffset, burnOffset,
    // The correction needs a second tap and a plain explanation when it goes past 20%
    wide: Math.abs(burnWanted) > rawBurn * NORMAL_SHIFT || Math.abs(working - formulaBase) > formulaBase * NORMAL_SHIFT,
    atFloor,
    targetAfter: Math.round(Math.max(floorKcal, formulaBase + maintenanceOffset + goalKcal)),
  }
  return out
}

// ── Plateau ──────────────────────────────────────────────────────────────────
// Six weeks flat while the goal asks for movement. Calm words and options, never "eat less".
export function detectPlateau({ weights, expectedKgPerWeek, goal }) {
  if (goal !== 'lose' && goal !== 'gain') return null
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date))
  if (sorted.length < PLATEAU_MIN_WEIGH_INS || spanOf(sorted) < PLATEAU_DAYS - 3) return null
  const { slope, se } = slopeStats(sorted)
  const perWeek = slope * 7
  const wanted = goal === 'lose' ? -EXPECTED_MIN_KG_PER_WEEK : EXPECTED_MIN_KG_PER_WEEK
  const expects = goal === 'lose' ? expectedKgPerWeek <= wanted : expectedKgPerWeek >= wanted
  const flat = Math.abs(perWeek) <= FLAT_KG_PER_WEEK && Math.abs(perWeek) - 2 * se * 7 <= 0.05
  if (!expects || !flat) return null
  return {
    perWeek: Math.round(perWeek * 100) / 100,
    weeks: Math.round(spanOf(sorted) / 7),
    options: [
      'Check the activity level against what you really do',
      'Log everything for one week, drinks and snacks included',
      'Take a week at maintenance (a diet break), then reassess',
    ],
  }
}

// ── The plain explanations ───────────────────────────────────────────────────
export function causesFor({ reality, activity, formulaIsMifflin }) {
  const out = []
  if (activity?.changes || !formulaIsMifflin) {
    out.push({
      id: 'activity',
      title: 'The estimate may be set too high',
      text: activity?.changes
        ? `Your steps and workouts look like “${activity.label}”, and the setting is “${activity.currentLabel}”.`
        : 'The formula in use runs higher than a newer, better-tested one for many adults.',
    })
  }
  out.push({
    id: 'logs',
    title: 'Some food may not be logged',
    text: 'Drinks, oil, snacks and portions are easy to miss. Studies of people who write down what they eat find they often record less than they ate, so this is common.',
  })
  out.push({
    id: 'noise',
    title: 'It may be normal variation',
    text: 'Weight moves up and down with water by about half a kilo from day to day. A few more weeks smooths it out.',
  })
  return out
}
