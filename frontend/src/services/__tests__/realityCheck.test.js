import { describe, it, expect } from 'vitest'
import { buildReality, detectPlateau, slopeStats, causesFor, GATES } from '../realityCheck'
import { forecastWeight, weeksToTarget, scenarioTable, describeWeeks } from '../weightForecast'
import { makeUser } from './helpers/synthetic'

describe('the reality check', () => {
  it('waits for enough days, weigh-ins and span', () => {
    const u = makeUser({ days: 14 })
    const r = buildReality({ days: u.days, weights: u.weights })
    expect(r.ready).toBe(false)
    expect(r.need).toEqual(GATES.basic)
  })

  it('leaves a working estimate alone: it must not correct a formula that is right', () => {
    // Eats 2,300 and the estimate says maintenance is 2,800, so the weight falls about 0.45 kg a week: true.
    const u = makeUser({ days: 70, trueMaintenance: 2800, appBurn: 2800, intake: 2300, weightNoise: 0.3 })
    const r = buildReality({ days: u.days, weights: u.weights })
    expect(r.ready).toBe(true)
    expect(Math.abs(r.workingMaintenance - 2800)).toBeLessThan(250)
    expect(r.suggestion).toBeNull()
  })

  it('finds the true maintenance when the app overestimates the burn', () => {
    // Real maintenance is 2,300 and the app believes 3,600: the weight is flat while the logs predict a big loss
    const u = makeUser({ days: 70, trueMaintenance: 2300, appBurn: 3600, intake: 2300, bmr: 1900 })
    const r = buildReality({ days: u.days, weights: u.weights })
    expect(r.ready).toBe(true)
    expect(Math.abs(r.workingMaintenance - 2300)).toBeLessThan(250)
    expect(r.suggestion).not.toBeNull()
    expect(r.suggestion.burnOffset).toBeLessThan(0)
    expect(r.suggestion.wide).toBe(true)
  })

  it('replay: after the suggested correction the expected change matches the scale within 0.3 kg a week', () => {
    for (const seed of [1, 2, 3]) {
      const u = makeUser({ seed, days: 70, trueMaintenance: 2300, appBurn: 3600, intake: 2300 })
      const r = buildReality({ days: u.days, weights: u.weights })
      const burn = 3600 + r.suggestion.burnOffset
      const expected = (r.avgEaten - burn) * 7 / 7700
      expect(Math.abs(expected - r.actualKgPerWeek)).toBeLessThan(0.3)
    }
  })

  it('never says a person burns less than they do at rest, whatever the logs add up to', () => {
    // Only 60% of the food is written down, so the logs imply a maintenance under the resting rate
    const u = makeUser({ days: 70, trueMaintenance: 3000, appBurn: 3600, intake: 3000, logged: 0.55, bmr: 2200 })
    const r = buildReality({ days: u.days, weights: u.weights })
    expect(r.belowResting).toBe(true)
    expect(r.suggestion.atFloor).toBe(true)
    expect(3600 + r.suggestion.burnOffset).toBeGreaterThanOrEqual(2200)
  })

  it('keeps the maintenance offset within 20% of the formula and never aims below the floor', () => {
    const u = makeUser({ days: 70, trueMaintenance: 2000, appBurn: 3600, intake: 2000, bmr: 1900, formulaBase: 3500, goalKcal: -825 })
    const r = buildReality({ days: u.days, weights: u.weights, floorKcal: 1500 })
    expect(Math.abs(r.suggestion.maintenanceOffset)).toBeLessThanOrEqual(700)
    expect(r.suggestion.targetAfter).toBeGreaterThanOrEqual(1500)
  })

  it('does not suggest what is already applied', () => {
    const u = makeUser({ days: 70, trueMaintenance: 2300, appBurn: 3600, intake: 2300 })
    const first = buildReality({ days: u.days, weights: u.weights })
    const again = buildReality({ days: u.days, weights: u.weights, current: first.suggestion })
    expect(again.suggestion).toBeNull()
  })

  it('does not widen past 20% without six weeks of evidence', () => {
    const u = makeUser({ days: 30, trueMaintenance: 2300, appBurn: 3600, intake: 2300 })
    const r = buildReality({ days: u.days, weights: u.weights })
    if (r.suggestion) expect(r.strong).toBe(false)
    if (r.suggestion) expect(Math.abs(r.suggestion.burnOffset)).toBeLessThanOrEqual(Math.round(3600 * 0.2) + 1)
  })

  it('says three plain things, none of them an accusation', () => {
    const causes = causesFor({ reality: {}, activity: { changes: true, label: 'Moderately active', currentLabel: 'Very active' }, formulaIsMifflin: false })
    expect(causes.map(c => c.id)).toEqual(['activity', 'logs', 'noise'])
    expect(causes.every(c => !/lying|wrong|cheat/i.test(c.text))).toBe(true)
  })
})

