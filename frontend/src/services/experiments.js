// Personal experiments: coin-flip days. See docs/personal_experiments_plan.md.
//
// Four weeks are split into pairs of days. A seeded coin decides which day of each pair is the
// habit day and which is a normal day, so drift, a bad week or a season lands on both alike.
// The result compares the two kinds of day inside each pair, by the coin and not by what was
// done (intention to treat). Everything here is pure: the same inputs give the same answer.
import { format, addDays, parseISO } from 'date-fns'
import { believableHours, isImplausibleNight } from './sleepGuard'
import { asNight, toMin, usualDinner, sleepWindowBefore, dinnerStartOf } from './personalTargets'
import { fmtClock } from './nudgeTime'
import { isMinor } from './dietetics'

export const PAIRS_NEEDED = 14   // pairs the result is made of
export const PAIRS_TOTAL  = 17   // drawn at the start: 3 spare for pairs lost to sick days
export const MIN_PAIRS    = 8     // fewer than 6 cannot reach p < 0.05; 8 leaves some room
export const MIN_HABIT_RATE = 0.6 // the habit was done on this share of habit days
export const MIN_GAP        = 0.3 // and this much more often than on normal days
export const REST_DAYS      = 3   // quiet days after a sick day or a finished test
export const MAX_AWAY       = 3   // pairs a person may set aside ahead: the spares

export const ymd = (d) => format(d, 'yyyy-MM-dd')
// "Dinner by 9:15 PM" in the middle of a sentence: only the first letter changes
export const lcFirst = (t) => (t ? t.charAt(0).toLowerCase() + t.slice(1) : t)
export const shift = (date, n) => ymd(addDays(parseISO(date), n))

// ── The coin ─────────────────────────────────────────────────────────────────
// mulberry32: small, seedable, and the same on every phone
export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 17 pairs from day `start`. habit is 0 or 1: which of the pair's two days is the habit day. */
export function makeSchedule(seed, start, total = PAIRS_TOTAL) {
  const r = rng(seed)
  return Array.from({ length: total }, (_, i) => {
    const days = [shift(start, 2 * i), shift(start, 2 * i + 1)]
    const habit = r() < 0.5 ? 0 : 1
    return { i, days, habit, habitDay: days[habit], normalDay: days[1 - habit] }
  })
}

export const lastDay = (exp) => shift(exp.start, 2 * PAIRS_TOTAL - 1)

/** 'habit', 'normal' or null (before the start, or after the last drawn day) */
export function roleOn(exp, date) {
  if (!exp || date < exp.start || date > lastDay(exp)) return null
  const pair = makeSchedule(exp.seed, exp.start).find(p => p.days.includes(date))
  return pair ? (pair.habitDay === date ? 'habit' : 'normal') : null
}

// ── What each experiment is ──────────────────────────────────────────────────
// `better` is +1 when a larger outcome is better and -1 when a smaller one is (an earlier bedtime).
// `useful` is the smallest difference worth calling a difference, in the outcome's own unit.
export const KINDS = {
  early_dinner: {
    title: 'Earlier dinner', unit: 'h', better: 1, useful: 20 / 60, patternId: 'dinner_sleep',
    question: 'Does an earlier dinner change how long you sleep?',
    outcomeText: 'how long you sleep that night',
    guesses: [['better', 'More sleep'], ['same', 'About the same'], ['worse', 'Less sleep']],
    habit: (L, D, exp) => { const m = L.dinnerMin(D); return m == null ? null : m <= exp.cutoffMin },
    outcome: (L, D) => L.sleepHours(shift(D, 1)),
  },
  dinner_walk: {
    title: 'A walk after dinner', unit: 'min', better: -1, useful: 30, patternId: 'walk_bed',
    question: 'Does a walk after dinner change when you go to bed?',
    outcomeText: 'when you go to bed that night',
    guesses: [['better', 'Earlier to bed'], ['same', 'About the same'], ['worse', 'Later to bed']],
    habit: (L, D) => (L.hasWorkout(D) ? L.walk(D) : null),
    outcome: (L, D) => L.bedMin(shift(D, 1)),
  },
  early_night: {
    title: 'An earlier night', unit: 'steps', better: 1, useful: 1000, patternId: 'bed_steps',
    question: 'Does an earlier night change how much you walk the next day?',
    outcomeText: 'your steps the next day',
    guesses: [['better', 'More steps'], ['same', 'About the same'], ['worse', 'Fewer steps']],
    habit: (L, D, exp) => { const m = L.bedMin(shift(D, 1)); return m == null ? null : m <= exp.cutoffMin },
    outcome: (L, D, today) => { const o = shift(D, 1); return o < today ? L.steps(o) : null },
  },
}

