/**
 * Local storage layer using Dexie (IndexedDB).
 * Used on Android (Capacitor) and as fallback on desktop when FastAPI is down.
 * Mirrors the FastAPI endpoint contract exactly so client.js can swap transparently.
 */
import { format, subDays, addDays, parseISO } from 'date-fns'
import db, { seedDefaults, DEFAULT_WEIGHTS } from './db'
import { computeScore } from './scoring'
import { dieteticsFromConfig, ACTIVITY_PAC } from './dietetics'
import { planOn, goalHistory, withGoalEntry } from './bodyGoal'
import { buildEnergyDays } from './energyDays'
import { checkMaintenance } from './maintenanceCheck'
import { buildReality, detectPlateau, causesFor, WINDOW_DAYS } from './realityCheck'
import { suggestActivity } from './activityLevel'
import { recalcPlan, rebaseConfig } from './recalc'
import { basisOn, basisHistory, withBasisEntry } from './energyBasis'
import { personalOn, WINDOW_LOOKBACK, enableTargets, disableTargets, withDinnerStart, ensureBedRule } from './personalTargets'
import { weightsFromConfig } from './scoreMeta'
import { DEFAULT_BY_KEY, UNPIN_FLAG, pinnedDefaultKeys } from './reminderDefaults'
import { forecastWeight } from './weightForecast'
import { resolveWaterGoal, mealDrinks } from './hydration'
import { toSickSet, activeDates, findMissedDays } from './sickDays'
import { tagFoodsByRule, applyDrinkTag, ruleTag, isDrinkFood } from './drinkTagging'
import { buildFoodUsage } from './foodArchive'
import { computeFingerprint } from './mealFingerprint'
import {
  computeHealthScore, computeNutritionSummary, rankFrequentMeals, rankRecentMeals,
  rankRecentFoods, suggestNextFoods, getFoodAssociations, detectMealEvolution,
  checkDuplicateMeal, buildTemplateFromMeals, scoreTemplates, computeAnalytics,
  learnedPortionFor,
} from './recommendationEngine'

const today = () => format(new Date(), 'yyyy-MM-dd')

// ── Weights helper ────────────────────────────────────────────────────────────
async function getWeights() {
  await seedDefaults()
  const row = await db.tracker_config.get('score_weights')
  // The same merge with the defaults that every screen uses, so the engine never scores with
  // points the screens do not show (a saved set missing a group used to score that group as zero)
  return weightsFromConfig({ score_weights: row?.value })
}

async function getCustomMealOptions() {
  const row = await db.tracker_config.get('custom_meal_options')
  try { return row ? JSON.parse(row.value) : [] } catch { return [] }
}

// ── Dietetics helper ──────────────────────────────────────────────────────────
// Body metrics plus the most recent weight on or before `date`. Returns null when
// metrics are incomplete, which makes the calorie component sit out entirely.
async function configMap() {
  const rows = await db.tracker_config.toArray()
  const config = {}
  rows.forEach(r => { config[r.key] = r.value })
  return config
}

// The goal in force on `date` comes with it, so an old day keeps its old goal.
async function getGoalContext(date) {
  const config = await configMap()
  const weight = await weightOnOrBefore(date)
  return {
    dietetics: weight ? dieteticsFromConfig(config, weight, date) : null,
    plan: planOn(config, date),
  }
}

// The person's own sleep window and dinner target for a day, or null for the fixed rules.
// Built only from nights before that day, so scoring a day never depends on itself.
async function personalFor(date) {
  const config = await configMap()
  if (!config.personal_targets) return null
  const from = format(subDays(parseISO(date), WINDOW_LOOKBACK), 'yyyy-MM-dd')
  const sleeps = await db.sleep_logs.where('date').between(from, date, true, false).toArray()
  return personalOn(config, date, sleeps)
}

export const getPersonal = (date = today()) => personalFor(date)

async function weightOnOrBefore(date) {
  const all = await db.weight_logs.toArray()
  const prior = all
    .filter(r => r.date <= date && r.weight_kg > 0)
    .sort((a, b) => a.date.localeCompare(b.date))
  return prior.length ? prior[prior.length - 1].weight_kg : null
}

