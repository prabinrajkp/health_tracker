// Sleep and dinner measured against the person's own rhythm, as well as the fixed rules.
// A fixed bedtime of 23:30 cannot be met by someone who sleeps well from 00:30, and a score
// nobody can win says nothing. These rules only ever add: a day scores the better of the
// fixed rule and the personal one. See docs/real_data_insights_plan.md, Phase 2.
//
// Pure functions. The switch is dated, so turning it on never rewrites an earlier day.
import { format, subDays, parseISO, differenceInCalendarDays } from 'date-fns'
import { isImplausibleNight } from './sleepGuard'
import { FIXED } from './scoringRules'

export const WINDOW_NIGHTS     = 14   // nights the window is built from
export const WINDOW_LOOKBACK   = 28   // days searched for them
export const MIN_WINDOW_NIGHTS = 7
export const REGULAR_MIN       = 45   // within this of the usual time: full points
export const NEAR_MIN          = 90   // within this: half
export const LATE_BED_MIN      = 90   // later than the usual bedtime by this: the late-night penalty can apply

export const DINNER_FLOOR_MIN  = 21 * 60
export const DINNER_STEP_MIN   = 15   // earlier each week
export const DINNER_GRACE_MIN  = 30
export const MIN_DINNERS       = 4

export const toMin = (hhmm) => {
  if (!hhmm) return null
  const [h, m] = String(hhmm).split(':').map(Number)
  return Number.isFinite(h) ? h * 60 + (m || 0) : null
}

// Bedtimes run past midnight, so times in the small hours count as after 24:00.
export const asNight = (min) => (min != null && min < 12 * 60 ? min + 1440 : min)

