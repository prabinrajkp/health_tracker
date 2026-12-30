// Plans for an experiment taken from the person's own past: the cutoff, how often it was already met,
// the hour to nudge, the length of a walk, the pattern behind each test, and what four weeks could show.
// Pure: logs in, numbers out. See docs/experiments_within_reach_plan.md.
import { KINDS, KIND_KEYS, lookups, offersFor, shift, ymd, PAIRS_NEEDED } from './experiments'
import { asNight, toMin, dinnerStartOf } from './personalTargets'
import { fmtClock } from './nudgeTime'

export const MIN_DAYS = 8            // logged days needed before history sets a time
export const MIN_SIDE = 5            // days on each side before a pattern is quoted, as in Patterns
export const CUTOFF_PCT = 0.15       // a time hit on roughly one day in six
export const ADHERENCE = 0.8         // how often a habit day is expected to be done
export const DEFAULT_HEADSUP = 13 * 60 + 30

const med = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : null }
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))] : null }
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length
const sd = (a) => { const m = mean(a); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1)) }
const ceil15 = (m) => Math.ceil(m / 15) * 15

const lastDays = (today, n, aside = new Set()) => Array.from({ length: n }, (_, i) => shift(today, -(n - i))).filter(d => !aside.has(d))

/**
 * A time the person has hit on roughly one day in six: the 15th percentile of their own times, kept 30 to
 * 90 minutes earlier than their usual, rounded UP to a quarter hour (so the count is never below the
 * percentile), and met at least twice. null with fewer than MIN_DAYS logged days.
 */
export function cutoffFrom(values, floorMin) {
  if (values.length < MIN_DAYS) return null
  const usual = med(values)
  let c = Math.max(floorMin, ceil15(Math.min(Math.max(pct(values, CUTOFF_PCT), usual - 90), usual - 30)))
  while (values.filter(v => v <= c).length < 2 && c < usual - 30) c += 15
  return { cutoffMin: c, hits: values.filter(v => v <= c).length, n: values.length, usualMin: Math.round(usual) }
}

/** The busiest hour of the person's own log moments between 11:00 and two hours before `beforeMin`, as minutes (half past) */
export function headsUpFrom(hours = [], beforeMin = 21 * 60) {
  const hist = {}
  for (const h of hours) hist[h] = (hist[h] || 0) + 1
  const hi = Math.floor((beforeMin - 120) / 60)
  const best = Object.entries(hist).map(([h, n]) => [Number(h), n]).filter(([h]) => h >= 11 && h <= hi).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]
  return best && best[1] >= 5 ? best[0] * 60 + 30 : DEFAULT_HEADSUP
}

/** Hours of the day at which the app was used: meal times as logged, weigh-ins, and taps on notifications */
export function logMoments({ diets = [], weights = [], nudges = [] }, today, days = 28) {
  const from = shift(today, -days)
  const hours = []
  for (const d of diets) if (d.date >= from && d.date < today) for (const it of d.meal_items || []) { const m = toMin(it.time); if (m != null) hours.push(Math.floor(m / 60)) }
  for (const w of weights) if (w.date >= from && w.date < today && w.created_at) { const t = new Date(w.created_at); if (!Number.isNaN(t.getTime())) hours.push(t.getHours()) }
  for (const n of nudges) if (n.date >= from && n.date < today && n.response === 'tapped' && n.at) hours.push(new Date(n.at).getHours())
  return hours
}

export function walkMinutesFrom(workouts = [], today, days = 56) {
  const from = shift(today, -days)
  const mins = workouts.filter(w => w.date >= from && w.date < today && w.post_dinner_walk && w.post_dinner_walk_minutes > 0).map(w => w.post_dinner_walk_minutes)
  return mins.length >= 3 ? Math.round(med(mins)) : 15
}

/**
 * What the person's own days already hint: the outcome on days the habit was met against days it was not,
 * over the last 56 days. Needs MIN_SIDE days on each side. `gap` is in the outcome's own unit.
 */
export function observedGap(key, raw, today, plan, aside = new Set(), days = 56) {
  const kind = KINDS[key], L = lookups(raw)
  const exp = { key, cutoffMin: plan.cutoffMin }
  const a = [], b = []
  for (const d of lastDays(today, days, aside)) {
    if (aside.has(shift(d, 1))) continue
    const done = kind.habit(L, d, exp), out = kind.outcome(L, d, today)
    if (done == null || out == null) continue
    ;(done ? a : b).push(out)
  }
  if (a.length < MIN_SIDE || b.length < MIN_SIDE) return { a: a.length, b: b.length, gap: null }
  return { a: a.length, b: b.length, gap: mean(a) - mean(b) }
}

