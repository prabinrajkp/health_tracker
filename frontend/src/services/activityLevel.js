// Suggests an activity level from what the person actually does: median daily steps and
// training sessions a week over four weeks. A setting made on the first day is rarely
// revisited, and a level well above what the steps show accounts for much of a calorie gap.
// Offered, never applied. See docs/real_data_insights_plan.md, Phase 1.
import { format, subDays } from 'date-fns'
import { median } from './personalTargets'

export const LEVELS = [
  { id: 'sedentary',         label: 'Sedentary',         pac: 1.2 },
  { id: 'lightly_active',    label: 'Lightly active',    pac: 1.375 },
  { id: 'moderately_active', label: 'Moderately active', pac: 1.55 },
  { id: 'very_active',       label: 'Very active',       pac: 1.725 },
]
const WINDOW = 28
const MIN_STEP_DAYS = 10
const MIN_COVERED_DAYS = 14

const stepLevel = (steps) => (steps < 5000 ? 0 : steps < 7500 ? 1 : steps < 10000 ? 2 : 3)
const sessionLevel = (perWeek) => (perWeek < 0.5 ? 0 : perWeek < 3 ? 1 : perWeek < 6 ? 2 : 3)
const labelOf = (id) => LEVELS.find(l => l.id === id)?.label || id

const isSession = (w) => !!w?.exercise_done || (w?.workout_items || []).length > 0

export function suggestActivity({ workouts = [], current, now = new Date() }) {
  const from = format(subDays(now, WINDOW), 'yyyy-MM-dd')
  const to   = format(now, 'yyyy-MM-dd')
  const rows = workouts.filter(w => w.date >= from && w.date < to)
  const stepDays = rows.filter(w => (w.steps || 0) > 0)
  if (stepDays.length < MIN_STEP_DAYS || rows.length < MIN_COVERED_DAYS) return null

  const medianSteps = Math.round(median(stepDays.map(w => w.steps)))
  const sessionDays = rows.filter(isSession).length
  const perWeek = Math.round((sessionDays / (WINDOW / 7)) * 10) / 10
  const currentIndex = LEVELS.findIndex(l => l.id === current)
  // A person sitting near a boundary must not be told to switch back and forth: the level only
  // changes when the measures are clear of the boundary by a margin (10% of steps, half a session)
  const lo = Math.max(stepLevel(medianSteps / 1.1), sessionLevel(perWeek - 0.5))
  const hi = Math.max(stepLevel(medianSteps * 1.1), sessionLevel(perWeek + 0.5))
  let index = lo
  if (lo !== hi) index = currentIndex >= lo && currentIndex <= hi ? currentIndex : currentIndex < lo ? lo : hi
  const level = LEVELS[index]
  return {
    level: level.id, label: level.label, pac: level.pac,
    medianSteps, sessionsPerWeek: perWeek, days: rows.length,
    current, currentLabel: currentIndex >= 0 ? labelOf(current) : labelOf('lightly_active'),
    // "Athlete" and anything not in the list are the person's own call, so only the four are compared
    changes: currentIndex >= 0 ? currentIndex !== index : false,
  }
}