export const KIND_KEYS = Object.keys(KINDS)

// What the habit day asks, in the app's own words
export function habitText(key, cutoffMin) {
  if (key === 'early_dinner') return `Dinner by ${fmtClock(cutoffMin)}`
  if (key === 'early_night') return `Asleep by ${fmtClock(cutoffMin % 1440)}`
  return 'A walk after dinner'
}
export const normalText = (key) => (key === 'early_dinner' ? 'Eat dinner when you usually do' : key === 'early_night' ? 'Go to bed when you usually do' : 'No walk needed')

// ── Reading the logs ─────────────────────────────────────────────────────────
// raw: { diets, workouts, sleeps } as stored. A night is stored under the day it ends on, so the
// sleep row dated D + 1 holds the night that follows day D.
export function lookups(raw = {}) {
  const by = (rows) => Object.fromEntries((rows || []).map(r => [r.date, r]))
  const diets = by(raw.diets), workouts = by(raw.workouts), sleeps = by(raw.sleeps)
  const night = (d) => { const s = sleeps[d]; return s && !isImplausibleNight(s) ? s : null }
  return {
    // The start of dinner, as the scoring and the usual-dinner figure read it, not the last thing added
    dinnerMin: (d) => { const m = toMin(dinnerStartOf(diets[d])); return m == null ? null : asNight(m) },
    hasWorkout: (d) => !!workouts[d],
    walk: (d) => !!workouts[d]?.post_dinner_walk,
    steps: (d) => (workouts[d]?.steps > 0 ? workouts[d].steps : null),
    bedMin: (d) => { const s = night(d); const m = s?.sleep_time ? toMin(s.sleep_time) : null; return m == null ? null : asNight(m) },
    sleepHours: (d) => { const h = night(d) ? believableHours(night(d).sleep_hours) : 0; return h > 0 ? h : null },
  }
}

// ── The pairs ────────────────────────────────────────────────────────────────
/**
 * Where each pair stands as of `today`: pending (an outcome is still to come), lost (a day was set
 * aside or an outcome is missing) or usable. Steps for a day are complete only once it has ended.
 */
export function pairStates(exp, raw, today, aside = new Set()) {
  const kind = KINDS[exp.key]
  const L = lookups(raw)
  const asideAll = new Set([...aside, ...(exp.away || [])])
  return makeSchedule(exp.seed, exp.start).map(p => {
    const [a, b] = p.days
    const lastOutcome = shift(b, 1)
    const stepsKind = exp.key === 'early_night'
    if (stepsKind ? lastOutcome >= today : lastOutcome > today) return { ...p, state: 'pending' }
    const touched = [a, b, shift(a, 1), shift(b, 1)]
    if (touched.some(d => asideAll.has(d))) return { ...p, state: 'lost', why: 'aside' }
    const habit = kind.outcome(L, p.habitDay, today), normal = kind.outcome(L, p.normalDay, today)
    // The night that ends today may simply not be logged yet
    if (habit == null || normal == null) return { ...p, state: lastOutcome === today && !stepsKind ? 'pending' : 'lost', why: 'missing' }
    return {
      ...p, state: 'usable', habit, normal,
      habitDone: kind.habit(L, p.habitDay, exp), normalDone: kind.habit(L, p.normalDay, exp),
    }
  })
}

export function progressOf(states) {
  const usable = states.filter(p => p.state === 'usable').length
  const lost = states.filter(p => p.state === 'lost').length
  const pending = states.filter(p => p.state === 'pending').length
  return { usable, lost, pending, total: states.length, needed: PAIRS_NEEDED, ready: usable >= PAIRS_NEEDED || pending === 0 }
}