/** The outcome for each of the last `days` days, oldest first, with gaps where it is missing */
export function outcomeSeries(key, raw, today, aside = new Set(), days = 28) {
  const kind = KINDS[key], L = lookups(raw)
  return lastDays(today, days).map(d => (aside.has(d) || aside.has(shift(d, 1)) ? null : kind.outcome(L, d, today)))
}

const lag1 = (xs) => {
  const v = xs.filter(x => x != null)
  if (v.length < 8) return 0
  const m = mean(v); let n = 0, den = 0
  for (let i = 0; i < xs.length; i++) { if (xs[i] == null) continue; den += (xs[i] - m) ** 2; if (i && xs[i - 1] != null) n += (xs[i] - m) * (xs[i - 1] - m) }
  return den ? n / den : 0
}

/**
 * The smallest difference a 14-pair test would catch for this person, on paper and as it will really be
 * (the two kinds of day differ by the done rate minus how often the person already reaches the cutoff).
 * Labelled against the smallest difference worth calling a difference.
 */
export function previewFor(key, series, reach = 0, adherence = ADHERENCE) {
  const kind = KINDS[key]
  const v = series.filter(x => x != null)
  if (v.length < 10) return null
  const rho = Math.max(0, Math.min(lag1(series), 0.9))
  const spread = sd(v)
  const paired = spread * Math.sqrt(2 * (1 - rho))
  const onPaper = 2.8 * paired / Math.sqrt(PAIRS_NEEDED)
  const contrast = Math.max(0.2, adherence - reach)
  const expected = onPaper / contrast
  const ratio = expected / kind.useful
  return { spread, rho, onPaper, expected, contrast, ratio, label: ratio <= 2 ? 'likely' : ratio <= 4 ? 'possible' : 'unlikely' }
}

/** Everything the planning sheet and the reminders need for one test, from the person's own logs */
export function planFor(key, raw, today, aside = new Set()) {
  const L = lookups(raw)
  const days = lastDays(today, 28, aside)
  const plan = { key, cutoffMin: null, hits: null, n: null, usualMin: null, reach: 0 }
  let usualDinnerMin = null, usualBedMin = null
  const dinners = days.map(d => L.dinnerMin(d)).filter(v => v != null)
  const beds = days.map(d => L.bedMin(d)).filter(v => v != null)
  if (dinners.length >= MIN_DAYS) usualDinnerMin = Math.round(med(dinners))
  if (beds.length >= MIN_DAYS) usualBedMin = Math.round(med(beds))
  plan.usualDinnerMin = usualDinnerMin; plan.usualBedMin = usualBedMin

  if (key === 'early_dinner') {
    const c = cutoffFrom(dinners, 17 * 60 + 30)
    if (c) Object.assign(plan, c, { reach: c.hits / c.n })
  } else if (key === 'early_night') {
    const c = cutoffFrom(beds, 21 * 60 + 30)
    if (c) Object.assign(plan, c, { reach: c.hits / c.n })
  } else {
    const walked = days.filter(d => L.hasWorkout(d))
    plan.n = walked.length
    plan.hits = walked.filter(d => L.walk(d)).length
    plan.reach = walked.length ? plan.hits / walked.length : 0
    plan.walkMinutes = walkMinutesFrom(raw.workouts, today)
    plan.walkFromMin = (usualDinnerMin ?? 20 * 60) + 30
    plan.walkUntilMin = usualBedMin != null ? usualBedMin - 60 : 23 * 60
  }
  const anchor = plan.cutoffMin ?? plan.walkFromMin ?? 21 * 60
  plan.headsUpMin = headsUpFrom(logMoments(raw, today), anchor)
  plan.gap = plan.cutoffMin != null || key === 'dinner_walk' ? observedGap(key, raw, today, plan, aside) : { a: 0, b: 0, gap: null }
  plan.preview = previewFor(key, outcomeSeries(key, raw, today, aside), plan.reach)
  // A gap under half the smallest difference worth calling one is noise: it gives a test no lead over the others
  plan.signal = plan.gap.gap != null && plan.preview && Math.abs(plan.gap.gap) >= KINDS[key].useful * 0.5 ? Math.abs(plan.gap.gap) / plan.preview.expected : 0
  return plan
}

/**
 * The offers with their plans, ranked by signal: the gap the person's own days already show, in units of
 * the smallest difference four weeks could show them. Tests with no pattern are ordered by how likely they are to show a result, then by a fixed order.
 * `tie` says the top two are within 15% of each other, which is when a small AI choice may break it.
 */