export const fmtMin = (min) => {
  const t = ((Math.round(min) % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

export function median(list) {
  if (!list.length) return null
  const s = [...list].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

export function spread(list) {
  if (list.length < 2) return null
  const mean = list.reduce((s, v) => s + v, 0) / list.length
  return Math.sqrt(list.reduce((s, v) => s + (v - mean) ** 2, 0) / (list.length - 1))
}

// The person's usual bedtime and wake time from nights BEFORE `date` (a night is stored
// under the day it ends on). null until there are enough believable nights.
export function sleepWindowBefore(date, sleepLogs = []) {
  const from = format(subDays(parseISO(date), WINDOW_LOOKBACK), 'yyyy-MM-dd')
  const nights = sleepLogs
    .filter(s => s.date < date && s.date >= from && s.sleep_time && !isImplausibleNight(s))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, WINDOW_NIGHTS)
  if (nights.length < MIN_WINDOW_NIGHTS) return null
  const beds  = nights.map(n => asNight(toMin(n.sleep_time))).filter(v => v != null)
  const wakes = nights.map(n => toMin(n.wake_time)).filter(v => v != null)
  if (beds.length < MIN_WINDOW_NIGHTS) return null
  return {
    nights: nights.length,
    bedMin: Math.round(median(beds)),
    wakeMin: wakes.length >= MIN_WINDOW_NIGHTS ? Math.round(median(wakes)) : null,
    bedSpread: spread(beds),
  }
}

// Points share for being near the usual time: 1 for full, 0.5 for half, 0 for neither.
export function regularityShare(deltaMin) {
  const d = Math.abs(deltaMin)
  if (d <= REGULAR_MIN) return 1
  if (d <= NEAR_MIN) return 0.5
  return 0
}

// Dated since v4.44 (`bedV2` on a period): an earlier night never pays less than a later one. Any bedtime
// from 22:00 (or 45 minutes before the usual, if that is earlier) up to 45 minutes past the usual pays
// full, and the half band is the 45 to 90 minutes past it. Never less than the symmetric rule paid.
export const BED_EARLY_FLOOR = FIXED.BED_FULL_FROM
export function bedShareV2(sleepTime, window) {
  if (!window || !sleepTime) return 0
  const bed = asNight(toMin(sleepTime))
  const delta = bed - window.bedMin
  const old = regularityShare(delta)
  const fullFrom = Math.min(BED_EARLY_FLOOR, window.bedMin - REGULAR_MIN)
  let v2 = 0
  if (bed >= fullFrom && delta <= REGULAR_MIN) v2 = 1
  else if (delta > REGULAR_MIN && delta <= NEAR_MIN) v2 = 0.5
  return Math.max(old, v2)
}

export const bedShare  = (sleepTime, window, v2 = false) =>
  (v2 ? bedShareV2(sleepTime, window) : (window && sleepTime ? regularityShare(asNight(toMin(sleepTime)) - window.bedMin) : 0))
export const wakeShare = (wakeTime, window) => (window?.wakeMin != null && wakeTime ? regularityShare(toMin(wakeTime) - window.wakeMin) : 0)

// Too late for this person: well past their usual bedtime. The late-night penalty
// applies only to such a night, never to a regular one.
export const isLateForPerson = (sleepTime, window) => !window || asNight(toMin(sleepTime)) > window.bedMin + LATE_BED_MIN

// ── Dinner ───────────────────────────────────────────────────────────────────
// The latest dinner that does not cost points. It starts a little after the person's
// usual dinner and steps 15 minutes earlier each week, until it meets the fixed 21:00 rule.
export function dinnerTargetOn(dinner, date) {
  if (!dinner || dinner.startMin == null || !dinner.from) return null
  const weeks = Math.max(0, Math.floor(differenceInCalendarDays(parseISO(date), parseISO(dinner.from)) / 7))
  const target = Math.max(DINNER_FLOOR_MIN, dinner.startMin - DINNER_STEP_MIN * weeks)
  return { target, limit: Math.max(DINNER_FLOOR_MIN, dinner.startMin + DINNER_GRACE_MIN - DINNER_STEP_MIN * weeks), weeks }
}

export const isLateForDinner = (dinnerTime, personal) => {
  const min = toMin(dinnerTime)
  if (min == null) return false
  if (personal?.dinnerLimitMin == null) return true
  return min > personal.dinnerLimitMin
}

// ── The switch ───────────────────────────────────────────────────────────────
// Dated on both sides: turning the rules off ends a period instead of deleting them, so an
// earlier day opened later is still scored under the rules it was lived under.
//   personal_targets = { periods: [{ from, until, dinnerStartMin, dinnerFrom }] }   until null = still on
// The first version stored one period as { from, dinnerStartMin, dinnerFrom }; that still reads.
export function periodsOf(config) {
  try {
    const raw = config?.personal_targets
    const v = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw
    if (!v) return []
    if (Array.isArray(v.periods)) return v.periods.filter(p => p && p.from)
    return v.from ? [{ from: v.from, until: null, dinnerStartMin: v.dinnerStartMin ?? null, dinnerFrom: v.dinnerFrom ?? null }] : []
  } catch { return [] }
}

export const periodOn = (config, date) =>
  periodsOf(config).find(p => p.from <= date && (!p.until || date < p.until)) || null

export const isActive = (config, date) => !!periodOn(config, date)

// What scoring should use on `date`, or null for the fixed rules alone.
export function personalOn(config, date, sleepLogs = []) {
  const t = periodOn(config, date)
  if (!t) return null
  const dinner = t.dinnerStartMin != null ? dinnerTargetOn({ startMin: t.dinnerStartMin, from: t.dinnerFrom || t.from }, date) : null
  const window = sleepWindowBefore(date, sleepLogs)
  if (!window && !dinner) return null
  return { window, dinnerLimitMin: dinner ? dinner.limit : null, dinnerTargetMin: dinner ? dinner.target : null, bedV2: !!t.bedV2 }
}

// The latest dinner that cost nothing on `date`: the person's stepping limit then, or the fixed 21:00.
// Past weeks and months are counted against the limit of each day, not today's.
// null when there is no stepping limit that day: then the fixed rule applies and a dinner from 21:00 costs points.
export const dinnerLimitOn = (config, date) => personalOn(config, date, [])?.dinnerLimitMin ?? null

// When a day's dinner started, read the way the scoring reads it: the time saved with the meal first
// (the first dinner item stamps it, and a person can edit it by hand), else the first dinner item.
// "Starting dinner now" (the experiment sheet) leaves a stamp. A stamp more than an hour before the first dinner
// item that was really logged was a tap made too early, so the item's time stands in its place. A time a person
// typed in by hand carries no stamp and is never second-guessed.
const STALE_STAMP_MIN = 60
export function dinnerStartOf(diet) {
  const saved = diet?.meal_times?.dinner || diet?.dinner_time
  const times = (diet?.meal_items || []).filter(i => i.mealType === 'dinner' && i.time).map(i => i.time).sort()
  if (saved) {
    if (diet.dinner_stamp && diet.dinner_stamp === saved && times.length) {
      const [sh, sm] = saved.split(':').map(Number), [ih, im] = times[0].split(':').map(Number)
      if (ih * 60 + im - (sh * 60 + sm) > STALE_STAMP_MIN) return times[0]
    }
    return saved
  }
  return times.length ? times[0] : null
}

// Dinner times of recent days, for the start of the stepping target
export function usualDinner(dietLogs = [], before, days = 14) {
  const from = format(subDays(parseISO(before), days), 'yyyy-MM-dd')
  const times = dietLogs
    .filter(d => d.date >= from && d.date < before)
    .map(d => toMin(dinnerStartOf(d)))
    .filter(v => v != null)
  return times.length >= MIN_DINNERS ? Math.round(median(times)) : null
}

// Turns the personal rules on from `date`, keeping any earlier periods. Returns the config value to save.
export function enableTargets(dietLogs, date, prev = null) {
  const startMin = usualDinner(dietLogs, date)
  const earlier = periodsOf({ personal_targets: prev }).map(p => (p.until && p.until <= date ? p : { ...p, until: p.until || date }))
  return JSON.stringify({ periods: [...earlier, { from: date, until: null, dinnerStartMin: startMin, dinnerFrom: startMin != null ? date : null, bedV2: true }] })
}

// Turns them off from `date`: the open period ends there and everything before it stays as scored.
export function disableTargets(config, date) {
  const periods = periodsOf(config).map(p => (!p.until || p.until > date ? { ...p, until: date } : p))
  return JSON.stringify({ periods })
}

// Once enough dinners are logged, give the stepping dinner target its start. null when nothing to change.
export function withDinnerStart(config, dietLogs, date) {
  const periods = periodsOf(config)
  const open = periods.find(p => !p.until && p.from <= date)
  if (!open || open.dinnerStartMin != null) return null
  const startMin = usualDinner(dietLogs, date)
  if (startMin == null) return null
  return JSON.stringify({ periods: periods.map(p => (p === open ? { ...p, dinnerStartMin: startMin, dinnerFrom: date } : p)) })
}

// ── The bedtime change, dated ────────────────────────────────────────────────
// Turns the new bedtime rule on from `date` for a period that was made before it, without touching
// any earlier day: the open period ends on `date` and a new one begins, carrying the same dinner
// steps (so the weekly target does not restart). Idempotent, so it runs at every launch and after a
// restore. Returns the new config value, or null when nothing needs to change.
export function ensureBedRule(rawConfigValue, date) {
  const periods = periodsOf({ personal_targets: rawConfigValue })
  const open = periods.find(p => !p.until && p.from <= date)
  if (!open || open.bedV2) return null
  if (open.from === date) return JSON.stringify({ periods: periods.map(p => (p === open ? { ...p, bedV2: true } : p)) })
  return JSON.stringify({
    periods: [
      ...periods.map(p => (p === open ? { ...p, until: date } : p)),
      { from: date, until: null, dinnerStartMin: open.dinnerStartMin ?? null, dinnerFrom: open.dinnerFrom ?? null, bedV2: true },
    ],
  })
}