// ── Recompute and persist daily score ────────────────────────────────────────
async function recomputeScore(date) {
  if (date > today()) return null  // never create records for future dates
  // A sick day has no score at all, so averages, XP, charts and goals simply
  // never see it. What was logged is kept, and unmarking recalculates from it.
  if (await db.sick_days.get(date)) {
    const row = await db.daily_scores.get({ date })
    if (row) await db.daily_scores.delete(row.id)
    return null
  }
  const weights       = await getWeights()
  const customOptions = await getCustomMealOptions()
  const yesterdayDate = format(subDays(parseISO(date), 1), 'yyyy-MM-dd')
  const diet          = await db.diet_logs.get({ date })                  || null
  const workout       = await db.workout_logs.get({ date })               || null
  // Sleep stored under wake-up date; same-day lookup only — no cross-day double-count
  const sleep         = await db.sleep_logs.get({ date }) || null
  const yesterdayDiet = await db.diet_logs.get({ date: yesterdayDate })   || null  // fasting window
  const streak        = await getStreakCount(date)
  const { dietetics, plan } = await getGoalContext(date)
  const personal = await personalFor(date)
  const { dietScore, fastingScore, workoutScore, sleepScore, calorieScore, bonus, total } =
    computeScore(diet, workout, sleep, weights, customOptions, yesterdayDiet, dietetics, plan, personal)

  const record = {
    date,
    diet_score: dietScore,
    fasting_score: fastingScore || 0,
    workout_score: workoutScore,
    sleep_score: sleepScore,
    calorie_score: calorieScore,
    bonus_points: bonus,
    total_score: total,
    streak_days: streak,
    steps: workout?.steps || 0,
    computed_at: new Date().toISOString(),
  }

  const existing = await db.daily_scores.get({ date })
  if (existing) {
    await db.daily_scores.update(existing.id, record)
  } else {
    try {
      await db.daily_scores.add(record)
    } catch (e) {
      // Two recomputeScore(date) calls can race (e.g. AddMealFlow's immediate
      // persist-on-Finish landing while an initial page-load score fetch is
      // still in flight) — both see no existing row and both try to add one.
      // The loser hits the unique &date constraint; fall back to updating
      // whatever the winner just inserted instead of surfacing a false error.
      if (e.name !== 'ConstraintError') throw e
      const row = await db.daily_scores.get({ date })
      if (row) await db.daily_scores.update(row.id, record)
    }
  }

  return record
}

async function getStreakCount(targetDate) {
  let streak = 0
  let check  = subDays(parseISO(targetDate), 1)
  const sick = toSickSet(await db.sick_days.toArray())
  for (let i = 0; i < 365; i++) {
    const key = format(check, 'yyyy-MM-dd')
    // Sick days pause the streak: skipped over, neither adding nor breaking
    if (sick.has(key)) { check = subDays(check, 1); continue }
    const row = await db.daily_scores.get({ date: key })
    if (row && row.total_score >= 60) { streak++; check = subDays(check, 1) }
    else break
  }
  return streak
}

// ── Diet ──────────────────────────────────────────────────────────────────────
export async function getDiet(date) {
  await seedDefaults()
  return (await db.diet_logs.get({ date })) || null
}

export async function saveDiet(payload) {
  await seedDefaults()
  const existing = await db.diet_logs.get({ date: payload.date })
  const now = new Date().toISOString()
  if (existing) {
    await db.diet_logs.update(existing.id, { ...payload, updated_at: now })
    const row = await db.diet_logs.get(existing.id)
    await recomputeScore(payload.date)
    await stampWaterGoalForMeals(payload)
    return row
  }
  const id = await db.diet_logs.add({ ...payload, created_at: now })
  await recomputeScore(payload.date)
  await stampWaterGoalForMeals(payload)
  return db.diet_logs.get(id)
}

// A day whose drinks all came from meals still needs the day's goal on record,
// or it could never count as "goal met". Never touches the score.
async function stampWaterGoalForMeals(diet) {
  try {
    if (mealDrinks(diet).length === 0) return
    const goal = await currentWaterGoal(diet.date)
    const day  = await db.water_logs.get({ date: diet.date })
    if (day) await db.water_logs.update(day.id, { goal_ml: goal.targetMl })
    else await db.water_logs.add({ date: diet.date, entries: [], goal_ml: goal.targetMl, created_at: new Date().toISOString() })
  } catch (e) {
    console.warn('water goal stamp failed', e)
  }
}

// ── Workout ───────────────────────────────────────────────────────────────────
export async function getWorkout(date) {
  await seedDefaults()
  return (await db.workout_logs.get({ date })) || null
}

export async function saveWorkout(payload) {
  await seedDefaults()
  const existing = await db.workout_logs.get({ date: payload.date })
  const now = new Date().toISOString()
  if (existing) {
    await db.workout_logs.update(existing.id, { ...payload, updated_at: now })
    const row = await db.workout_logs.get(existing.id)
    await recomputeScore(payload.date)
    return row
  }
  const id = await db.workout_logs.add({ ...payload, created_at: now })
  await recomputeScore(payload.date)
  return db.workout_logs.get(id)
}

// ── Sleep ─────────────────────────────────────────────────────────────────────
export async function getSleep(date) {
  await seedDefaults()
  return (await db.sleep_logs.get({ date })) || null
}

export async function saveSleep(payload) {
  await seedDefaults()
  const existing = await db.sleep_logs.get({ date: payload.date })
  const now = new Date().toISOString()
  if (existing) {
    await db.sleep_logs.update(existing.id, { ...payload, updated_at: now })
    const row = await db.sleep_logs.get(existing.id)
    await recomputeScore(payload.date)  // sleep stored under wake-up date; same-day recompute
    return row
  }
  const id = await db.sleep_logs.add({ ...payload, created_at: now })
  await recomputeScore(payload.date)
  return db.sleep_logs.get(id)
}

// ── Weight ────────────────────────────────────────────────────────────────────
// NOTE: the private getWeights() above returns *scoring* weights — these are body
// weight readings, hence the different naming.
export async function getWeightEntry(date) {
  await seedDefaults()
  return (await db.weight_logs.get({ date })) || null
}

export async function getWeightEntries(start = null, end = null) {
  await seedDefaults()
  const all = await db.weight_logs.toArray()
  return all
    .filter(r => (!start || r.date >= start) && (!end || r.date <= end))
    .sort((a, b) => a.date.localeCompare(b.date))
}

