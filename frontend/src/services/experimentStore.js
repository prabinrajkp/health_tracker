// Reads the logs for experiments and keeps the running test and the lab book in config.
// The maths is in experiments.js. Two keys, both backed up with everything else in config:
//   experiment          the running test: { v, key, seed, cutoffMin, guess, start, startedAt }
//   experiment_history  the lab book, newest first, the last 12
import db from './db'
import { toSickSet } from './sickDays'
import {
  ymd, shift, KINDS, parseExperiment, newExperiment, offersFor, evaluate, stopEarly, todayView, PAIRS_NEEDED,
} from './experiments'

export const EXPERIMENT_KEY = 'experiment'
export const HISTORY_KEY = 'experiment_history'
export const HISTORY_MAX = 12

const READ_DAYS = 60          // the longest a test reaches back: 34 days of schedule plus the offer's 14

const put = (key, value) => db.tracker_config.put({ key, value, description: key, updated_at: new Date().toISOString() })
const configMap = async () => Object.fromEntries((await db.tracker_config.toArray()).map(r => [r.key, r.value]))
const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

// `since` reaches back to the start of a test opened late, so no pair is lost to a short read
export async function readLogs(now = new Date(), { days = READ_DAYS, since = null } = {}) {
  const to = ymd(now)
  const floor = shift(to, -days)
  const from = since && since < floor ? since : floor
  const between = (t) => db[t].where('date').between(from, to, true, true).toArray()
  const [diets, workouts, sleeps, sick] = await Promise.all([between('diet_logs'), between('workout_logs'), between('sleep_logs'), db.sick_days.toArray()])
  return { diets, workouts, sleeps, sick, aside: toSickSet(sick) }
}

export const readHistory = (config) => parseList(config[HISTORY_KEY])

/**
 * Everything the screens need in one read:
 *   offers       what could be started (when nothing is running)
 *   running      the stored test, its progress and today's draw
 *   ready        true once the result can be read
 *   result       the ending, when ready (always recomputed from the logs, so it is never stale)
 *   history      the lab book
 */
export async function getExperimentState(now = new Date()) {
  const config = await configMap()
  const today = ymd(now)
  const exp = parseExperiment(config[EXPERIMENT_KEY])
  const history = readHistory(config)
  const raw = await readLogs(now, { since: exp?.start })
  if (!exp) return { exp: null, offers: offersFor({ config, ...raw, history, now }), history, today }
  const ev = evaluate(exp, raw, today, raw.aside)
  return {
    exp, history, today, progress: ev.progress, states: ev.states, ready: ev.progress.ready, result: ev.result,
    today_view: todayView(exp, raw, today), offers: [],
  }
}

/** Just what Today needs: the day's draw for a running test, or null. Cheap when nothing is running. */
export async function getExperimentToday(now = new Date()) {
  const row = await db.tracker_config.get(EXPERIMENT_KEY)
  const exp = row ? parseExperiment(row.value) : null
  if (!exp) return null
  const today = ymd(now)
  const raw = await readLogs(now, { days: 3 })
  const view = todayView(exp, raw, today)
  return view ? { ...view, exp } : null
}

/** True when a running test has a result waiting, for the Today question. */
export async function readyExperiment(now = new Date()) {
  const row = await db.tracker_config.get(EXPERIMENT_KEY)
  const exp = row ? parseExperiment(row.value) : null
  if (!exp) return null
  const today = ymd(now)
  if (today < shift(exp.start, 2 * PAIRS_NEEDED)) return null      // cannot be ready sooner: skip the log read
  const ev = evaluate(exp, await readLogs(now, { since: exp.start }), today, toSickSet(await db.sick_days.toArray()))
  return ev.progress.ready ? { exp, result: ev.result } : null
}

export async function startExperiment({ key, guess = null, now = new Date() }) {
  if (!KINDS[key]) throw new Error('Unknown experiment')
  const config = await configMap()
  if (parseExperiment(config[EXPERIMENT_KEY])) throw new Error('One experiment at a time')
  const raw = await readLogs(now)
  const offer = offersFor({ config, ...raw, history: readHistory(config), now }).find(o => o.key === key)
  if (!offer || offer.status !== 'ready') throw new Error(offer?.why || 'Not available yet')
  const exp = newExperiment({ key, cutoffMin: offer.cutoffMin ?? null, guess, now })
  await put(EXPERIMENT_KEY, JSON.stringify(exp))
  return exp
}

// Moves a running test into the lab book. `result` is the ending at the moment of the decision.
async function closeOut(exp, result, decision, now) {
  const config = await configMap()
  const entry = {
    key: exp.key, start: exp.start, end: ymd(now), cutoffMin: exp.cutoffMin ?? null, guess: exp.guess ?? null,
    ending: result?.ending || 'not_tested', reason: result?.reason || null, decision,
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
