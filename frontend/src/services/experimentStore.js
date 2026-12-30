// Reads the logs for experiments and keeps the running test and the lab book in config.
// The maths is in experiments.js, the plans from the person's own past in experimentPlan.js. Two keys,
// both backed up with everything else in config:
//   experiment          the running test: { v, key, seed, cutoffMin, guess, plan, start, away, declined, reminders, popup }
//   experiment_history  the lab book, newest first, the last 12
import db from './db'
import { toSickSet } from './sickDays'
import { getDiet, saveDiet, getWorkout, saveWorkout } from './localStore'
import { getSleepTimerStart, startSleepTimer, hhmm } from './sleepTimer'
import {
  ymd, shift, KINDS, parseExperiment, newExperiment, evaluate, stopEarly, todayView, PAIRS_NEEDED,
  withAway, withoutAway, withDeclined, canSetAside,
} from './experiments'
import { planOffers } from './experimentPlan'
import { tieBreak } from './experimentAi'
import { planOn } from './bodyGoal'

export const EXPERIMENT_KEY = 'experiment'
export const HISTORY_KEY = 'experiment_history'
export const HISTORY_MAX = 12

const READ_DAYS = 60          // the longest a test reaches back: 34 days of schedule plus the offer's 28
const DATE = /^\d{4}-\d{2}-\d{2}$/

const put = (key, value) => db.tracker_config.put({ key, value, description: key, updated_at: new Date().toISOString() })
const configMap = async () => Object.fromEntries((await db.tracker_config.toArray()).map(r => [r.key, r.value]))
const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

// `since` reaches back to the start of a test opened late, so no pair is lost to a short read
export async function readLogs(now = new Date(), { days = READ_DAYS, since = null } = {}) {
  const to = ymd(now)
  const floor = shift(to, -days)
  const from = since && since < floor ? since : floor
  const between = (t) => db[t].where('date').between(from, to, true, true).toArray()
  const [diets, workouts, sleeps, weights, sick, nudgeRows] = await Promise.all([
    between('diet_logs'), between('workout_logs'), between('sleep_logs'), between('weight_logs'),
    db.sick_days.toArray(), db.nudge_log.toArray().catch(() => []),
  ])
  return { diets, workouts, sleeps, weights, sick, nudges: nudgeRows.filter(n => n.date >= from), aside: toSickSet(sick) }
}

export const readHistory = (config) => parseList(config[HISTORY_KEY])

// What the reminders and the planning sheet need to remember about the plan
const slimPlan = (p) => ({
  headsUpMin: p.headsUpMin, hits: p.hits ?? null, n: p.n ?? null, usualDinnerMin: p.usualDinnerMin ?? null, usualBedMin: p.usualBedMin ?? null,
  walkMinutes: p.walkMinutes ?? null, walkFromMin: p.walkFromMin ?? null, walkUntilMin: p.walkUntilMin ?? null,
})

const minutesNow = (now) => now.getHours() * 60 + now.getMinutes()

/**
 * Everything the screens need in one read:
 *   offers       what could be started, ranked, each with its plan (when nothing is running)
 *   tie          the top two offers are close, which is when a small AI choice may break it
 *   exp, progress, states, ready, result, today_view   a running or finished test
 *   history      the lab book
 */
export async function getExperimentState(now = new Date()) {
  const config = await configMap()
  const today = ymd(now)
  const exp = parseExperiment(config[EXPERIMENT_KEY])
  const history = readHistory(config)
  const raw = await readLogs(now, { since: exp?.start })
  if (!exp) {
    const planned = planOffers({ config, ...raw, history, now })
    let { offers } = planned
    // Two tests nearly tied: a small, checked AI choice may put the other first. The rules' order stands otherwise.
    if (planned.tie) {
      const pick = await tieBreak(offers, { goal: planOn(config, today)?.goal, tried: history.length, now }).catch(() => null)
      if (pick && offers[1]?.key === pick.key) offers = [{ ...offers[1], aiReason: pick.reason }, offers[0], ...offers.slice(2)]
      else if (pick) offers = [{ ...offers[0], aiReason: pick.reason }, ...offers.slice(1)]
    }
    return { exp: null, offers, tie: planned.tie, history, today, config }
  }
  const ev = evaluate(exp, raw, today, raw.aside)
  return {
    exp, history, today, config, progress: ev.progress, states: ev.states, ready: ev.progress.ready, result: ev.result,
    today_view: todayView(exp, raw, today, minutesNow(now), getSleepTimerStart()), offers: [],
  }
}

