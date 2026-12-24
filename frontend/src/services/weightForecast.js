// Where the weight is likely to be in a few weeks, and how long a target could take.
// Pure. See docs/real_data_insights_plan.md, section 3.
//
// What the backtest found: the mean of the last ten days beat a trend line at 14 and 28
// days, and the goal's own pace was the worst forecast by far. So the forecast is a level
// with a range, never a line pointing down, and the goal pace is never shown as a prediction.
import { format, subDays, parseISO } from 'date-fns'
import { slopeStats, KCAL_PER_KG } from './realityCheck'

export const LEVEL_DAYS = 10
export const MIN_WEIGH_INS = 8        // in the last 28 days
const MIN_IN_LEVEL = 3
const RANGE_WINDOW = 28

export function forecastWeight(weights, now = new Date()) {
  const today = format(now, 'yyyy-MM-dd')
  const sorted = [...weights].filter(w => w.weight_kg > 0 && w.date <= today).sort((a, b) => a.date.localeCompare(b.date))
  const since28 = format(subDays(now, RANGE_WINDOW), 'yyyy-MM-dd')
  const recent = sorted.filter(w => w.date > since28)
  const sinceLevel = format(subDays(now, LEVEL_DAYS), 'yyyy-MM-dd')
  const inLevel = sorted.filter(w => w.date > sinceLevel)
  if (recent.length < MIN_WEIGH_INS || inLevel.length < MIN_IN_LEVEL) {
    return { ready: false, have: recent.length, need: MIN_WEIGH_INS }
  }
  const level = inLevel.reduce((s, w) => s + w.weight_kg, 0) / inLevel.length

  // The person's own scatter around their trend sets the range
  const { slope } = slopeStats(recent)
  const first = parseISO(recent[0].date)
  const mean = recent.reduce((s, w) => s + w.weight_kg, 0) / recent.length
  const mx = recent.reduce((s, w) => s + (parseISO(w.date) - first) / 86400000, 0) / recent.length
  const resid = recent.map(w => w.weight_kg - (mean + slope * ((parseISO(w.date) - first) / 86400000 - mx)))
  const sd = Math.sqrt(resid.reduce((s, r) => s + r * r, 0) / Math.max(1, recent.length - 2))
  // While the weight is clearly moving, a level lags it by the time the forecast looks ahead,
  // so the range widens by about two and a half weeks of the movement. The level itself is
  // not pushed along the trend: that was the worse forecast in the backtest.
  const { se } = slopeStats(recent)
  const perWeek = slope * 7
  const trendClear = Math.abs(slope) > 2 * se && Math.abs(perWeek) >= 0.25
  const drift = trendClear ? Math.ceil((Math.abs(perWeek) * 2.5) / 0.5) * 0.5 : 0
  // Never narrower than a kilo: the plan's own scatter says about 1 kg, and a four-week error averaged 0.64
  const halfWidth = Math.max(1, Math.ceil((1.3 * sd) / 0.5) * 0.5) + drift

  return {
    ready: true,
    level: Math.round(level * 10) / 10,
    halfWidth,
    // Said as what has happened, never extended as a line
    moving: trendClear ? { perWeek: Math.round(perWeek * 100) / 100 } : null,
    low: Math.round((level - halfWidth) * 10) / 10,
    high: Math.round((level + halfWidth) * 10) / 10,
    weighIns: recent.length,
    levelWeighIns: inLevel.length,
    scatterKg: Math.round(sd * 100) / 100,
  }
}

/**
 * Weeks to lose `startKg - targetKg` at a steady daily deficit below true maintenance.
 * `kcalPerKg` is how much maintenance falls for each kilo lost (15 to 20 is typical; 0 is
 * the 7,700 rule alone). With it, loss slows and may level off before the target: a
 * simplified form of the dynamics in Hall 2011.
 */
export function weeksToTarget({ startKg, targetKg, deficit, kcalPerKg = 0 }) {
  const toLose = startKg - targetKg
  if (!(toLose > 0) || !(deficit > 0)) return { weeks: 0, never: false }
  if (!kcalPerKg) return { weeks: (toLose * KCAL_PER_KG) / deficit / 7, never: false }
  const limitKg = deficit / kcalPerKg          // kilos that can ever be lost at this deficit
  if (limitKg <= toLose) return { weeks: Infinity, never: true, levelOffKg: Math.round((startKg - limitKg) * 10) / 10 }
  const days = -Math.log(1 - toLose / limitKg) * (KCAL_PER_KG / kcalPerKg)
  return { weeks: days / 7, never: false }
}

export const DEFICITS = [500, 750, 1000]

// "If you eat X, about Y weeks" in terms of what the person logs. A row whose intake would
// fall under the app's floor is not offered.
export function scenarioTable({ startKg, targetKg, working = null, floorKcal = 1500 }) {
  if (!(startKg > targetKg)) return []
  return DEFICITS.map(deficit => {
    const intake = working != null ? Math.round((working - deficit) / 10) * 10 : null
    const offered = intake == null || intake >= floorKcal
    const at = (k) => weeksToTarget({ startKg, targetKg, deficit, kcalPerKg: k })
    return { deficit, intake, offered, rule: at(0), k15: at(15), k20: at(20) }
  })
}

export function describeWeeks(row) {
  const a = row.k15, b = row.k20
  const w = (x) => Math.round(x.weeks)
  if (a.never) return `would level off near ${a.levelOffKg} kg`
  if (b.never) return `${w(a)} weeks, or it may level off near ${b.levelOffKg} kg`
  return `${w(a)} to ${w(b)} weeks`
}