// ── The test ─────────────────────────────────────────────────────────────────
const sum = (a) => a.reduce((s, v) => s + v, 0)
const mean = (a) => (a.length ? sum(a) / a.length : null)
export function sd(a) {
  if (a.length < 2) return null
  const m = mean(a)
  return Math.sqrt(sum(a.map(v => (v - m) ** 2)) / (a.length - 1))
}

// t(0.975) by degrees of freedom. A paired test on 8 to 16 pairs uses 7 to 15.
const T975 = [0, 12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228, 2.201, 2.179, 2.160, 2.145, 2.131, 2.120]
export const tCritical = (df) => T975[Math.min(Math.max(df, 1), T975.length - 1)]

/** Exact two-sided sign-flip test on the paired differences: every way of flipping each sign. */
export function signFlipP(d) {
  const n = d.length
  if (!n) return 1
  const obs = Math.abs(sum(d))
  const eps = 1e-9 * (1 + obs)
  let count = 0
  const N = 2 ** n
  for (let m = 0; m < N; m++) {
    let s = 0
    for (let i = 0; i < n; i++) s += (m >> i) & 1 ? -d[i] : d[i]
    if (Math.abs(s) >= obs - eps) count++
  }
  return count / N
}

/**
 * The ending for a set of usable pairs. `usable` are in date order; only the first PAIRS_NEEDED count.
 * Endings: 'clear' (either direction), 'none' (nothing clear) or 'not_tested' with a reason.
 */
export function analysePairs(usable, key) {
  const kind = KINDS[key]
  const pairs = usable.slice(0, PAIRS_NEEDED)
  const n = pairs.length
  const known = (f) => pairs.map(f).filter(v => v != null)
  const hd = known(p => p.habitDone), nd = known(p => p.normalDone)
  const habitRate = hd.length ? hd.filter(Boolean).length / hd.length : null
  const normalRate = nd.length ? nd.filter(Boolean).length / nd.length : null
  const base = { key, n, habitRate, normalRate, habitKnown: hd.length, normalKnown: nd.length, unit: kind.unit, useful: kind.useful, better: kind.better }

  if (n < MIN_PAIRS) return { ...base, ending: 'not_tested', reason: 'few_pairs' }
  if (hd.length < MIN_PAIRS || habitRate < MIN_HABIT_RATE) return { ...base, ending: 'not_tested', reason: 'few_done' }
  if (normalRate != null && habitRate - normalRate < MIN_GAP) return { ...base, ending: 'not_tested', reason: 'alike' }

  const d = pairs.map(p => p.habit - p.normal)
  const m = mean(d), s = sd(d)
  const half = tCritical(n - 1) * s / Math.sqrt(n)
  const ci = [m - half, m + half]
  const p = signFlipP(d)
  const clear = p < 0.05 && (ci[0] > 0 || ci[1] < 0) && Math.abs(m) >= kind.useful
  // Signed so that plus is the better direction, whatever the unit
  const gain = m * kind.better
  return {
    ...base, ending: clear ? 'clear' : 'none', direction: gain > 0 ? 'better' : gain < 0 ? 'worse' : 'none',
    meanHabit: mean(pairs.map(x => x.habit)), meanNormal: mean(pairs.map(x => x.normal)),
    diff: m, ci, p, detectableOnPaper: 2.8 * s / Math.sqrt(n),
    // Larger when the habit was not done on every habit day, or was also done on normal days
    detectable: (2.8 * s / Math.sqrt(n)) / Math.max(0.2, (habitRate ?? 1) - (normalRate ?? 0)),
    // The better end of the likely range: the most a gain could plausibly be
    ceiling: kind.better > 0 ? ci[1] : -ci[0],
    pairs: pairs.map(x => ({ habitDay: x.habitDay, normalDay: x.normalDay, habit: x.habit, normal: x.normal, habitDone: x.habitDone })),
  }
}

/** Everything about a running or finished test, as of `today` */
export function evaluate(exp, raw, today, aside = new Set()) {
  const states = pairStates(exp, raw, today, aside)
  const progress = progressOf(states)
  const usable = states.filter(p => p.state === 'usable')
  return { states, progress, result: progress.ready ? analysePairs(usable, exp.key) : null, usable }
}