/** The offers as they stand, whether or not a test is running: for "try another" after a result. */
export async function getOffers(now = new Date()) {
  const config = await configMap()
  const raw = await readLogs(now)
  return planOffers({ config, ...raw, history: readHistory(config), now }).offers
}

/** Just what Today needs: today's draw for a running test, or null. Cheap when nothing is running. */
export async function getExperimentToday(now = new Date()) {
  const row = await db.tracker_config.get(EXPERIMENT_KEY)
  const exp = row ? parseExperiment(row.value) : null
  if (!exp) return null
  const today = ymd(now)
  const raw = await readLogs(now, { days: 3 })
  const view = todayView(exp, raw, today, minutesNow(now), getSleepTimerStart())
  return view ? { ...view, exp } : null
}

/** True when a running test has a result waiting, for the Today question and strip. */
export async function readyExperiment(now = new Date()) {
  const row = await db.tracker_config.get(EXPERIMENT_KEY)
  const exp = row ? parseExperiment(row.value) : null
  if (!exp) return null
  const today = ymd(now)
  if (today < shift(exp.start, 2 * PAIRS_NEEDED)) return null      // cannot be ready sooner: skip the log read
  const ev = evaluate(exp, await readLogs(now, { since: exp.start }), today, toSickSet(await db.sick_days.toArray()))
  return ev.progress.ready ? { exp, result: ev.result } : null
}

/**
 * Whether Today should offer a test: nothing running, a month of logs, a pause since the last one, and at
 * least one test with a fair chance of showing something for this person.
 */
export async function experimentOffer(now = new Date()) {
  const config = await configMap()
  if (parseExperiment(config[EXPERIMENT_KEY])) return null
  const raw = await readLogs(now)
  const days = new Set([...raw.diets.map(d => d.date), ...raw.sleeps.map(s => s.date)])
  if (days.size < 28) return null
  const { offers } = planOffers({ config, ...raw, history: readHistory(config), now })
  const fair = offers.filter(o => o.status === 'ready' && o.plan?.preview && o.plan.preview.label !== 'unlikely')
  return fair.length ? { key: fair[0].key } : null
}

export async function startExperiment({ key, guess = null, now = new Date() }) {
  if (!KINDS[key]) throw new Error('Unknown experiment')
  const config = await configMap()
  if (parseExperiment(config[EXPERIMENT_KEY])) throw new Error('One experiment at a time')
  const raw = await readLogs(now)
  const { offers } = planOffers({ config, ...raw, history: readHistory(config), now })
  const offer = offers.find(o => o.key === key)
  if (!offer || offer.status !== 'ready') throw new Error(offer?.why || 'Not available yet')
  const exp = newExperiment({ key, cutoffMin: offer.cutoffMin ?? null, guess, plan: slimPlan(offer.plan), now })
  await put(EXPERIMENT_KEY, JSON.stringify(exp))
  return exp
}

async function changeExperiment(fn) {
  const row = await db.tracker_config.get(EXPERIMENT_KEY)
  const exp = row ? parseExperiment(row.value) : null
  if (!exp) return null
  const next = fn(exp)
  if (!next) return null
  await put(EXPERIMENT_KEY, JSON.stringify(next))
  return next
}

// ── Time off, and the switches ───────────────────────────────────────────────
/** "Not today": closes the day's reminders. Whether the habit was done is still read from the logs. */
export const declineToday = (now = new Date()) => changeExperiment(exp => withDeclined(exp, ymd(now)))
/** Set a date aside before its pair starts. Returns the new record, or null when it is not allowed. */
export const setAwayDate = (date, now = new Date()) => changeExperiment(exp => withAway(exp, date, ymd(now)))
export const clearAwayDate = (date) => changeExperiment(exp => withoutAway(exp, date))
export const setExperimentFlag = (name, on) => changeExperiment(exp => (name === 'reminders' || name === 'popup' ? { ...exp, [name]: !!on } : null))
export { canSetAside }

