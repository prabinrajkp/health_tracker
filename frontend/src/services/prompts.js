// The questions Today may ask, one at a time. Several can be due at once (a new formula,
// a rest day, a drifting week) and asking them all would be a wall of cards, so a fixed
// order picks one and the rest wait their turn. Every question can be put off.
// See docs/real_data_insights_plan.md, Phase 3.
import { format, subDays, parseISO, differenceInCalendarDays } from 'date-fns'
import db from './db'
import { getParkedSleep } from './sleepTimer'
import { getEnergyDays, getMaintenanceCheck } from './localStore'
import { ignoreRates } from './nudgeLearning'
import { reminderReview, restDayOffer, detectDrift } from './rhythms'
import { sleepWindowBefore } from './personalTargets'
import { buildFacts } from './nudgeFacts'
import { toSickSet } from './sickDays'
import { waterTotals, goalMet } from './hydration'
import { readyExperiment, experimentOffer } from './experimentStore'

// Highest first. A night waiting for an answer and a day that may be missing food come before
// the offers, because they are about something that just happened.
export const CORRECTION_MIN_CHANGE_KCAL = 150

export const PROMPT_ORDER = ['parked_sleep', 'partial_day', 'experiment_result', 'recalc', 'correction', 'personal', 'reminder', 'rest_offer', 'water', 'drift', 'experiment_offer']

// Days a question stays quiet after "Not now". Questions asked once for good are decided in config.
export const SNOOZE_DAYS = { recalc: 14, correction: 14, personal: 30, reminder: 30, drift: 14, partial_day: 1, experiment_result: 7, experiment_offer: 30 }

const KEY = (id) => `hq-ask-${id}`
const read = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const write = (k, v) => { try { localStorage.setItem(k, v) } catch {} }

// `reminder:bedtime` and `reminder:dinner` are put off separately
export function isSnoozed(id, today, store = read) {
  const days = SNOOZE_DAYS[id.split(':')[0]]
  const at = store(KEY(id))
  if (!at || !days) return false
  return differenceInCalendarDays(parseISO(today), parseISO(at)) < days
}

export const snooze = (id, today) => write(KEY(id), today)

/**
 * c: { parked, partialDay, check, config, sleepLogs, restOffer, waterAsk, drift, reminder }, each null
 * when it does not apply. Returns the first that applies and has not been put off, or null.
 */
export function choosePrompt(c, today, store = read) {
  const due = {
    parked_sleep: c.parked ? { ...c.parked } : null,
    partial_day: c.partialDay && !isSnoozed('partial_day', today, store) ? c.partialDay : null,
    experiment_result: c.experimentResult && !isSnoozed('experiment_result', today, store) ? c.experimentResult : null,
    recalc: c.check?.canRecalculate && c.check?.preview && !isSnoozed('recalc', today, store) ? { check: c.check } : null,
    correction: c.correction && !isSnoozed('correction', today, store) ? c.correction : null,
    personal: c.personalOffer && !isSnoozed('personal', today, store) ? c.personalOffer : null,
    reminder: c.reminder && !isSnoozed(`reminder:${c.reminder.trigger}`, today, store) ? c.reminder : null,
    rest_offer: c.restOffer ? c.restOffer : null,
    water: c.waterAsk ? c.waterAsk : null,
    drift: c.drift && !isSnoozed('drift', today, store) ? c.drift : null,
    experiment_offer: c.experimentOffer && !isSnoozed('experiment_offer', today, store) ? c.experimentOffer : null,
  }
  for (const id of PROMPT_ORDER) if (due[id]) return { id, ...due[id] }
  return null
}

const ymd = (d) => format(d, 'yyyy-MM-dd')
const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
const configMap = async () => Object.fromEntries((await db.tracker_config.toArray()).map(r => [r.key, r.value]))

