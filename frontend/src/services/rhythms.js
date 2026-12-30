// Weekly rhythm, drift, reminder fit and the figures for "Your patterns". Everything is
// worked out on the phone from the person's own logs; nothing is uploaded. Pure.
// See docs/real_data_insights_plan.md, Phase 3 and Phase 4.
//
// With about 50 usable days only weekly rhythms can be read honestly. Nothing here
// predicts a single day, and every finding says how many days it rests on.
import { format, subDays, parseISO, getDay } from 'date-fns'
import { median, toMin, fmtMin, sleepWindowBefore, usualDinner } from './personalTargets'
import { isImplausibleNight } from './sleepGuard'
import { gradeFor } from './scoreMeta'

const DAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays']
const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const ymd = (d) => format(d, 'yyyy-MM-dd')
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null)
const isWeekend = (dow) => dow === 0 || dow === 6

// ── Weekly rhythm ────────────────────────────────────────────────────────────
export const RHYTHM_DAYS = 56
export const RHYTHM_MIN_DAYS = 28
const PER_WEEKDAY_MIN = 3

/**
 * scores: [{ date, total_score }], workouts: [{ date, steps, exercise_done }], restDates: Set
 * Days set aside (sick or rest) are left out. Returns null until there are enough days.
 */
export function weeklyRhythm({ scores = [], workouts = [], aside = new Set(), now = new Date() }) {
  const since = ymd(subDays(now, RHYTHM_DAYS))
  const today = ymd(now)
  const rows = scores.filter(s => s.date >= since && s.date < today && !aside.has(s.date))
  if (rows.length < RHYTHM_MIN_DAYS) return null

  const byDow = Array.from({ length: 7 }, () => ({ scores: [], steps: [], gym: [] }))
  for (const s of rows) byDow[getDay(parseISO(s.date))].scores.push(s.total_score || 0)
  const wByDate = Object.fromEntries(workouts.map(w => [w.date, w]))
  for (const s of rows) {
    const w = wByDate[s.date]
    const dow = getDay(parseISO(s.date))
    if (w?.steps > 0) byDow[dow].steps.push(w.steps)
    byDow[dow].gym.push(w?.exercise_done || (w?.workout_items || []).length ? 1 : 0)
  }
  const days = byDow.map((d, dow) => ({
    dow, name: DAY_NAMES[dow], short: SHORT[dow], n: d.scores.length,
    avgScore: mean(d.scores), avgSteps: mean(d.steps), gymShare: mean(d.gym),
  })).filter(d => d.n >= PER_WEEKDAY_MIN)
  if (days.length < 5) return null

  const lowest = [...days].sort((a, b) => a.avgScore - b.avgScore).slice(0, 2)
  const gap = mean(days.map(d => d.avgScore)) - lowest[0].avgScore
  const stepDays = days.filter(d => d.avgSteps != null)
  const topSteps = [...stepDays].sort((a, b) => b.avgSteps - a.avgSteps)[0] || null
  const part = (list) => ({
    steps: mean(list.filter(d => d.avgSteps != null).map(d => d.avgSteps)),
    gymShare: mean(list.map(d => d.gymShare)),
  })
  const weekend = part(days.filter(d => isWeekend(d.dow)))
  const weekday = part(days.filter(d => !isWeekend(d.dow)))

  const out = {
    days: rows.length, byDow: days, lowest, topSteps, weekend, weekday,
    // A gap this small is the noise in a score, not a rhythm
    clear: gap >= 5,
  }
  if (out.clear) out.plan = planForDay(lowest[0], weekend, weekday)
  return out
}

// One if-then plan for the weakest day, in the app's own words
function planForDay(day, weekend, weekday) {
  const when = isWeekend(day.dow) ? `it is ${day.name.slice(0, -1)}` : `it is ${day.name.slice(0, -1)} evening`
  if (isWeekend(day.dow) && weekend.gymShare != null && weekday.gymShare != null && weekend.gymShare < weekday.gymShare) {
    return `If ${when}, I will fit in a short session or a 20-minute walk before lunch`
  }
  return `If ${when}, I will log dinner and take a 15-minute walk after it`
}