export function planOffers({ now = new Date(), aside = new Set(), ...rest }) {
  const today = ymd(now)
  const offers = offersFor({ now, ...rest })
  const raw = { diets: rest.diets, workouts: rest.workouts, sleeps: rest.sleeps, weights: rest.weights, nudges: rest.nudges }
  const planned = offers.map(o => {
    if (o.status === 'hidden') return o
    const plan = planFor(o.key, raw, today, aside)
    return { ...o, plan, cutoffMin: plan.cutoffMin ?? o.cutoffMin ?? null }
  })
  // By signal, then by how likely four weeks are to show a result for this person, then by the fixed order
  const LABEL_RANK = { likely: 0, possible: 1, unlikely: 2 }
  const rankOf = (o) => LABEL_RANK[o.plan.preview?.label] ?? 3
  const live = planned.filter(o => o.plan).sort((a, b) => (b.plan.signal - a.plan.signal) || (rankOf(a) - rankOf(b)) || (KIND_KEYS.indexOf(a.key) - KIND_KEYS.indexOf(b.key)))
  const rest2 = planned.filter(o => !o.plan)
  const tie = live.length > 1 && live[0].plan.signal > 0 && live[1].plan.signal >= live[0].plan.signal * 0.85
  return { offers: [...live, ...rest2], tie, today }
}

// ── Words for the sheet ──────────────────────────────────────────────────────
const sizeWords = (key, v) => {
  const kind = KINDS[key], a = Math.abs(v)
  if (kind.unit === 'steps') return `${(Math.round(a / 50) * 50).toLocaleString()} steps`
  const mins = kind.unit === 'h' ? a * 60 : a
  const r = mins < 10 ? Math.round(mins) : Math.round(mins / 5) * 5
  return r >= 60 ? `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}` : `${r} min`
}

/** The four numbered reasons, each only when there is something true to say */
export function reasonLines(key, plan) {
  const kind = KINDS[key], out = {}
  if (plan.gap?.gap != null) {
    const g = plan.gap.gap
    const side = key === 'early_dinner' ? `After dinners by ${fmtClock(plan.cutoffMin)}` : key === 'early_night' ? `After nights asleep by ${fmtClock(plan.cutoffMin % 1440)}` : 'On days you walked after dinner'
    const noun = key === 'early_dinner' ? (g >= 0 ? 'longer' : 'less') : key === 'early_night' ? (g >= 0 ? 'more steps' : 'fewer steps') : (g <= 0 ? 'earlier to bed' : 'later to bed')
    // A gap smaller than half the smallest difference worth calling a difference is not worth a number
    const tiny = Math.abs(g) < kind.useful * 0.5
    out.pattern = tiny
      ? `${side} your ${key === 'early_dinner' ? 'sleep' : key === 'early_night' ? 'steps the next day' : 'bedtime'} was about the same (${plan.gap.a} ${key === 'dinner_walk' ? 'walk days' : 'days'} against ${plan.gap.b}). Nothing in your logs hints at a difference yet, which is a fair reason to test it.`
      : key === 'early_night'
      ? `${side} you walked about ${sizeWords(key, g)} ${g >= 0 ? 'more' : 'fewer'} the next day (${plan.gap.a} days against ${plan.gap.b}). A pattern in your logs, not proof. This tests it.`
      : `${side} you ${key === 'early_dinner' ? `slept about ${sizeWords(key, g)} ${noun}` : `went to bed about ${sizeWords(key, g)} ${noun}`} (${plan.gap.a} ${key === 'dinner_walk' ? 'walk days' : 'days'} against ${plan.gap.b}). A pattern in your logs, not proof. This tests it.`
  } else if (key === 'dinner_walk' && plan.gap?.a < MIN_SIDE) {
    out.pattern = `You have walked after dinner on ${plan.hits ?? 0} of your last ${plan.n ?? 0} logged days, so there is not enough to compare yet.`
  }
  if (plan.cutoffMin != null) {
    out.time = `${key === 'early_dinner' ? 'Dinner by' : 'Asleep by'} ${fmtClock(plan.cutoffMin % 1440)}. You have managed it on ${plan.hits} of ${plan.n} ${key === 'early_dinner' ? 'days' : 'nights'}, so it is reachable.`
  } else if (key === 'dinner_walk') {
    out.time = `About ${plan.walkMinutes} minutes, between ${fmtClock(plan.walkFromMin)} and ${fmtClock(plan.walkUntilMin % 1440)}.`
  }
  if (plan.preview) {
    const p = plan.preview
    const label = p.label === 'likely' ? 'Likely to show a result.' : p.label === 'possible' ? 'Possible, but a smaller change would probably be missed.' : 'Unlikely to show anything for you.'
    out.preview = `Your ${kind.unit === 'h' ? 'nights' : kind.unit === 'steps' ? 'days' : 'bedtimes'} vary by about ${sizeWords(key, p.spread)}${plan.reach ? `, and you already reach that time on about ${Math.round(plan.reach * 100)}% of days` : ''}, so four weeks can show a difference of about ${sizeWords(key, p.expected)} or more. ${label}`
  }
  const h = fmtClock(plan.headsUpMin)
  out.reminders = `A heads-up at ${h}, when you usually use the app, and a last call before the cutoff only if you have not started.`
  return out
}