// Reads what the questions need. Each part fails on its own, so one bad read never hides the rest.
export async function loadPromptContext(now = new Date()) {
  const today = ymd(now)
  const yesterday = ymd(subDays(now, 1))
  const safe = (p, fallback = null) => p.catch(() => fallback)
  const config = await configMap()
  const [yDays, check, sleepLogs, sickRows, nudgeRows, facts, diets, workouts, waterDays, ready, offer] = await Promise.all([
    safe(getEnergyDays(yesterday, yesterday), []),
    config.height_cm ? safe(getMaintenanceCheck()) : Promise.resolve(null),
    safe(db.sleep_logs.where('date').between(ymd(subDays(now, 35)), today, true, false).toArray(), []),
    safe(db.sick_days.toArray(), []),
    safe(db.nudge_log.where('status').equals('sent').toArray(), []),
    config.reminders_on === 'true' ? safe(buildFacts(now)) : Promise.resolve(null),
    safe(db.diet_logs.where('date').between(ymd(subDays(now, 42)), today, true, false).toArray(), []),
    safe(db.workout_logs.where('date').between(ymd(subDays(now, 42)), today, true, false).toArray(), []),
    safe(db.water_logs.where('date').between(ymd(subDays(now, 30)), today, true, false).toArray(), []),
    safe(readyExperiment(now)),
    // An optional offer: only worked out once nothing else is due and the person has a month of logs
    safe(experimentOffer(now)),
  ])

  // Calorie numbers are hidden: nothing about calories is asked
  const hideCalories = config.hide_calories === 'true'
  const y = yDays[0]
  const partialDay = !hideCalories && y?.partial ? { date: y.date, eaten: y.eaten } : null
  const calorieCheck = hideCalories ? null : check
  const sug = calorieCheck?.reality?.suggestion
  // Asked only when it would move the target by something worth a question
  const correction = sug?.wide && calorieCheck.plan && Math.abs(sug.targetAfter - (calorieCheck.reality.appTarget ?? sug.targetAfter)) >= CORRECTION_MIN_CHANGE_KCAL
    ? { targetAfter: sug.targetAfter, now: calorieCheck.reality.appTarget ?? null, atFloor: sug.atFloor, expected: calorieCheck.reality.expectedKgPerWeek, actual: calorieCheck.reality.actualKgPerWeek } : null

  const personalOffer = !config.personal_targets && sleepWindowBefore(today, sleepLogs) ? { nights: sleepLogs.length } : null

  // A reminder is asked about only while it is on, and only on what was sent since it last changed
  let reminder = null
  if (facts) {
    const off = new Set(parseList(config.nudge_off))
    const changedAt = Object.fromEntries(['bedtime', 'dinner'].map(t => [t, Number(config[`reminder_changed_${t}`]) || 0]))
    const rates = ignoreRates(nudgeRows, now, 14, ['bedtime', 'dinner'].filter(t => !off.has(t)), changedAt)
    const snoozed = Object.fromEntries(['bedtime', 'dinner'].map(t => [t, isSnoozed(`reminder:${t}`, today)]))
    reminder = reminderReview({ rates, usual: facts.usual, times: facts.times, snoozed })
  }

  // The rest-day question is asked once for good
  const restOffer = !config.rest_day_offer && restDayOffer(sickRows) ? restDayOffer(sickRows) : null

  // Water: asked once, of someone who rarely logs it and tends to miss the goal
  let waterAsk = null
  if (!config.water_asked && (config.water_goal_mode || 'auto') === 'auto' && diets.length >= 21) {
    const dietBy = Object.fromEntries(diets.map(d => [d.date, d]))
    const days = waterDays.filter(w => w.goal_ml > 0)
    const logged = days.filter(w => waterTotals(w.entries, dietBy[w.date]).totalMl > 0).length
    const met = days.filter(w => goalMet(w, dietBy[w.date])).length
    if (logged / Math.max(1, diets.length) < 0.5 && met / Math.max(1, diets.length) < 0.15) waterAsk = { logged, days: diets.length }
  }

  const drift = detectDrift({ workouts, diets, aside: toSickSet(sickRows), now })
  const experimentResult = ready ? { key: ready.exp.key } : null
  return { parked: getParkedSleep(), partialDay, experimentResult, experimentOffer: offer, check: calorieCheck, correction, config, sleepLogs, personalOffer, reminder, restOffer, waterAsk, drift, today }
}