// ── A rest day, offered once ─────────────────────────────────────────────────
/**
 * Marked sick days that nearly all fall on weekends look more like a wish for a day off
 * than an illness. The app asks; it never assumes. `rows` are sick_days rows.
 */
export function restDayOffer(rows = []) {
  const sick = rows.filter(r => r.kind !== 'rest')
  const weekend = sick.filter(r => isWeekend(getDay(parseISO(r.date))))
  if (weekend.length < 4 || sick.length < 4) return null
  if (weekend.length / sick.length < 0.75) return null
  return { sickDays: sick.length, weekendDays: weekend.length }
}

// ── Reminders that fit the person ────────────────────────────────────────────
export const REVIEW_MIN_SENT = 8
export const REVIEW_IGNORE_SHARE = 0.8
const REVIEW_DAYS = 14

/**
 * rates: ignoreRates() output. usual: { bed, dinner } in minutes. times: the minutes
 * now in force. Asks only when a reminder has gone unanswered about four times in five
 * over two weeks, and says what the person's own habit would be.
 */
export function reminderReview({ rates = {}, usual = {}, times = {}, snoozed = {} }) {
  const out = []
  const names = { bedtime: 'Bedtime', dinner: 'Dinner' }
  // Both reminders follow the usual time and fire half an hour ahead of it
  const habit = { bedtime: usual.bed != null ? (usual.bed - 30) % 1440 : null, dinner: usual.dinner != null ? Math.max(usual.dinner - 30, 17 * 60) : null }
  const now = { bedtime: (times.bedReminder ?? times.bed) != null ? (times.bedReminder ?? times.bed) % 1440 : null, dinner: times.dinner }
  for (const trigger of ['bedtime', 'dinner']) {
    const r = rates[trigger]
    if (!r || r.sent < REVIEW_MIN_SENT || r.share < REVIEW_IGNORE_SHARE || snoozed[trigger]) continue
    const suggest = habit[trigger]
    const far = suggest != null && now[trigger] != null && Math.abs(suggest - now[trigger]) >= 20
    out.push({
      trigger, name: names[trigger], sent: r.sent, ignored: r.ignored,
      nowMin: now[trigger], suggestMin: far ? suggest : null,
    })
  }
  return out[0] || null
}

export const REVIEW_SNOOZE_DAYS = 30

// ── Drift ────────────────────────────────────────────────────────────────────
// Three weeks of falling activity or logging: a gentle, private message with a smaller goal,
// in place of waiting for a lapse. Past lapses followed weeks of falling logging.
const WEEKS = 4   // the week before, then three that fall

/** Weeks end yesterday, newest last: [w0, w1, w2, w3]. Days set aside are left out of every count. */
export function detectDrift({ workouts = [], diets = [], aside = new Set(), now = new Date() }) {
  const end = subDays(now, 1)
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const to = subDays(end, (WEEKS - 1 - i) * 7)
    const from = subDays(to, 6)
    const dates = Array.from({ length: 7 }, (_, d) => ymd(subDays(to, d))).filter(d => !aside.has(d))
    return { from: ymd(from), to: ymd(to), dates }
  })
  if (weeks.some(w => w.dates.length < 5)) return null
  const wByDate = Object.fromEntries(workouts.map(w => [w.date, w]))
  const dByDate = Object.fromEntries(diets.map(d => [d.date, d]))

  const gym = weeks.map(w => w.dates.filter(d => wByDate[d]?.exercise_done || (wByDate[d]?.workout_items || []).length).length)
  const stepsWeek = weeks.map(w => mean(w.dates.map(d => wByDate[d]?.steps || 0).filter(v => v > 0)))
  const logged = weeks.map(w => w.dates.filter(d => (dByDate[d]?.meal_items || []).length > 0).length)

  const falls = (xs, drop) => xs.every(v => v != null) && xs[0] > xs[1] && xs[1] > xs[2] && xs[2] > xs[3] && xs[0] - xs[3] >= drop
  if (falls(gym, 2)) {
    return { kind: 'gym', from: gym[0], to: gym[3], goal: `Aim for ${Math.min(gym[0], gym[3] + 1)} session${gym[3] + 1 === 1 ? '' : 's'} this week` }
  }
  if (falls(stepsWeek, stepsWeek[0] * 0.25)) {
    return { kind: 'steps', from: Math.round(stepsWeek[0]), to: Math.round(stepsWeek[3]), goal: 'A 15-minute walk each day this week is enough' }
  }
  if (falls(logged, 2)) {
    return { kind: 'logging', from: logged[0], to: logged[3], goal: 'Logging one meal a day this week is enough' }
  }
  return null
}

