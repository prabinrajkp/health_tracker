// What the calorie targets are built on: the BMR formula and the activity level, dated so
// that changing either never rewrites a day already lived. A day with no entry in force
// uses the original formula (revised Harris-Benedict) and the activity level in Settings.
// See docs/real_data_insights_plan.md, Phase 1.
//
// Stored in `energy_basis_history`, one entry per change: { from, formula, activity }.
import { format } from 'date-fns'

export const FORMULAS = [
  { id: 'harris', label: 'Revised Harris–Benedict', desc: 'The original formula in this app' },
  { id: 'mifflin', label: 'Mifflin–St Jeor', desc: 'Better validated in adults, including heavier ones' },
]
export const DEFAULT_FORMULA = 'harris'
export const LONG_AGO = '2000-01-01'

const todayStr = () => format(new Date(), 'yyyy-MM-dd')

export function basisHistory(config) {
  const raw = config?.energy_basis_history
  if (!raw) return []
  try {
    const list = typeof raw === 'string' ? JSON.parse(raw) : raw
    return Array.isArray(list)
      ? list.filter(e => e && e.from && e.formula).sort((a, b) => a.from.localeCompare(b.from))
      : []
  } catch { return [] }
}

// The basis in force on a date, or null: the original formula and the Settings activity level.
export function basisOn(config, date = todayStr()) {
  const list = basisHistory(config).filter(e => e.from <= date)
  return list.length ? list[list.length - 1] : null
}

export const formulaOn = (config, date) => basisOn(config, date)?.formula || DEFAULT_FORMULA

// One entry per day, like the body goal: changing your mind twice today leaves one change.
export function withBasisEntry(history, date, entry) {
  return [...history.filter(e => e.from !== date), { ...entry, from: date }].sort((a, b) => a.from.localeCompare(b.from))
}

// A new person starts on the better formula from the beginning
export const startingBasis = (activity) => JSON.stringify([{ from: LONG_AGO, formula: 'mifflin', activity }])
