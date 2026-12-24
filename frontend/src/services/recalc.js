// "Recalculate your targets": switching the calorie formula and, if the person agrees, the
// activity level, in one dated step. A correction measured against the old formula would
// correct twice on top of the new one, so both offsets go back to zero in the same step.
// The step can be undone exactly. See docs/real_data_insights_plan.md, Phase 1.
import { basisHistory, basisOn, withBasisEntry, LONG_AGO, DEFAULT_FORMULA } from './energyBasis'
import { goalHistory, planOn, withGoalEntry } from './bodyGoal'

export function recalcPlan(config, date, { formula = 'mifflin', activity }) {
  let basis = basisHistory(config)
  // The original settings are kept as the first entry, so earlier days still use them
  // even after the activity level in Settings changes.
  if (!basis.length) basis = [{ from: LONG_AGO, formula: DEFAULT_FORMULA, activity: config.activity_level || 'lightly_active' }]
  basis = withBasisEntry(basis, date, { formula, activity: activity || config.activity_level || 'lightly_active' })

  const goals = goalHistory(config)
  const plan = planOn(config, date)
  const nextGoals = plan ? withGoalEntry(goals, date, { ...plan, maintenanceOffset: 0, burnOffset: 0 }) : goals

  return {
    basis, goals: nextGoals,
    config: {
      ...config,
      energy_basis_history: JSON.stringify(basis),
      body_goal_history: plan ? JSON.stringify(nextGoals) : config.body_goal_history,
      activity_level: activity || config.activity_level,
    },
    // What to put back to undo it, exactly as it was
    undo: {
      date,
      energy_basis_history: config.energy_basis_history ?? null,
      body_goal_history: config.body_goal_history ?? null,
      activity_level: config.activity_level ?? null,
    },
  }
}

// The same person on the basis in force on `date` for every day, with no correction applied.
// The Reality check measures the last six weeks this way, so a recalculation or a correction
// made part-way through the window cannot mix two bases in one average.
export function rebaseConfig(config, date) {
  const basis = basisOn(config, date)
  const plan = planOn(config, date)
  const out = { ...config }
  if (basis) out.energy_basis_history = JSON.stringify([{ ...basis, from: LONG_AGO }])
  if (plan) out.body_goal_history = JSON.stringify([{ ...plan, from: LONG_AGO, maintenanceOffset: 0, burnOffset: 0 }])
  return out
}
