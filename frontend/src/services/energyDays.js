// Net calories for each day in a range, from the logs and never stored. Pure, so the same
// code runs on the phone and in the replay tests. See services/energy.js for one day.
import { format, addDays, parseISO } from 'date-fns'
import { dieteticsFromConfig } from './dietetics'
import { planOn } from './bodyGoal'
import { computeNet, partialBelow, MIN_DAYS_FOR_USUAL } from './energy'
import { toSickOnlySet } from './sickDays'
import { median } from './personalTargets'

const weightAt = (sortedWeights, date) => {
  let found = null
  for (const w of sortedWeights) {
    if (w.date > date) break
    if (w.weight_kg > 0) found = w.weight_kg
  }
  return found
}

const parseList = (raw) => { try { const v = JSON.parse(raw || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }

/**
 * config is the flat {key: value} map. weights are sorted oldest first and cover the time
 * before `start` too, so the first days have a weight to work from.
 * A rest day is not "sick" here: what was eaten on it still counts.
 */
export function buildEnergyDays({ config, diets, workouts, weights, sickRows = [], start, end, today }) {
  const sick = toSickOnlySet(sickRows)
  const confirmed = new Set(parseList(config.complete_days))
  const dietMap = Object.fromEntries(diets.map(d => [d.date, d]))
  const workoutMap = Object.fromEntries(workouts.map(w => [w.date, w]))
  const useDevice = config.use_device_calories === 'true'

  const dates = []
  for (let d = parseISO(start); format(d, 'yyyy-MM-dd') <= end; d = addDays(d, 1)) {
    const date = format(d, 'yyyy-MM-dd')
    if (date > today) break
    dates.push(date)
  }
  const build = (date, below) => {
    const dietetics = dieteticsFromConfig(config, weightAt(weights, date), date)
    const day = computeNet({
      diet: dietMap[date], workout: workoutMap[date], dietetics,
      date, today, sick: sick.has(date), useDevice,
      partialBelow: below, confirmed: confirmed.has(date),
    })
    if (!day) return null
    const offset = planOn(config, date)?.maintenanceOffset || 0
    return {
      ...day, formulaMaintenance: dietetics.maintenance, formulaBase: dietetics.maintenance - offset,
      bmr: dietetics.bmr, goalKcal: dietetics.netGoal, target: dietetics.energy,
    }
  }

  // Pass one finds what this person's complete days usually come to; pass two flags a day far below it
  const first = new Map(dates.map(date => [date, build(date, null)]))
  const usualDays = [...first.values()].filter(d => d && d.counts && d.eaten > 0).map(d => d.eaten)
  const usual = usualDays.length >= MIN_DAYS_FOR_USUAL ? median(usualDays) : null
  return dates.map(date => {
    const day = first.get(date)
    return day ? build(date, partialBelow(day.bmr, usual)) : null
  }).filter(Boolean)
}
