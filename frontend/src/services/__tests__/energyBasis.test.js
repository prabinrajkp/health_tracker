import { describe, it, expect } from 'vitest'
import { computeBmr, dieteticsFromConfig, computeDietetics, adjustedWeight, ACTIVITY_PAC } from '../dietetics'
import { basisOn, withBasisEntry, startingBasis, LONG_AGO } from '../energyBasis'
import { recalcPlan } from '../recalc'
import { planOn } from '../bodyGoal'
import { suggestActivity } from '../activityLevel'
import { computeNet, partialBelow } from '../energy'

const config = {
  height_cm: '172', birth_year: String(new Date().getFullYear() - 34), gender: 'male', activity_level: 'very_active', loss_rate: 'aggressive',
  body_goal_history: JSON.stringify([{ from: '2026-06-01', goal: 'lose', pace: 'aggressive', muscle: true, fasting: true, maintenanceOffset: -420, burnOffset: -310 }]),
}

describe('Mifflin–St Jeor', () => {
  it('is about 10% lower than Harris–Benedict for a heavier man, and the original is unchanged by default', () => {
    const mifflin = computeBmr(34, 'male', 172, 92.4, 'mifflin')
    const harris  = computeBmr(34, 'male', 172, 92.4)
    expect(mifflin).toBe(1834)
    expect(harris).toBe(computeBmr(34, 'male', 172, 92.4, 'harris'))
    expect(mifflin / harris).toBeGreaterThan(0.88)
    expect(mifflin / harris).toBeLessThan(0.96)
  })
  it('has the female constant', () => {
    expect(computeBmr(40, 'female', 165, 70, 'mifflin')).toBe(Math.round(700 + 1031.25 - 200 - 161))
  })
})

describe('a dated energy basis', () => {
  const day = '2026-12-10'
  it('is the original formula and the Settings activity level until a change is dated', () => {
    const before = dieteticsFromConfig(config, 92.4, day)
    expect(before.formula).toBe('harris')
    expect(before.pac).toBe(ACTIVITY_PAC.very_active)
  })
  it('applies from its date and not before, so old days are not rewritten', () => {
    const r = recalcPlan(config, '2026-12-20', { formula: 'mifflin', activity: 'moderately_active' })
    const next = { ...config, ...Object.fromEntries(Object.entries(r.config)) }
    const old = dieteticsFromConfig(next, 92.4, '2026-12-10')
    const orig = dieteticsFromConfig(config, 92.4, '2026-12-10')
    expect(old.maintenance).toBe(orig.maintenance)
    expect(old.energy).toBe(orig.energy)
    // the day after: new formula, new activity, and no correction left over
    const after = dieteticsFromConfig(next, 92.4, '2026-12-21')
    expect(after.formula).toBe('mifflin')
    expect(after.pac).toBe(ACTIVITY_PAC.moderately_active)
    expect(after.maintenance).toBe(Math.round(1834 * 1.55))
    expect(planOn(next, '2026-12-21').maintenanceOffset).toBe(0)
    expect(planOn(next, '2026-12-21').burnOffset).toBe(0)
    // and the correction in force on earlier days is still there
    expect(planOn(next, '2026-12-10').maintenanceOffset).toBe(-420)
  })
  it('changes the activity level in Settings without moving earlier days', () => {
    const r = recalcPlan(config, '2026-12-20', { formula: 'mifflin', activity: 'moderately_active' })
    const next = { ...config, ...r.config, activity_level: 'lightly_active' }
    expect(dieteticsFromConfig(next, 92.4, '2026-12-10').pac).toBe(ACTIVITY_PAC.very_active)
  })
  it('can be undone exactly', () => {
    const r = recalcPlan(config, '2026-12-20', { formula: 'mifflin', activity: 'moderately_active' })
    expect(r.undo.energy_basis_history).toBeNull()
    expect(r.undo.body_goal_history).toBe(config.body_goal_history)
    expect(r.undo.activity_level).toBe('very_active')
  })
  it('works for someone with no body goal', () => {
    const auto = { ...config, body_goal_history: undefined }
    const r = recalcPlan(auto, '2026-12-20', { formula: 'mifflin', activity: 'lightly_active' })
    expect(r.config.body_goal_history).toBeUndefined()
    expect(basisOn(r.config, '2026-12-25').formula).toBe('mifflin')
    expect(basisOn(r.config, '2026-12-01').formula).toBe('harris')
  })
  it('starts a new person on Mifflin from the beginning', () => {
    const c = { ...config, energy_basis_history: startingBasis('lightly_active'), body_goal_history: undefined }
    expect(dieteticsFromConfig(c, 80, '2026-01-01').formula).toBe('mifflin')
    expect(basisOn(c, '2030-01-01').from).toBe(LONG_AGO)
  })
  it('keeps one entry a day', () => {
    const h = withBasisEntry(withBasisEntry([], '2026-12-20', { formula: 'harris', activity: 'a' }), '2026-12-20', { formula: 'mifflin', activity: 'b' })
    expect(h).toHaveLength(1)
    expect(h[0].formula).toBe('mifflin')
  })
})