/** Early stop: a result only if at least MIN_PAIRS pairs are in. */
export function stopEarly(exp, raw, today, aside = new Set()) {
  const { usable } = evaluate(exp, raw, today, aside)
  return usable.length >= MIN_PAIRS ? analysePairs(usable, exp.key) : { key: exp.key, ending: 'not_tested', reason: 'stopped', n: usable.length }
}

// ── Offers ───────────────────────────────────────────────────────────────────
const floorQuarter = (m) => Math.floor(m / 15) * 15
const lastDays = (rows, today, n) => (rows || []).filter(r => r.date < today && r.date >= shift(today, -n))

/**
 * What can be offered today. Each entry is { key, status: 'ready' | 'locked' | 'hidden', cutoffMin, why }.
 * Locked ones say what unlocks them; hidden ones do not apply to this person.
 */
export function offersFor({ config = {}, diets = [], workouts = [], sleeps = [], sick = [], history = [], now = new Date() }) {
  const today = ymd(now)
  const minor = isMinor(config), calHidden = config.hide_calories === 'true'
  const nights = lastDays(sleeps, today, 14).filter(s => s.sleep_time && !isImplausibleNight(s))
  const stepDays = lastDays(workouts, today, 14).filter(w => w.steps > 0)
  const wo = lastDays(workouts, today, 14)
  const dinners = lastDays(diets, today, 14).filter(d => dinnerStartOf(d))

  // A pause after feeling unwell, and after the last test
  const asideRecently = sick.some(s => s.date >= shift(today, -REST_DAYS) && s.date <= today)
  const lastEnd = history[0]?.end
  const resting = lastEnd && lastEnd >= shift(today, -REST_DAYS)
  const pause = asideRecently ? 'Not until you feel better, plus a few days' : resting ? 'A few quiet days after the last one' : null
  const gate = (why) => ({ status: why ? 'locked' : 'ready', why })
  const more = (have, need, noun) => (have >= need ? null : `Log ${need - have} more ${noun}${need - have === 1 ? '' : 's'}`)

  const out = []

  // 1. Earlier dinner
  {
    const usual = usualDinner(diets, today, 14)
    const cutoff = usual != null ? floorQuarter(usual - 45) : null
    if (minor || calHidden || (cutoff != null && cutoff < 17 * 60 + 30)) out.push({ key: 'early_dinner', status: 'hidden' })
    else out.push({ key: 'early_dinner', cutoffMin: cutoff, usualMin: usual, ...gate(pause || more(dinners.length, 4, 'dinner') || more(nights.length, 7, 'night of sleep')) })
  }
  // 2. A walk after dinner
  {
    const walked = wo.filter(w => w.post_dinner_walk).length
    const already = wo.length >= 7 && walked >= wo.length / 2
    if (already) out.push({ key: 'dinner_walk', status: 'hidden' })
    else out.push({ key: 'dinner_walk', ...gate(pause || more(wo.length, 7, 'day of exercise or steps') || more(nights.length, 7, 'night of sleep')) })
  }
  // 3. An earlier night
  {
    const win = sleepWindowBefore(today, sleeps)
    const cutoff = win ? floorQuarter(win.bedMin - 45) : null
    if (cutoff != null && cutoff < 21 * 60 + 30) out.push({ key: 'early_night', status: 'hidden' })
    else out.push({ key: 'early_night', cutoffMin: cutoff, usualMin: win ? win.bedMin : null, ...gate(pause || more(nights.length, 7, 'night of sleep') || more(stepDays.length, 7, 'day of steps') || (win ? null : 'Log a few more nights of sleep')) })
  }
  return out
}

// ── Starting and the day's view ──────────────────────────────────────────────
/** The stored description of a running test. The day after `now` is day 1. */
export function newExperiment({ key, cutoffMin = null, guess = null, plan = null, now = new Date(), seed = Math.floor(Math.random() * 2 ** 31) }) {
  return { v: 2, key, seed, cutoffMin, guess, plan, start: shift(ymd(now), 1), startedAt: now.toISOString(), away: [], declined: [], reminders: true, popup: true }
}

export function parseExperiment(raw) {
  try {
    const e = typeof raw === 'string' ? JSON.parse(raw || 'null') : raw
    return e && KINDS[e.key] && e.seed != null && e.start ? e : null
  } catch { return null }
}

