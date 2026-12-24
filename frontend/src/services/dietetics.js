/**
 * Dietetics — calorie and macronutrient targets.
 * Ported from py_abacus abacus/compute_dietetics.py, keeping its constants intact:
 * revised Harris-Benedict BMR, PAC multiplier, BMI-driven deficit, Indian-standard
 * macro splits (protein 10-15%, carbs 50-60%, fat 20-30% of energy).
 */

import { GAIN_PACES, ADULT_AGE, planOn, healthyRange } from './bodyGoal'
import { basisOn } from './energyBasis'

// Keys match the ids Onboarding already stores, so onboarding_activity prefills cleanly.
export const ACTIVITY_PAC = {
  sedentary:         1.2,
  lightly_active:    1.375,
  moderately_active: 1.55,
  very_active:       1.725,
  athlete:           1.9,
}

// Rate of loss (kg/week) → daily kcal deficit. 0.5 kg/wk reproduces py_abacus.
export const LOSS_RATES = [
  { id: 'gentle',     label: 'Gentle',     kgPerWeek: 0.25, deficit: 275 },
  { id: 'standard',   label: 'Standard',   kgPerWeek: 0.5,  deficit: 500 },
  { id: 'aggressive', label: 'Aggressive', kgPerWeek: 0.75, deficit: 825 },
]

export const DEFAULT_DEFICIT = 500

const isMale = (gender) => gender === 'm' || gender === 'male'

// g/kg of body weight, once a goal has been chosen. `auto` keeps the energy split below.
const PROTEIN_G_PER_KG = {
  default: { min: 0.83, max: 1.2 },   // the low end is the ICMR-NIN 2024 figure
  lose:    { min: 1.0,  max: 1.4 },
  muscle:  { min: 1.6,  max: 2.0 },
}

// At a high body weight, protein per kilo of actual weight overshoots what the body uses.
// ESPEN works from an adjusted weight (the weight at BMI 25 plus a quarter of the excess)
// at 1.0 to 1.5 g/kg, and 1.2 to 1.5 for weight loss. See docs/real_data_insights_plan.md, Phase 2.
export const ADJUSTED_WEIGHT_BMI = 30
const PROTEIN_G_PER_ADJUSTED_KG = {
  default: { min: 1.0, max: 1.3 },
  lose:    { min: 1.2, max: 1.5 },
  muscle:  { min: 1.3, max: 1.6 },
}

export function adjustedWeight(heightCm, weightKg) {
  const m = heightCm / 100
  const ideal = 25 * m * m
  return weightKg > ideal ? ideal + 0.25 * (weightKg - ideal) : weightKg
}

export function computeBmi(heightCm, weightKg) {
  if (!heightCm || !weightKg) return null
  const m = heightCm / 100
  return Math.round((weightKg / (m * m)) * 10) / 10
}

// Mid-point of the healthy range under the BMI>23 overweight cut-off py_abacus uses.
export function idealWeight(heightCm) {
  if (!heightCm) return null
  const m = heightCm / 100
  return Math.round(22 * m * m * 10) / 10
}

// Revised Harris-Benedict by default, so every existing figure is unchanged. Mifflin-St Jeor
// (1990) runs about 10% lower for a heavier adult and was the most accurate equation in
// a review of obese and non-obese adults (Frankenfield 2005).
export function computeBmr(age, gender, heightCm, weightKg, formula = 'harris') {
  if (!age || !heightCm || !weightKg) return null
  let bmr
  if (formula === 'mifflin') {
    bmr = 10 * weightKg + 6.25 * heightCm - 5 * age + (isMale(gender) ? 5 : -161)
  } else {
    bmr = isMale(gender)
      ? 66.5 + 13.75 * weightKg + 5.003 * heightCm - 6.755 * age
      : 655.1 + 9.563 * weightKg + 1.850 * heightCm - 4.676 * age
  }
  return Math.round(bmr)
}

export function getPacLevel(pac) {
  if (pac <= 1.2)    return 'Sedentary'
  if (pac < 1.375)   return 'Light'
  if (pac < 1.55)    return 'Moderate'
  if (pac < 1.725)   return 'Heavy'
  return 'Very Heavy'
}

// The signed daily calories a chosen goal asks for: minus to lose, plus to gain.
export function goalKcal(plan) {
  if (plan?.goal === 'lose') return -(LOSS_RATES.find(r => r.id === plan.pace)?.deficit ?? DEFAULT_DEFICIT)
  if (plan?.goal === 'gain') return GAIN_PACES.find(r => r.id === plan.pace)?.surplus ?? GAIN_PACES[0].surplus
  return 0
}

/**
 * ccc = maintenance calories, ncc = target calories. With a chosen goal the target
 * follows it. Without one (`auto`) it follows BMI: deficit defaults to 500 kcal
 * (py_abacus) and the rate-of-loss picker overrides it.
 */