// ── One-tap actions: each writes to the logs by the path the app already uses ─────
/** Stamps the start of dinner. A time already saved for dinner is never overwritten. */
export async function stampDinner(at = Date.now(), date = null) {
  const day = date && DATE.test(date) ? date : ymd(new Date(at))
  const diet = (await getDiet(day)) || { meal_items: [], meal_times: {}, notes: '', date: day }
  const saved = diet.meal_times?.dinner || diet.dinner_time
  if (saved) return { already: true, time: saved }
  const time = hhmm(at)
  await saveDiet({ ...diet, date: day, meal_times: { ...(diet.meal_times || {}), dinner: time }, dinner_time: time, dinner_stamp: time })
  return { already: false, time }
}

const EMPTY_WORKOUT = { steps: 0, post_dinner_walk: false, post_dinner_walk_minutes: 0, exercise_done: false, exercise_type: '', exercise_duration_minutes: 0, exercise_intensity: 'normal', notes: '' }

/** Ticks the walk with its minutes on today's workout, keeping steps and exercise. */
export async function saveWalk({ minutes = 15, date = null, at = Date.now() } = {}) {
  const day = date && DATE.test(date) ? date : ymd(new Date(at))
  const w = (await getWorkout(day)) || { ...EMPTY_WORKOUT }
  await saveWorkout({ ...EMPTY_WORKOUT, ...w, date: day, post_dinner_walk: true, post_dinner_walk_minutes: Math.max(Number(w.post_dinner_walk_minutes) || 0, Math.round(minutes)) })
  return { minutes }
}

export const startTimerNow = () => startSleepTimer()

/** A button tapped on a notification while the app was closed: applied at the next open, with its own time. */
export async function applyExperimentItem(item) {
  const at = Number(item.at) || Date.now()
  if (item.type === 'exp_dinner') { await stampDinner(at, item.date); return true }
  if (item.type === 'exp_walk') { await saveWalk({ minutes: Number(item.minutes) || 15, date: item.date, at }); return true }
  return false
}

// ── Closing a test ───────────────────────────────────────────────────────────
// Moves a running test into the lab book. `result` is the ending at the moment of the decision.
async function closeOut(exp, result, decision, now) {
  const config = await configMap()
  const entry = {
    key: exp.key, start: exp.start, end: ymd(now), cutoffMin: exp.cutoffMin ?? null, guess: exp.guess ?? null,
    ending: result?.ending || 'not_tested', reason: result?.reason || null, decision,
    away: (exp.away || []).length,
    // The whole ending (unit, reason, pairs and all), so the lab book can draw it again
    result: result ? { ...result } : null,
  }
  await put(HISTORY_KEY, JSON.stringify([entry, ...readHistory(config)].slice(0, HISTORY_MAX)))
  await db.tracker_config.delete(EXPERIMENT_KEY)
  return entry
}

/** The person has seen the result: keep the habit or drop it. */
export async function decideExperiment(decision, now = new Date()) {
  const config = await configMap()
  const exp = parseExperiment(config[EXPERIMENT_KEY])
  if (!exp) return null
  const raw = await readLogs(now, { since: exp.start })
  const ev = evaluate(exp, raw, ymd(now), raw.aside)
  return closeOut(exp, ev.result, decision === 'keep' ? 'kept' : 'dropped', now)
}

/** Stop early. With 8 or more pairs in it still reads out; otherwise it is stopped with no result. */
export async function stopExperiment(now = new Date()) {
  const config = await configMap()
  const exp = parseExperiment(config[EXPERIMENT_KEY])
  if (!exp) return null
  const raw = await readLogs(now, { since: exp.start })
  return closeOut(exp, stopEarly(exp, raw, ymd(now), raw.aside), null, now)
}