/**
 * What today asks of a person who is running a test. null when it is not their test day.
 * `nowMin` is the time of day in minutes (to say how long is left); `timerStartMs` is a sleep timer started
 * tonight, which is how an earlier night is seen before the morning log exists.
 */
export function todayView(exp, raw, today, nowMin = null, timerStartMs = null) {
  const role = roleOn(exp, today)
  if (!role) return null
  const kind = KINDS[exp.key]
  const L = lookups(raw)
  const habit = role === 'habit'
  let done = habit ? kind.habit(L, today, exp) : null
  if (habit && exp.key === 'early_night' && done == null && timerStartMs) {
    const t = new Date(timerStartMs), m = t.getHours() * 60 + t.getMinutes()
    done = asNight(m) <= exp.cutoffMin
  }
  const plan = exp.plan || {}
  let phase = null, left = null
  if (habit) {
    if (done) phase = 'done'
    else if (exp.key === 'dinner_walk') phase = nowMin != null && plan.walkUntilMin != null && nowMin > plan.walkUntilMin ? 'past' : 'open'
    else if (nowMin != null && exp.cutoffMin != null) {
      const cur = exp.key === 'early_night' && nowMin < 12 * 60 ? nowMin + 1440 : nowMin
      left = exp.cutoffMin - cur
      phase = left < 0 ? 'past' : 'open'
    } else phase = 'open'
  }
  return {
    role, key: exp.key, done, phase, left, declined: (exp.declined || []).includes(today),
    cutoffMin: exp.cutoffMin ?? null, plan,
    text: habit ? habitText(exp.key, exp.cutoffMin) : normalText(exp.key),
    // Dinner and walk happen this evening; the night is read tomorrow
    openTarget: exp.key === 'early_dinner' ? 'dinner' : exp.key === 'dinner_walk' ? 'move' : 'sleep',
  }
}

// ── Reminders: a heads-up for planning and a last call for doing ───────────────
const sentenceTime = (m) => fmtClock(((m % 1440) + 1440) % 1440)

/**
 * The reminders for a date, in time order. Habit days only, and none once the person said "not today" or
 * switched reminders off. `plan` (stored with the test) carries the hour from the person's own history.
 * Each has { kind, pref, window, title, body, route, facts?, action? }. `action` is a button that writes to the logs.
 */
export function habitReminders(exp, date) {
  if (!exp || exp.reminders === false || roleOn(exp, date) !== 'habit' || (exp.declined || []).includes(date)) return []
  const p = exp.plan || {}
  const habit = habitText(exp.key, exp.cutoffMin)
  let last, headsBody, facts = {}
  if (exp.key === 'early_dinner') {
    last = { pref: exp.cutoffMin - 55, title: habit, body: '55 minutes to go.', lateMin: exp.cutoffMin - 5, route: '/?experiment=1', action: { type: 'exp_dinner', title: 'Starting dinner now' } }
    headsBody = `${habit}.${p.hits != null ? ` You have eaten by then on ${p.hits} of your last ${p.n} days, so it is within reach.` : ''}`
  } else if (exp.key === 'early_night') {
    last = { pref: exp.cutoffMin - 45, title: habit, body: '45 minutes to go.', lateMin: exp.cutoffMin - 5, route: '/?experiment=1', action: { type: 'sleep_start', title: 'Start sleep timer' } }
    headsBody = `${habit}.${p.hits != null ? ` You have managed it on ${p.hits} of your last ${p.n} nights.` : ''}`
  } else {
    const minutes = p.walkMinutes || 15
    const after = (p.usualDinnerMin ?? 20 * 60) + 60
    const until = p.walkUntilMin ?? 22 * 60
    last = { pref: Math.min(after, until - 30), title: 'Time for your walk', body: `${minutes} minutes after dinner is enough.`, lateMin: until, route: '/?experiment=1', action: { type: 'exp_walk', title: `I walked ${minutes} min`, minutes } }
    headsBody = `A walk after dinner today. About ${minutes} minutes is enough.`
  }
  if (p.hits != null) facts = { cutoff_label: exp.cutoffMin != null ? sentenceTime(exp.cutoffMin) : '', hit_days: p.hits, window_days: p.n }
  const out = []
  const headsUp = p.headsUpMin ?? 13 * 60 + 30
  // A heads-up is for planning: it needs to come well before the last call
  if (headsUp <= last.pref - 90) {
    out.push({ kind: 'heads_up', pref: headsUp, window: [headsUp - 30, headsUp + 45], title: exp.key === 'early_dinner' ? 'Tonight is a habit day' : 'Today is a habit day', body: headsBody, route: '/?experiment=1', facts })
  }
  out.push({ kind: 'last_call', window: [last.pref - 15, last.pref + 10], ...last })
  return out
}