export function getCalorieDetails({ age, gender, heightCm, weightKg, pac, deficitKcal = DEFAULT_DEFICIT, plan = null, formula = 'harris' }) {
  const bmr = computeBmr(age, gender, heightCm, weightKg, formula)
  if (bmr === null || !pac) return null

  const bmi = computeBmi(heightCm, weightKg)
  const ccc = pac * bmr + (plan?.maintenanceOffset || 0)

  let ncc = ccc
  if (plan)            ncc = ccc + goalKcal(plan)
  else if (bmi > 23)   ncc = ccc - deficitKcal
  else if (bmi < 18.5) ncc = ccc + 500

  // Never prescribe below the safe floor.
  const floor = isMale(gender) ? 1500 : 1200
  if (ncc <= floor) ncc = floor

  return { pac, bmr, bmi, formula, ccc: Math.round(ccc), ncc: Math.round(ncc) }
}

/**
 * Full target set for display. Returns null when body metrics are incomplete —
 * callers treat null as "targets unavailable" and skip anything that depends on them.
 */
export function computeDietetics({ age, gender, heightCm, weightKg, pac, deficitKcal = DEFAULT_DEFICIT, plan = null, formula = 'harris' }) {
  const details = getCalorieDetails({ age, gender, heightCm, weightKg, pac, deficitKcal, plan, formula })
  if (!details) return null

  const { bmr, bmi, ccc, ncc } = details
  const range = (minPct, maxPct, kcalPerGram) => ({
    min: Math.round((ncc * minPct) / kcalPerGram),
    max: Math.round((ncc * maxPct) / kcalPerGram),
  })

  // A chosen goal sets protein by body weight; fat stays a share of energy and
  // carbs take what is left. Without one, the original energy split stands.
  let proteins = range(0.10, 0.15, 4)
  let carbs    = range(0.50, 0.60, 4)
  const fat    = range(0.20, 0.30, 9)
  if (plan) {
    const adjusted = bmi != null && bmi >= ADJUSTED_WEIGHT_BMI
    const table = adjusted ? PROTEIN_G_PER_ADJUSTED_KG : PROTEIN_G_PER_KG
    // Someone losing weight follows the loss range, even while building muscle, when it is adjusted
    const g = adjusted
      ? (plan.goal === 'lose' ? table.lose : plan.muscle ? table.muscle : table.default)
      : (plan.muscle ? table.muscle : plan.goal === 'lose' ? table.lose : table.default)
    const basisKg = adjusted ? adjustedWeight(heightCm, weightKg) : weightKg
    proteins = { min: Math.round(g.min * basisKg), max: Math.round(g.max * basisKg) }
    carbs = {
      min: Math.max(0, Math.round((ncc - proteins.max * 4 - fat.max * 9) / 4)),
      max: Math.max(0, Math.round((ncc - proteins.min * 4 - fat.min * 9) / 4)),
    }
  }

  return {
    activity_level: getPacLevel(pac),
    ideal_weight:   idealWeight(heightCm),
    healthy_range:  healthyRange(heightCm),
    bmi,
    bmr,
    pac,
    formula,
    heightCm,
    weightKg,
    proteinBasisKg: plan && bmi != null && bmi >= ADJUSTED_WEIGHT_BMI ? Math.round(adjustedWeight(heightCm, weightKg)) : weightKg,
    maintenance:    ccc,
    energy:         ncc,
    netGoal:        ncc - ccc,      // what the day's net should come to
    goal:           plan?.goal ?? 'auto',
    burnOffset:     plan?.burnOffset || 0,
    proteins,
    carbs,
    fat,
    fibre:          isMale(gender) ? { min: 30, max: 50 } : { min: 25, max: 40 },
  }
}

/** Age from a birth year, as a whole number of years. */
export function ageFromBirthYear(birthYear, now = new Date()) {
  const y = Number(birthYear)
  if (!y || y < 1900) return null
  const age = now.getFullYear() - y
  return age > 0 && age < 120 ? age : null
}

/**
 * Builds the dietetics profile from stored config plus a weight reading.
 * `config` is the flat {key: value} map of tracker_config rows.
 */
export function dieteticsFromConfig(config, weightKg, date) {
  if (!config || !weightKg) return null
  const heightCm = Number(config.height_cm)
  const age      = ageFromBirthYear(config.birth_year)
  const gender   = config.gender
  if (!heightCm || !age || !gender) return null
  if (age < ADULT_AGE) return null   // the formula and BMI cut-offs are for adults

  // A dated change of formula or activity level wins from its date; before it, the original rules
  const basis = basisOn(config, date)
  const pac  = ACTIVITY_PAC[basis?.activity ?? config.activity_level] ?? ACTIVITY_PAC.lightly_active
  const rate = LOSS_RATES.find(r => r.id === config.loss_rate)
  return computeDietetics({
    age, gender, heightCm, weightKg, pac,
    deficitKcal: rate ? rate.deficit : DEFAULT_DEFICIT,
    plan: planOn(config, date),
    formula: basis?.formula || 'harris',
  })
}

export const isMinor = (config) => {
  const age = ageFromBirthYear(config?.birth_year)
  return age != null && age < ADULT_AGE
}

// How far the day's food is from the target, in the words that suit the goal.
// Only someone losing or on the default rule sees going over as a warning.
// Shared by the Food log and the Calories widget.
export function targetText(left, goal) {
  if (goal === 'gain') {
    if (left > 0) return { text: `${left} to go` }
    if (left >= -100) return { text: 'Goal reached' }
    return { text: `${Math.abs(left)} extra` }
  }
  if (left >= 0) return { text: `${left} left` }
  return { text: `${Math.abs(left)} over`, warn: goal !== 'keep' }
}