// ── The grade that can be won ────────────────────────────────────────────────
// "Better than X% of your last 30 days", beside the fixed grade, so a person who has
// doubled their logging and training sees movement even while the grade is a D.
export function betterThanShare(score, scores = [], today, days = 30, minDays = 10) {
  const since = ymd(subDays(parseISO(today), days))
  const past = scores.filter(s => s.date >= since && s.date < today).map(s => s.total_score)
  if (past.length < minDays) return null
  const below = past.filter(v => v < score).length
  return Math.round((below / past.length) * 100)
}

// ── Your patterns ────────────────────────────────────────────────────────────
// What the person's own logs say about their rhythm. Each line carries the days it rests on.
export function sleepPattern(sleepLogs = [], now = new Date()) {
  const today = ymd(now)
  const window = sleepWindowBefore(today, sleepLogs)
  if (!window) return null
  const nights = sleepLogs.filter(s => s.date < today && s.date >= ymd(subDays(now, 28)) && s.sleep_hours > 0 && !isImplausibleNight(s))
  const hours = nights.map(n => n.sleep_hours)
  return {
    nights: window.nights,
    bed: fmtMin(window.bedMin), wake: window.wakeMin != null ? fmtMin(window.wakeMin) : null,
    bedMin: window.bedMin,
    spreadMin: window.bedSpread != null ? Math.round(window.bedSpread) : null,
    medianHours: hours.length ? Math.round(median(hours) * 10) / 10 : null,
    sevenPlusShare: hours.length ? Math.round((hours.filter(h => h >= 7).length / hours.length) * 100) : null,
  }
}

export function dinnerPattern(diets = [], now = new Date()) {
  const min = usualDinner(diets, ymd(now), 28)
  if (min == null) return null
  const times = diets.filter(d => d.date >= ymd(subDays(now, 28)) && d.date < ymd(now))
    .map(d => {
      const t = (d.meal_items || []).filter(i => i.mealType === 'dinner' && i.time).map(i => i.time).sort()[0] || d.meal_times?.dinner || d.dinner_time
      return toMin(t)
    }).filter(v => v != null)
  return { usual: fmtMin(min), usualMin: min, days: times.length, lateShare: Math.round((times.filter(t => t >= 21 * 60).length / times.length) * 100) }
}

// How things are going, in four plain measures, each from the last four weeks against the four before.
export function successMeasures({ scores = [], aside = new Set(), nudgeRows = [], reality = null, now = new Date() }) {
  const today = ymd(now)
  const inRange = (rows, a, b) => rows.filter(r => r.date >= ymd(subDays(now, a)) && r.date < ymd(subDays(now, b)) && !aside.has(r.date))
  const poorShare = (rows) => (rows.length ? rows.filter(r => ['D', 'F'].includes(gradeFor(r.total_score).letter)).length / rows.length : null)
  const recent = inRange(scores, 28, 0), earlier = inRange(scores, 56, 28)

  const answered = nudgeRows.filter(r => r.status === 'sent' && r.at >= now.getTime() - 14 * 86400000 && ['tapped', 'acted', 'ignored'].includes(r.response))
  const ignoredShare = answered.length >= 5 ? answered.filter(r => r.response === 'ignored').length / answered.length : null

  return {
    scaleGap: reality?.ready ? Math.round(Math.abs(reality.expectedKgPerWeek - reality.actualKgPerWeek) * 100) / 100 : null,
    poorDaysShare: recent.length >= 14 ? Math.round(poorShare(recent) * 100) : null,
    poorDaysBefore: earlier.length >= 14 ? Math.round(poorShare(earlier) * 100) : null,
    nudgeIgnoreShare: ignoredShare != null ? Math.round(ignoredShare * 100) : null,
    nudgesJudged: answered.length,
    daysRecent: recent.length,
    today,
  }
}

export { DAY_NAMES, SHORT, isWeekend }