describe('plateau', () => {
  it('notices six flat weeks against an expected loss, and stays quiet when weight is moving', () => {
    const flat = makeUser({ days: 56, trueMaintenance: 2300, intake: 2300, appBurn: 3600 })
    expect(detectPlateau({ weights: flat.weights, expectedKgPerWeek: -1.2, goal: 'lose' })).not.toBeNull()
    const moving = makeUser({ days: 56, trueMaintenance: 3000, intake: 2300, appBurn: 3000 })
    expect(detectPlateau({ weights: moving.weights, expectedKgPerWeek: -0.6, goal: 'lose' })).toBeNull()
  })
  it('does nothing for keep, or when no loss was expected', () => {
    const flat = makeUser({ days: 56, trueMaintenance: 2300, intake: 2300 })
    expect(detectPlateau({ weights: flat.weights, expectedKgPerWeek: -1.2, goal: 'keep' })).toBeNull()
    expect(detectPlateau({ weights: flat.weights, expectedKgPerWeek: -0.05, goal: 'lose' })).toBeNull()
  })
})

describe('slope', () => {
  it('measures a steady fall', () => {
    const w = Array.from({ length: 20 }, (_, i) => ({ date: `2026-01-${String(i + 1).padStart(2, '0')}`, weight_kg: 100 - i * 0.1 }))
    expect(slopeStats(w).slope).toBeCloseTo(-0.1, 5)
  })
})

describe('the weight forecast', () => {
  const now = new Date('2026-03-30T12:00:00')
  it('needs eight weigh-ins in four weeks', () => {
    const u = makeUser({ days: 20, weighEvery: 7 })
    expect(forecastWeight(u.weights, now).ready).toBe(false)
  })
  it('shows a level and a range, never a trend', () => {
    const u = makeUser({ days: 84, trueMaintenance: 2300, intake: 2300, weighEvery: 2 })
    const f = forecastWeight(u.weights, new Date('2026-03-29T12:00:00'))
    expect(f.ready).toBe(true)
    expect(f.halfWidth).toBeGreaterThanOrEqual(1)
    expect(Math.abs(f.level - 100)).toBeLessThan(1.2)
    expect(f.low).toBeLessThan(f.level)
    expect(f.high).toBeGreaterThan(f.level)
    expect(f).not.toHaveProperty('slope')
  })
  it('replay: the 14-day-ahead error stays at or under 0.5 kg on a steady person', () => {
    const errs = []
    for (const seed of [1, 2, 3, 4, 5]) {
      const u = makeUser({ seed, days: 112, trueMaintenance: 2300, intake: 2300, weighEvery: 2, weightNoise: 0.5 })
      for (let t = 56; t <= 90; t += 7) {
        const at = new Date(`2026-01-05T12:00:00`); at.setDate(at.getDate() + t)
        const f = forecastWeight(u.weights.filter(w => w.date <= at.toISOString().slice(0, 10)), at)
        errs.push(Math.abs(f.level - u.trueKg[t + 14]))
      }
    }
    expect(errs.reduce((s, e) => s + e, 0) / errs.length).toBeLessThanOrEqual(0.5)
  })
})

describe('time to target', () => {
  it('matches the 7,700 rule when nothing adapts', () => {
    expect(weeksToTarget({ startKg: 95, targetKg: 75, deficit: 500 }).weeks).toBeCloseTo(44, 1)
    expect(weeksToTarget({ startKg: 95, targetKg: 75, deficit: 1000 }).weeks).toBeCloseTo(22, 1)
  })
  it('slows down as maintenance falls, and may never arrive', () => {
    // 20 kg to lose; each kilo lost lowers maintenance by 15 kcal, so a 500 kcal deficit can only ever lose 33 kg
    expect(Math.round(weeksToTarget({ startKg: 95, targetKg: 75, deficit: 500, kcalPerKg: 15 }).weeks)).toBe(67)
    expect(Math.round(weeksToTarget({ startKg: 95, targetKg: 75, deficit: 750, kcalPerKg: 15 }).weeks)).toBe(37)
    expect(Math.round(weeksToTarget({ startKg: 95, targetKg: 75, deficit: 1000, kcalPerKg: 20 }).weeks)).toBe(28)
    // At 20 kcal per kilo, a 350 kcal deficit can only ever lose 17.5 kg, so 75 kg is never reached
    const never = weeksToTarget({ startKg: 95, targetKg: 75, deficit: 350, kcalPerKg: 20 })
    expect(never.never).toBe(true)
    expect(never.levelOffKg).toBeCloseTo(77.5, 1)
  })
  it('shows only the deficits, with no intake, when the logs are too low to build one on', () => {
    const rows = scenarioTable({ startKg: 95, targetKg: 75, working: null })
    expect(rows.every(r => r.offered && r.intake == null)).toBe(true)
  })
  it('does not offer a row that would mean eating under the floor', () => {
    const rows = scenarioTable({ startKg: 95, targetKg: 75, working: 1950, floorKcal: 1500 })
    expect(rows.find(r => r.deficit === 500).offered).toBe(false)   // 1,450
    const roomy = scenarioTable({ startKg: 95, targetKg: 75, working: 3000, floorKcal: 1500 })
    expect(roomy.every(r => r.offered)).toBe(true)
    expect(describeWeeks(roomy[0])).toMatch(/weeks|level off/)
  })
})