// ── Sick days ────────────────────────────────────────────────────────────────
export async function isSickDay(date = today()) {
  return !!(await db.sick_days.get(date))
}

// 'sick', 'rest' or null: a rest day is set aside like a sick day, but it is a choice
export async function getDayKind(date = today()) {
  const row = await db.sick_days.get(date)
  return row ? (row.kind === 'rest' ? 'rest' : 'sick') : null
}

// Sets the days aside: their scores go, their logs stay. A rest day keeps its water goal.
export async function markSickDays(dates, kind = 'sick') {
  const now = new Date().toISOString()
  await db.sick_days.bulkPut(dates.map(date => (kind === 'rest' ? { date, created_at: now, kind: 'rest' } : { date, created_at: now })))
  for (const date of dates) {
    await recomputeScore(date)
    const water = await db.water_logs.get({ date })
    if (kind === 'rest') {
      // A day that was sick has no water goal; a rest day has its usual one back
      if (water && !water.goal_ml) await db.water_logs.update(water.id, { goal_ml: (await currentWaterGoal(date)).targetMl })
      continue
    }
    if (water) await db.water_logs.update(water.id, { goal_ml: 0 })
  }
}

// Brings the days back, with scores recalculated from whatever was logged.
export async function unmarkSickDays(dates) {
  await db.sick_days.bulkDelete(dates)
  for (const date of dates) {
    await recomputeScore(date)
    const water = await db.water_logs.get({ date })
    if (water) await db.water_logs.update(water.id, { goal_ml: (await currentWaterGoal(date)).targetMl })
  }
}

// The empty days just before today that the catch-up prompt can offer.
export async function getMissedDays() {
  const [dietLogs, sleepLogs, workoutLogs, sick] = await Promise.all([
    db.diet_logs.toArray(), db.sleep_logs.toArray(), db.workout_logs.toArray(), db.sick_days.toArray(),
  ])
  return findMissedDays(today(), activeDates({ dietLogs, sleepLogs, workoutLogs }), toSickSet(sick))
}

// ── Water and other drinks ───────────────────────────────────────────────────
// Never part of the score: these do not call recomputeScore.
async function currentWaterGoal(date = today()) {
  // The generic goal is not meant for someone who is acutely ill (see
  // docs/water_intake_logic.md §8), so a sick day has none.
  const day = await db.sick_days.get(date)
  if (day && day.kind !== 'rest') return { mode: 'sick', basis: 'sick', targetMl: 0 }
  const rows = await db.tracker_config.toArray()
  const config = {}
  rows.forEach(r => { config[r.key] = r.value })
  const latest = await getLatestWeight()
  return resolveWaterGoal(config, latest?.weight_kg ?? null)
}

export async function getWaterGoal(date = today()) {
  return currentWaterGoal(date)
}

export async function getWaterDay(date) {
  return (await db.water_logs.get({ date })) || null
}

export async function getAllWaterDays() {
  return db.water_logs.orderBy('date').toArray()
}