/** The morning the result can first be ready, if no pair is lost: the day after the 14th pair's outcome row */
export const readyDate = (exp) => shift(exp.start, 2 * PAIRS_NEEDED + 1)

// ── Time off ─────────────────────────────────────────────────────────────────
export const pairOf = (exp, date) => makeSchedule(exp.seed, exp.start).find(p => p.days.includes(date)) || null
const awayPairs = (exp) => new Set((exp.away || []).map(d => pairOf(exp, d)?.i).filter(i => i != null))
export const awayLeft = (exp) => Math.max(0, MAX_AWAY - awayPairs(exp).size)

/**
 * A date may be set aside only before its pair has started, so the choice cannot depend on the draw (the
 * draw of a day is seen only on the day). At most MAX_AWAY pairs, the spares.
 */
export function canSetAside(exp, date, today) {
  const pair = pairOf(exp, date)
  if (!pair) return { ok: false, why: 'outside' }
  if (pair.days[0] <= today) return { ok: false, why: 'started' }
  if (!awayPairs(exp).has(pair.i) && awayPairs(exp).size >= MAX_AWAY) return { ok: false, why: 'none_left' }
  return { ok: true }
}

// Stored as the pair's second day: a night is read from the sleep row of the next morning, so the first day of a
// pair would also cost the pair before it its last outcome. The second day costs only its own pair.
export function withAway(exp, date, today) {
  const can = canSetAside(exp, date, today)
  if (!can.ok) return null
  const pair = pairOf(exp, date)
  const away = new Set((exp.away || []).filter(d => pairOf(exp, d)?.i !== pair.i))
  away.add(pair.days[1])
  return { ...exp, away: [...away].sort() }
}
export const withoutAway = (exp, date) => {
  const pair = pairOf(exp, date)
  return { ...exp, away: (exp.away || []).filter(d => pairOf(exp, d)?.i !== pair?.i) }
}
/** "Not today": closes the day's reminders. It does not move the day: done is still read from the logs. */
export const withDeclined = (exp, date) => ({ ...exp, declined: [...new Set([...(exp.declined || []), date])] })

// ── When the sheet opens by itself ───────────────────────────────────────────
/**
 * Once a habit day, after the heads-up hour and before the day closes, never over another sheet, and only if
 * the person has not turned it off. A pure rule so it can be tested at any hour.
 */
export function shouldAutoOpen({ view, nowMin, exp, shownToday = false, sheetOpen = false }) {
  if (!view || view.role !== 'habit' || view.done || view.declined || view.phase === 'past') return false
  if (exp?.popup === false || shownToday || sheetOpen) return false
  const headsUp = exp?.plan?.headsUpMin ?? 13 * 60 + 30
  return nowMin >= headsUp - 30
}

// ── Words for a number ───────────────────────────────────────────────────────
export function fmtValue(unit, v) {
  if (v == null) return '–'
  if (unit === 'h') return `${(Math.round(v * 10) / 10).toFixed(1)} h`
  if (unit === 'steps') return `${Math.round(v).toLocaleString()} steps`
  return fmtClock(((Math.round(v) % 1440) + 1440) % 1440)
}

/** A size of difference: "18 minutes", "1,200 steps". Always positive. */
export function fmtSize(unit, v) {
  const a = Math.abs(v)
  if (unit === 'steps') return `${(Math.round(a / 50) * 50).toLocaleString()} steps`
  const mins = unit === 'h' ? a * 60 : a
  const r = mins < 10 ? Math.round(mins) : Math.round(mins / 5) * 5
  return r >= 60 ? `${Math.floor(r / 60)} h${r % 60 ? ` ${r % 60} min` : ''}` : `${r} min`
}