describe('protein on an adjusted weight', () => {
  it('uses the weight at BMI 25 plus a quarter of the excess', () => {
    expect(adjustedWeight(172, 92.4)).toBeCloseTo(78.6, 0)
    expect(adjustedWeight(172, 70)).toBe(70)
  })
  it('gives about 95 to 120 g for a heavy person who is losing weight and building muscle', () => {
    const d = computeDietetics({ age: 34, gender: 'male', heightCm: 172, weightKg: 92.4, pac: 1.55, formula: 'mifflin',
      plan: { goal: 'lose', pace: 'aggressive', muscle: true, fasting: true } })
    expect(d.proteins.min).toBeGreaterThanOrEqual(92)
    expect(d.proteins.min).toBeLessThanOrEqual(96)
    expect(d.proteins.max).toBeGreaterThanOrEqual(116)
    expect(d.proteins.max).toBeLessThanOrEqual(120)
  })
  it('leaves the old per-kilo ranges for a BMI under 30', () => {
    const d = computeDietetics({ age: 30, gender: 'male', heightCm: 180, weightKg: 80, pac: 1.55, plan: { goal: 'lose', muscle: true, fasting: true } })
    expect(d.proteins).toEqual({ min: 128, max: 160 })
  })
})

describe('the activity level a person really has', () => {
  const now = new Date('2026-12-24T12:00:00')
  const days = (steps, sessionEvery) => Array.from({ length: 28 }, (_, i) => {
    const d = new Date(now); d.setDate(d.getDate() - (i + 1))
    return { date: d.toISOString().slice(0, 10), steps, exercise_done: sessionEvery ? i % sessionEvery === 0 : false }
  })
  it('suggests moderate for 6,200 steps and five sessions a week', () => {
    const s = suggestActivity({ workouts: days(6200, 2).map((w, i) => ({ ...w, exercise_done: i % 7 < 5 })), current: 'very_active', now })
    expect(s.level).toBe('moderately_active')
    expect(s.changes).toBe(true)
    expect(s.sessionsPerWeek).toBeCloseTo(5, 0)
  })
  it('suggests very active for someone who really is', () => {
    expect(suggestActivity({ workouts: days(12000, 1), current: 'very_active', now }).changes).toBe(false)
  })
  it('says nothing without enough days', () => {
    expect(suggestActivity({ workouts: days(6200, 2).slice(0, 8), current: 'very_active', now })).toBeNull()
  })
  it('does not flip a person who sits on a boundary', () => {
    // 7,500 steps is the line between light and moderate: neither answer is clear, so the setting stays
    const near = days(7450, 2).map((w, i) => ({ ...w, exercise_done: i % 7 < 1 }))
    expect(suggestActivity({ workouts: near, current: 'lightly_active', now }).changes).toBe(false)
    expect(suggestActivity({ workouts: near, current: 'moderately_active', now }).changes).toBe(false)
  })
  it('never second-guesses "athlete"', () => {
    expect(suggestActivity({ workouts: days(6200, 2), current: 'athlete', now }).changes).toBe(false)
  })
})

describe('partly logged days', () => {
  const dietetics = { bmr: 1830, netGoal: -600, goal: 'lose' }
  const meals = (kcal) => ({
    meal_items: [
      { mealType: 'lunch', label: 'a', portions: 1, kcalPerPortion: kcal / 2 },
      { mealType: 'dinner', label: 'b', portions: 1, kcalPerPortion: kcal / 2 },
    ],
  })
  const day = (kcal, extra = {}) => computeNet({ diet: meals(kcal), workout: null, dietetics, date: '2026-12-20', today: '2026-12-24', ...extra })
  it('flags a day under half the resting rate, and leaves it out of the comparison', () => {
    const below = partialBelow(1830, null)
    expect(below).toBe(915)
    expect(day(800, { partialBelow: below }).partial).toBe(true)
    expect(day(800, { partialBelow: below }).counts).toBe(false)
    expect(day(1900, { partialBelow: below }).counts).toBe(true)
  })
  it('uses the person’s own usual day when that is higher', () => {
    expect(partialBelow(1830, 3000)).toBe(1500)
    expect(partialBelow(1830, 1700)).toBe(915)
  })
  it('counts the day once the person says it was everything', () => {
    expect(day(800, { partialBelow: 915, confirmed: true }).counts).toBe(true)
  })
  it('behaves exactly as before when no threshold is given', () => {
    expect(day(800).counts).toBe(true)
    expect(day(800).partial).toBe(false)
  })
})