// Adds one drink. The day's goal is stamped on the record each time so the
// day is later judged against the goal that applied when it was logged.
// A drink tapped on the widget brings its own id and time, so handing it over
// twice still adds it once.
export async function addWaterEntry(date, { ml, kind = 'water', id = null, time = null }) {
  const amount = Math.round(Number(ml))
  if (!Number.isFinite(amount) || amount <= 0 || amount > 5000) throw new Error('Invalid amount')
  const goal  = await currentWaterGoal(date)
  const now   = new Date()
  const entry = {
    id: id || `${now.getTime()}-${Math.random().toString(36).slice(2, 6)}`,
    ml: amount, kind,
    time: time || `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
  }
  const existing = await db.water_logs.get({ date })
  if (id && (existing?.entries || []).some(e => e.id === id)) return existing
  if (existing) {
    await db.water_logs.update(existing.id, {
      entries: [...(existing.entries || []), entry], goal_ml: goal.targetMl, updated_at: now.toISOString(),
    })
  } else {
    await db.water_logs.add({ date, entries: [entry], goal_ml: goal.targetMl, created_at: now.toISOString() })
  }
  return db.water_logs.get({ date })
}

export async function removeWaterEntry(date, entryId) {
  const existing = await db.water_logs.get({ date })
  if (!existing) return null
  await db.water_logs.update(existing.id, {
    entries: (existing.entries || []).filter(e => e.id !== entryId), updated_at: new Date().toISOString(),
  })
  return db.water_logs.get({ date })
}

export async function getLatestWeight() {
  const all = await getWeightEntries()
  return all.length ? all[all.length - 1] : null
}

export async function saveWeightEntry(payload) {
  await seedDefaults()
  const existing = await db.weight_logs.get({ date: payload.date })
  const now = new Date().toISOString()
  if (existing) await db.weight_logs.update(existing.id, { ...payload, updated_at: now })
  else          await db.weight_logs.add({ ...payload, created_at: now })

  // Keep the legacy current_weight config in step so Settings and Profile agree.
  const latest = await getLatestWeight()
  if (latest) {
    await saveConfig({ key: 'current_weight', value: String(latest.weight_kg) })
  }

  // Weight moves BMI, which moves the calorie target, which can move the score.
  await recomputeScore(payload.date)
  return db.weight_logs.get({ date: payload.date })
}

export async function deleteWeightEntry(date) {
  const existing = await db.weight_logs.get({ date })
  if (!existing) return
  await db.weight_logs.delete(existing.id)
  await recomputeScore(date)
}

// ── Scores ────────────────────────────────────────────────────────────────────
export async function getTodayScore() {
  return recomputeScore(today())
}

export async function getScoreForDate(date) {
  return recomputeScore(date)
}

export async function getMonthlyScores(year, month) {
  const prefix = `${year}-${String(month).padStart(2, '0')}`
  const all = await db.daily_scores.toArray()
  return all
    .filter(r => r.date.startsWith(prefix))
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function getScoresRange(start, end) {
  const all = await db.daily_scores.toArray()
  return all
    .filter(r => r.date >= start && r.date <= end)
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function getStreak() {
  const streak = await getStreakCount(today())
  return { streak, date: today() }
}

// ── Config ────────────────────────────────────────────────────────────────────
export async function getConfig() {
  await seedDefaults()
  return db.tracker_config.toArray()
}

export async function getConfigKey(key) {
  await seedDefaults()
  const row = await db.tracker_config.get(key)
  if (!row) throw new Error(`Config key not found: ${key}`)
  return row
}

export async function saveConfig(payload) {
  await seedDefaults()
  const existing = await db.tracker_config.get(payload.key)
  if (existing) {
    await db.tracker_config.update(payload.key, { value: payload.value, description: payload.description, updated_at: new Date().toISOString() })
    return db.tracker_config.get(payload.key)
  }
  await db.tracker_config.put({ ...payload, updated_at: new Date().toISOString() })
  return db.tracker_config.get(payload.key)
}

// ── Body goal ─────────────────────────────────────────────────────────────────
// A change applies from today on. Days before it keep the goal they were lived under.
export async function saveGoalEntry(entry, date = today()) {
  await seedDefaults()
  const config = await configMap()
  const history = withGoalEntry(goalHistory(config), date, entry)
  await saveConfig({ key: 'body_goal_history', value: JSON.stringify(history) })
  return recomputeScore(date)
}

// ── Net calories ──────────────────────────────────────────────────────────────
const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

// Net for each date in a range, derived from the logs and never stored.
export async function getEnergyDays(start, end) {
  await seedDefaults()
  const [config, diets, workouts, weights, sickRows] = await Promise.all([
    configMap(),
    db.diet_logs.where('date').between(start, end, true, true).toArray(),
    db.workout_logs.where('date').between(start, end, true, true).toArray(),
    getWeightEntries(),
    db.sick_days.toArray(),
  ])
  return buildEnergyDays({ config, diets, workouts, weights, sickRows, start, end, today: today() })
}

export async function getDayEnergy(date) {
  return (await getEnergyDays(date, date))[0] || null
}

const CHECK_WINDOW_DAYS = 28

export async function getMaintenanceCheck() {
  const config = await configMap()
  const plan   = planOn(config)
  const end    = format(subDays(new Date(), 1), 'yyyy-MM-dd')
  let start    = format(subDays(new Date(), CHECK_WINDOW_DAYS), 'yyyy-MM-dd')
  // A correction changes the figures from the day it applies, so only days since
  // then can say whether it needs changing again.
  if ((plan?.maintenanceOffset || plan?.burnOffset) && plan.from > start) start = plan.from
  const [days, weights] = await Promise.all([getEnergyDays(start, end), getWeightEntries(start, end)])
  const check = { plan, ...checkMaintenance({ days, weights, current: plan || {} }) }

  // The Reality check looks back a fixed six weeks: working maintenance does not depend on
  // the offsets, so a correction made last month does not blind it.
  const rStart = format(subDays(new Date(), WINDOW_DAYS), 'yyyy-MM-dd')
  const [rweights, workouts, rdiets, rworkouts, sickRows, allWeights] = await Promise.all([
    getWeightEntries(rStart, end), getRecentWorkouts(35),
    db.diet_logs.where('date').between(rStart, end, true, true).toArray(),
    db.workout_logs.where('date').between(rStart, end, true, true).toArray(),
    db.sick_days.toArray(), getWeightEntries(),
  ])
  const rdays = buildEnergyDays({
    config: rebaseConfig(config, today()), diets: rdiets, workouts: rworkouts, weights: allWeights, sickRows,
    start: rStart, end, today: today(),
  })
  const male = config.gender === 'm' || config.gender === 'male'
  const reality = buildReality({ days: rdays, weights: rweights, current: plan || {}, floorKcal: male ? 1500 : 1200 })
  const latestKg = allWeights.length ? allWeights[allWeights.length - 1].weight_kg : null
  const nowDietetics = latestKg ? dieteticsFromConfig(config, latestKg, today()) : null
  if (reality.ready && nowDietetics) { reality.appEstimate = nowDietetics.maintenance; reality.appTarget = nowDietetics.energy }
  const basis = basisOn(config)
  const formulaIsMifflin = basis?.formula === 'mifflin'
  const activity = suggestActivity({ workouts, current: basis?.activity || config.activity_level || 'lightly_active' })
  const partialDays = rdays.filter(d => d.partial).map(d => ({ date: d.date, eaten: d.eaten }))
  const plateau = reality.ready
    ? detectPlateau({ weights: rweights, expectedKgPerWeek: reality.expectedKgPerWeek, goal: plan?.goal })
    : null
  const recalcUndo = (() => { try { return JSON.parse(config.recalc_undo || 'null') } catch { return null } })()

  // What "recalculate" would do to the target, so the question can show it before it is asked
  let preview = null
  if (nowDietetics && (!formulaIsMifflin || activity?.changes)) {
    const rc = recalcPlan(config, today(), { formula: 'mifflin', activity: activity?.changes ? activity.level : (config.activity_level || 'lightly_active') })
    const next = dieteticsFromConfig(rc.config, latestKg, today())
    if (next) preview = {
      fromMaintenance: nowDietetics.maintenance, toMaintenance: next.maintenance,
      fromEnergy: nowDietetics.energy, toEnergy: next.energy,
      activity: activity?.changes ? activity.level : null, activityLabel: activity?.changes ? activity.label : null,
    }
  }

  return {
    ...check,
    reality, activity, formulaIsMifflin, plateau, partialDays, preview,
    causes: reality.ready ? causesFor({ reality, activity, formulaIsMifflin }) : [],
    canRecalculate: !!(plan || config.height_cm) && (!formulaIsMifflin || !!activity?.changes),
    recalcKind: !formulaIsMifflin ? 'formula' : activity?.changes ? 'activity' : null,
    recalcUndo: recalcUndo && recalcUndo.date === today() ? recalcUndo : null,
  }
}

// Switches the calorie formula, and the activity level if the person accepts it, from
// today. Earlier days keep what they were lived under. Returns what the new target would be.
export async function applyRecalculation({ activity = null } = {}) {
  await seedDefaults()
  const config = await configMap()
  const date = today()
  const result = recalcPlan(config, date, { formula: 'mifflin', activity: activity || config.activity_level })
  await saveConfig({ key: 'energy_basis_history', value: JSON.stringify(result.basis) })
  if (result.config.body_goal_history !== config.body_goal_history) await saveConfig({ key: 'body_goal_history', value: result.config.body_goal_history })
  if (activity) await saveConfig({ key: 'activity_level', value: activity })
  await saveConfig({ key: 'recalc_undo', value: JSON.stringify(result.undo) })
  return recomputeScore(date)
}

// Puts back exactly what was there before today's recalculation.
export async function undoRecalculation() {
  const config = await configMap()
  let undo = null
  try { undo = JSON.parse(config.recalc_undo || 'null') } catch {}
  if (!undo) return null
  const put = async (key, value) => (value == null ? db.tracker_config.delete(key) : saveConfig({ key, value }))
  await put('energy_basis_history', undo.energy_basis_history)
  await put('body_goal_history', undo.body_goal_history)
  if (undo.activity_level != null) await saveConfig({ key: 'activity_level', value: undo.activity_level })
  await db.tracker_config.delete('recalc_undo')
  return recomputeScore(today())
}

// A change of activity level is dated once the energy basis is, so earlier days keep theirs.
// Without a dated basis (the original rules) the setting simply changes, as it always did.
export async function syncEnergyBasis(activity) {
  const config = await configMap()
  const history = basisHistory(config)
  if (!history.length) return false
  const now = basisOn(config, today())
  if (now && now.activity === activity) return false
  await saveConfig({ key: 'energy_basis_history', value: JSON.stringify(withBasisEntry(history, today(), { formula: now?.formula || 'harris', activity })) })
  await recomputeScore(today())
  return true
}

// Back to the original formula from today, keeping the activity level. A correction is left as it is:
// it was measured against whichever formula was in use, so the Reality check offers a fresh one.
export async function revertToOriginalFormula() {
  const config = await configMap()
  const history = basisHistory(config)
  const now = basisOn(config, today())
  const activity = now?.activity || config.activity_level || 'lightly_active'
  const base = history.length ? history : [{ from: '2000-01-01', formula: 'harris', activity }]
  await saveConfig({ key: 'energy_basis_history', value: JSON.stringify(withBasisEntry(base, today(), { formula: 'harris', activity })) })
  return recomputeScore(today())
}

// A day the person says was a whole day's food, even though it looks light
export async function confirmCompleteDay(date) {
  const config = await configMap()
  const list = parseList(config.complete_days)
  if (!list.includes(date)) list.push(date)
  await saveConfig({ key: 'complete_days', value: JSON.stringify(list.sort().slice(-180)) })
}

export async function getForecast() {
  const weights = await getWeightEntries(format(subDays(new Date(), 60), 'yyyy-MM-dd'))
  return forecastWeight(weights)
}

// ── Personal targets ─────────────────────────────────────────────────────────
// Turned on from today, so no earlier day is rescored.
export async function enablePersonalTargets() {
  const config = await configMap()
  const diets = await db.diet_logs.where('date').aboveOrEqual(format(subDays(new Date(), 30), 'yyyy-MM-dd')).toArray()
  await saveConfig({ key: 'personal_targets', value: enableTargets(diets, today(), config.personal_targets) })
  return recomputeScore(today())
}

// Ends the current period from today. Earlier days keep the rules they were scored under.
export async function disablePersonalTargets() {
  const config = await configMap()
  if (!config.personal_targets) return null
  await saveConfig({ key: 'personal_targets', value: disableTargets(config, today()) })
  return recomputeScore(today())
}

// Run at every launch and after a restore; each step does nothing when there is nothing to do.
//  1. A reminder time equal to its default was never chosen (Save wrote it): clear it once, so the
//     reminder follows the person's usual time again. The flag is part of the backup: a backup made
//     before this clean-up lacks it, so restoring one runs the clean-up again.
//  2. The dated bedtime rule starts today for a personal-rules period made before it.
export async function runLaunchRules() {
  const flag = await db.tracker_config.get(UNPIN_FLAG)
  const rows = flag ? [] : await db.tracker_config.bulkGet(Object.keys(DEFAULT_BY_KEY))
  const unpinned = pinnedDefaultKeys(rows, flag)
  if (unpinned.length) await db.tracker_config.bulkDelete(unpinned)
  if (!flag) await db.tracker_config.put({ key: UNPIN_FLAG, value: 'done', description: 'Default reminder times cleared once', updated_at: new Date().toISOString() })
  const row = await db.tracker_config.get('personal_targets')
  const next = ensureBedRule(row?.value, today())
  if (next) {
    await saveConfig({ key: 'personal_targets', value: next })
    await recomputeScore(today())
  }
  return { unpinned, bedRule: !!next }
}

// Gives the stepping dinner target its start once enough dinners are logged
export async function refreshPersonalTargets() {
  const config = await configMap()
  if (!config.personal_targets) return false
  const diets = await db.diet_logs.where('date').aboveOrEqual(format(subDays(new Date(), 30), 'yyyy-MM-dd')).toArray()
  const next = withDinnerStart(config, diets, today())
  if (!next) return false
  await saveConfig({ key: 'personal_targets', value: next })
  return true
}

// What the user has eaten lately, for suggesting foods they already like.
// Earlier workouts, newest first, for repeating a session and for lifting progress
export async function getRecentWorkouts(days = 120) {
  const since = format(subDays(new Date(), days), 'yyyy-MM-dd')
  const rows = await db.workout_logs.where('date').between(since, today(), true, false).toArray()
  return rows.sort((a, b) => b.date.localeCompare(a.date))
}

export async function getRecentDietLogs(days = 30) {
  const start = format(subDays(new Date(), days), 'yyyy-MM-dd')
  return db.diet_logs.where('date').between(start, today(), true, true).toArray()
}

// ── Foods (the shared food catalog — same tracker_config blob Settings edits) ──
export async function getFoods() {
  await seedDefaults()
  return getCustomMealOptions()
}

export async function saveFood(food) {
  const current = await getCustomMealOptions()
  const id = food.id || Math.random().toString(36).slice(2, 10)
  const idx = current.findIndex(f => f.id === id)
  // A new food is stamped so it gets a full week in the list before it can be archived,
  // and checked against the drink rules unless it already arrives tagged
  let withId = { ...food, id, ...(idx === -1 && !food.createdAt ? { createdAt: new Date().toISOString() } : {}) }
  if (!withId.drinkTagBy) withId = applyDrinkTag(withId, ruleTag(withId.label), 'rule')
  const updated = idx === -1 ? [...current, withId] : current.map((f, i) => (i === idx ? withId : f))
  await saveConfig({ key: 'custom_meal_options', value: JSON.stringify(updated) })
  return withId
}

// ── Drinks logged as food ────────────────────────────────────────────────────
// One-time pass on upgrade: the built-in rules tag the existing food list, so
// coffee, tea, juice and the like start counting without any setup.
export async function seedDrinkTags() {
  const done = await db.tracker_config.get('drink_tags_seeded_v1')
  if (done?.value === 'true') return
  const { foods, changed } = tagFoodsByRule(await getCustomMealOptions())
  if (changed > 0) await saveConfig({ key: 'custom_meal_options', value: JSON.stringify(foods) })
  await db.tracker_config.put({ key: 'drink_tags_seeded_v1', value: 'true' })
  await stampTodayDrinkItems()
}

// Brings TODAY's already-logged meal items in line with the current food tags,
// so tagging a food shows up at once. Earlier days are deliberately left alone:
// history is counted with the tags that existed when it was logged.
export async function stampTodayDrinkItems() {
  const date = today()
  const diet = await db.diet_logs.get({ date })
  if (!diet?.meal_items?.length) return false
  const foods   = await getCustomMealOptions()
  const byId    = Object.fromEntries(foods.map(f => [f.id, f]))
  const byLabel = Object.fromEntries(foods.map(f => [f.label.trim().toLowerCase(), f]))

  let changed = false
  const items = diet.meal_items.map(item => {
    const food = byId[item.foodId] || byLabel[(item.label || '').trim().toLowerCase()]
    if (!food) return item
    const ml = isDrinkFood(food) ? food.mlPerPortion : null
    if ((item.mlPerPortion ?? null) === ml) return item
    changed = true
    return { ...item, mlPerPortion: ml }
  })
  if (!changed) return false
  await db.diet_logs.update(diet.id, { meal_items: items, updated_at: new Date().toISOString() })
  await stampWaterGoalForMeals({ ...diet, meal_items: items })
  return true
}

// When each food was last logged — what decides active vs archived (see foodArchive.js).
export async function getFoodUsage() {
  return buildFoodUsage(await db.diet_logs.toArray())
}

// Brings an archived food back into the list for another full window.
export async function reviveFood(id, at = new Date().toISOString()) {
  const current = await getCustomMealOptions()
  if (!current.some(f => f.id === id)) return false
  await saveConfig({
    key: 'custom_meal_options',
    value: JSON.stringify(current.map(f => (f.id === id ? { ...f, revivedAt: at } : f))),
  })
  return true
}

// ── Meals (immutable historical records — the new source of truth for
// recommendations/templates/analytics; diet_logs.meal_items stays untouched
// so existing scoring/quests/notifications keep working as-is) ─────────────
export async function getMealsForDate(date) {
  return db.meals.where('date').equals(date).toArray()
}

export async function getMealsInRange(start, end) {
  const all = await db.meals.toArray()
  return all.filter(m => m.date >= start && m.date <= end)
}

// Most recent meal logged for this category yesterday, if any — powers the
// one-tap "Repeat Yesterday" card so users don't have to scan Recent Meals.
export async function getYesterdayMeal(category, date = today()) {
  const yesterday = format(subDays(parseISO(date), 1), 'yyyy-MM-dd')
  const meals = await getMealsForDate(yesterday)
  const matching = meals.filter(m => m.category === category).sort((a, b) => b.timestamp - a.timestamp)
  return matching[0] || null
}

async function getAllMeals() {
  return db.meals.toArray()
}

export async function saveMeal({ category, date, foodItems }) {
  const fingerprint = computeFingerprint(category, foodItems)
  const allMeals = await getAllMeals()

  const dup = checkDuplicateMeal(allMeals, category, foodItems)
  if (dup.isDuplicate) return { saved: false, duplicate: dup.previousMeal }

  const meal = {
    date, category, timestamp: Date.now(), foodItems, fingerprint,
    nutritionSummary: computeNutritionSummary(foodItems),
    healthScore: computeHealthScore(foodItems),
  }
  const id = await db.meals.add(meal)
  const saved = await db.meals.get(id)

  // Template learning: does this fingerprint now qualify as a recurring meal?
  const matching = [...allMeals, saved].filter(m => m.fingerprint === fingerprint)
  const template = buildTemplateFromMeals(fingerprint, category, matching)
  if (template) {
    const existing = await db.meal_templates.get(fingerprint)
    await db.meal_templates.put({ ...template, name: existing?.name || null })
  }

  return { saved: true, meal: saved }
}

// "Update previous meal" from the duplicate-detection prompt — corrects the
// existing record in place rather than creating a near-duplicate.
export async function updateMeal(mealId, foodItems) {
  const existing = await db.meals.get(mealId)
  if (!existing) return null
  const fingerprint = computeFingerprint(existing.category, foodItems)
  await db.meals.update(mealId, {
    foodItems, fingerprint,
    nutritionSummary: computeNutritionSummary(foodItems),
    healthScore: computeHealthScore(foodItems),
  })
  return db.meals.get(mealId)
}

export async function forceLogMeal({ category, date, foodItems }) {
  const fingerprint = computeFingerprint(category, foodItems)
  const meal = {
    date, category, timestamp: Date.now(), foodItems, fingerprint,
    nutritionSummary: computeNutritionSummary(foodItems),
    healthScore: computeHealthScore(foodItems),
  }
  const id = await db.meals.add(meal)
  const saved = await db.meals.get(id)
  const allMeals = await getAllMeals()
  const matching = allMeals.filter(m => m.fingerprint === fingerprint)
  const template = buildTemplateFromMeals(fingerprint, category, matching)
  if (template) {
    const existing = await db.meal_templates.get(fingerprint)
    await db.meal_templates.put({ ...template, name: existing?.name || null })
  }
  return saved
}

export async function getFrequentMeals(category, limit = 5) {
  return rankFrequentMeals(await getAllMeals(), category, limit)
}

export async function getRecentMeals(category, limit = 5) {
  return rankRecentMeals(await getAllMeals(), category, limit)
}

export async function getRecentFoods(category, limit = 10) {
  return rankRecentFoods(await getAllMeals(), category, limit)
}

export async function suggestNextFoodsFor(currentItems, limit = 6) {
  return suggestNextFoods(await getAllMeals(), currentItems, limit)
}

export async function getFoodAssociationsFor(foodLabel, limit = 5) {
  return getFoodAssociations(await getAllMeals(), foodLabel, limit)
}

export async function getMealEvolution(category, currentItems) {
  return detectMealEvolution(await getAllMeals(), category, currentItems)
}

export async function getLearnedPortion(foodId) {
  return learnedPortionFor(await getAllMeals(), foodId)
}

export async function getMealTemplates(category) {
  const all = await db.meal_templates.toArray()
  const filtered = category ? all.filter(t => t.category === category) : all
  return scoreTemplates(filtered)
}

// ── Favorite meals — user-pinned, always shown before recent meals ─────────
export async function getFavoriteFingerprints() {
  const row = await db.tracker_config.get('favorite_meal_fingerprints')
  try { return row?.value ? JSON.parse(row.value) : [] } catch { return [] }
}

export async function toggleFavoriteMeal(fingerprint) {
  const current = await getFavoriteFingerprints()
  const updated = current.includes(fingerprint)
    ? current.filter(f => f !== fingerprint)
    : [...current, fingerprint]
  await saveConfig({ key: 'favorite_meal_fingerprints', value: JSON.stringify(updated) })
  return updated
}

// ── Custom meal display names — lets a user rename "Rice, Fish Curry, Curd,
// Thoran" to "Kerala Lunch" without needing an AI to invent the name for them.
// Keyed by meal fingerprint, same pool used by favorites/templates/recent, so
// a name set once shows up everywhere that fingerprint appears. ─────────────
export async function getMealNames() {
  const row = await db.tracker_config.get('meal_display_names')
  try { return row?.value ? JSON.parse(row.value) : {} } catch { return {} }
}

export async function setMealName(fingerprint, name) {
  const current = await getMealNames()
  const updated = { ...current }
  if (name && name.trim()) updated[fingerprint] = name.trim()
  else delete updated[fingerprint]
  await saveConfig({ key: 'meal_display_names', value: JSON.stringify(updated) })
  return updated
}

export async function getMealAnalytics(days = 30) {
  const [meals, templates] = await Promise.all([getAllMeals(), db.meal_templates.toArray()])
  return computeAnalytics(meals, templates, days)
}

// ── One-time migration: restore sleep records to wake-up date (undo v7 mis-convention) ──
// v7 moved records from wake-up date to sleep-start date (yesterday). This was wrong.
// The correct convention is wake-up date so recomputeScore(date) finds sleep at `date` directly.
export async function migrateSleepDatesV8() {
  const V8_KEY = 'migration_v8_restore_sleep_dates'
  const done = await db.tracker_config.get(V8_KEY)
  if (done) return

  const v7done = await db.tracker_config.get('migration_v7_sleep_dates')
  if (v7done) {
    // v7 moved records back one day — undo by moving them forward one day
    const todayStr = today()
    const allSleep = await db.sleep_logs.toArray()
    for (const record of allSleep) {
      const newDate = format(addDays(parseISO(record.date), 1), 'yyyy-MM-dd')
      if (newDate > todayStr) continue  // skip future dates
      const conflict = await db.sleep_logs.get({ date: newDate })
      if (conflict) {
        await db.sleep_logs.delete(record.id)  // remove stale displaced record
        continue
      }
      await db.sleep_logs.update(record.id, { date: newDate })
    }
    // Recompute scores for all affected dates
    const affectedDates = new Set(
      allSleep.map(r => format(addDays(parseISO(r.date), 1), 'yyyy-MM-dd')).filter(d => d <= todayStr)
    )
    for (const date of affectedDates) await recomputeScore(date)
  }

  await db.tracker_config.put({
    key: V8_KEY,
    value: '1',
    description: 'Restored sleep records to wake-up date convention',
    updated_at: new Date().toISOString(),
  })
}

// ── One-time migration: move sleep records from wake-up date to sleep-start date ──
// Before this fix, sleep was saved under the wake-up date (today). The correct
// convention is sleep-start date (yesterday), so recomputeScore(today) finds it
// via yesterdayDate and awards points to the morning you actually wake up.
export async function migrateSleepDates() {
  const MIGRATION_KEY = 'migration_v7_sleep_dates'
  const done = await db.tracker_config.get(MIGRATION_KEY)
  if (done) return

  const todayStr = today()
  const allSleep = await db.sleep_logs.toArray()

  for (const record of allSleep) {
    const newDate = format(subDays(parseISO(record.date), 1), 'yyyy-MM-dd')
    // Skip if a record already exists at the target date
    const conflict = await db.sleep_logs.get({ date: newDate })
    if (conflict) continue
    await db.sleep_logs.update(record.id, { date: newDate })
  }

  // Recompute scores for every date that had a sleep record (old date = wake-up date)
  const affectedDates = new Set(allSleep.map(r => r.date).filter(d => d <= todayStr))
  for (const date of affectedDates) {
    await recomputeScore(date)
  }

  await db.tracker_config.put({
    key: MIGRATION_KEY,
    value: '1',
    description: 'Re-dated sleep records from wake-up date to sleep-start date for correct score attribution',
    updated_at: new Date().toISOString(),
  })
}

// ── One-time migration: backfill fasting_score & steps for all historical records ──
export async function migrateHistoricalScores() {
  const MIGRATION_KEY = 'migration_v6_scores'
  const done = await db.tracker_config.get(MIGRATION_KEY)
  if (done) return

  const todayStr = today()

  // Remove any future-date score records created by old saveSleep(nextDay) calls
  const allScores = await db.daily_scores.toArray()
  const futureIds = allScores.filter(r => r.date > todayStr).map(r => r.id)
  if (futureIds.length) await db.daily_scores.bulkDelete(futureIds)

  // Collect all past/present dates that need recomputing
  const [allDiet, allWorkout] = await Promise.all([
    db.diet_logs.toArray(),
    db.workout_logs.toArray(),
  ])

  const dates = new Set([
    ...allScores.filter(r => r.date <= todayStr).map(r => r.date),
    ...allDiet.filter(r => r.date <= todayStr).map(r => r.date),
    ...allWorkout.filter(r => r.date <= todayStr).map(r => r.date),
  ])

  for (const date of dates) {
    await recomputeScore(date)
  }

  await db.tracker_config.put({
    key: MIGRATION_KEY,
    value: '1',
    description: 'Backfilled fasting_score and steps; removed future-date score records',
    updated_at: new Date().toISOString(),
  })
}
