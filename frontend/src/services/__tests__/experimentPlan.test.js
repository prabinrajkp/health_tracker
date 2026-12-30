import { describe, it, expect } from 'vitest'
import { KINDS } from '../experiments'
import {
  cutoffFrom, headsUpFrom, logMoments, walkMinutesFrom, observedGap, previewFor, planFor, planOffers, reasonLines,
  MIN_DAYS, DEFAULT_HEADSUP, ADHERENCE,
} from '../experimentPlan'
import { shift } from '../experiments'

const TODAY = '2026-12-10'
const hm = (m) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`

// 40 days of logs. dinner(i) minutes, bed(i) minutes after noon (24h+ for after midnight), steps(i), walk(i), hours(i) of the night after day i
function history({ days = 40, dinner = () => 22 * 60, bed = () => 24 * 60 + 30, steps = () => 5000, walk = () => false, hours = () => 7, mealHours = [9, 13, 13, 21] } = {}) {
  const diets = [], workouts = [], sleeps = []
  for (let i = days; i >= 1; i--) {
    const date = shift(TODAY, -i), k = days - i
    diets.push({ date, meal_items: [...mealHours.slice(0, 3).map((h, j) => ({ mealType: ['breakfast', 'lunch', 'snacks'][j], time: `${String(h).padStart(2, '0')}:10`, label: 'x' })), { mealType: 'dinner', time: hm(dinner(k)), label: 'd' }], meal_times: { dinner: hm(dinner(k)) } })
    workouts.push({ date, steps: steps(k), post_dinner_walk: walk(k), post_dinner_walk_minutes: walk(k) ? 20 : 0 })
    sleeps.push({ date: shift(date, 1), sleep_time: hm(bed(k)), wake_time: '07:30', sleep_hours: hours(k) })
  }
  return { diets, workouts, sleeps, weights: [], nudges: [] }
}

describe('a cutoff from your own times', () => {
  const times = [20, 21, 21.5, 22, 22, 22.25, 22.5, 22.5, 22.75, 23].map(h => h * 60).concat([22 * 60, 22.5 * 60])
  it('is a time hit about one day in six, rounded up, with the true count', () => {
    const c = cutoffFrom(times, 17 * 60 + 30)
    expect(c.cutoffMin % 15).toBe(0)
    expect(c.hits).toBe(times.filter(v => v <= c.cutoffMin).length)
    expect(c.hits).toBeGreaterThanOrEqual(2)
    expect(c.hits / c.n).toBeLessThan(0.4)
    expect(c.cutoffMin).toBeLessThanOrEqual(c.usualMin - 30)
    expect(c.cutoffMin).toBeGreaterThanOrEqual(c.usualMin - 90)
  })
  it('needs enough days, and respects the floor', () => {
    expect(cutoffFrom(times.slice(0, MIN_DAYS - 1), 17 * 60 + 30)).toBeNull()
    expect(cutoffFrom(Array(12).fill(18 * 60), 17 * 60 + 30).cutoffMin).toBeGreaterThanOrEqual(17 * 60 + 30)
  })
  it('steps later until it was met twice', () => {
    const v = [...Array(10).fill(22 * 60), 21.25 * 60, 21 * 60]   // only two earlier times, both well before the median
    const c = cutoffFrom(v, 17 * 60 + 30)
    expect(c.hits).toBeGreaterThanOrEqual(2)
  })
})

describe('the hour to nudge', () => {
  it('is half past the busiest hour of your own log moments, before the last call', () => {
    const hours = [...Array(12).fill(13), ...Array(6).fill(9), ...Array(7).fill(18)]
    expect(headsUpFrom(hours, 21 * 60 + 15)).toBe(13 * 60 + 30)
  })
  it('falls back when there are too few moments or none in the window', () => {
    expect(headsUpFrom([13, 13, 13], 21 * 60)).toBe(DEFAULT_HEADSUP)
    expect(headsUpFrom(Array(20).fill(8), 21 * 60)).toBe(DEFAULT_HEADSUP)
  })
  it('counts meal times as logged, weigh-ins and notification taps over 28 days', () => {
    const raw = { diets: [{ date: '2026-12-01', meal_items: [{ time: '13:05' }, { time: '19:40' }] }], weights: [{ date: '2026-12-02', created_at: new Date(2026, 11, 2, 7, 30).toISOString() }], nudges: [{ date: '2026-12-03', response: 'tapped', at: new Date(2026, 11, 3, 14, 0).getTime() }, { date: '2026-12-03', response: 'ignored', at: new Date(2026, 11, 3, 15, 0).getTime() }] }
    expect(logMoments(raw, TODAY).sort((a, b) => a - b)).toEqual([7, 13, 14, 19])
    expect(logMoments(raw, '2027-03-01')).toEqual([])
  })
})

describe('the walk', () => {
  it('uses the median of past walks, or 15', () => {
    const w = [10, 20, 30].map((m, i) => ({ date: shift(TODAY, -i - 1), post_dinner_walk: true, post_dinner_walk_minutes: m }))
    expect(walkMinutesFrom(w, TODAY)).toBe(20)
    expect(walkMinutesFrom(w.slice(0, 2), TODAY)).toBe(15)
  })
})

describe('what your own days already hint', () => {
  it('needs 5 days on each side, then reports the gap in the outcome unit', () => {
    // dinner by 21:30 on 6 of 40 days, and those nights are an hour longer
    const early = (k) => k % 7 === 0
    const raw = history({ dinner: (k) => (early(k) ? 21 * 60 : 22.5 * 60), hours: (k) => (shift(TODAY, 0) && early(k - 0) ? 8 : 7) })
    // sleep after day k is in the row dated k+1: make it follow the habit day
    raw.sleeps = raw.sleeps.map((s, i) => ({ ...s, sleep_hours: early(i) ? 8 : 7 }))
    const g = observedGap('early_dinner', raw, TODAY, { cutoffMin: 21 * 60 + 30 })
    expect(g.a).toBeGreaterThanOrEqual(5)
    expect(g.gap).toBeCloseTo(1, 5)
    expect(observedGap('early_dinner', raw, TODAY, { cutoffMin: 19 * 60 }).gap).toBeNull()
  })
})

describe('what four weeks could show you', () => {
  const noisy = Array.from({ length: 28 }, (_, i) => 7 + ((i * 7) % 5 - 2) * 0.6)
  const steady = Array.from({ length: 28 }, (_, i) => 7 + ((i * 7) % 5 - 2) * 0.1)
  it('is larger when the cutoff is already reached on many normal days', () => {
    const a = previewFor('early_dinner', noisy, 0.1), b = previewFor('early_dinner', noisy, 0.5)
    expect(b.expected).toBeGreaterThan(a.expected)
    expect(a.expected).toBeGreaterThan(a.onPaper)
    expect(b.contrast).toBeCloseTo(ADHERENCE - 0.5, 6)
  })
  it('labels the chance against the smallest difference worth calling a difference', () => {
    expect(previewFor('early_dinner', steady, 0.1).label).toBe('likely')
    expect(previewFor('early_dinner', noisy, 0.3).label).toBe('unlikely')
  })
  it('needs ten days of the outcome', () => {
    expect(previewFor('early_dinner', noisy.slice(0, 9), 0.1)).toBeNull()
  })
})

describe('a whole plan, and the ranking', () => {
  const raw = history({ dinner: (k) => (22 * 60 + ((k * 11) % 9) * 10), mealHours: [9, 13, 13, 21] })
  it('gives a dinner plan with the counted hit rate, the heads-up hour and a preview', () => {
    const p = planFor('early_dinner', raw, TODAY)
    expect(p.cutoffMin).toBeGreaterThanOrEqual(17 * 60 + 30)
    expect(p.hits / p.n).toBeCloseTo(p.reach, 6)
    expect(p.headsUpMin % 60).toBe(30)
    expect(p.usualDinnerMin).toBeGreaterThan(21 * 60)
  })
  it('gives a walk plan from past walks, with an evening window', () => {
    const walky = history({ walk: (k) => k % 9 === 0 })
    const p = planFor('dinner_walk', walky, TODAY)
    expect(p.walkMinutes).toBe(20)
    expect(p.walkFromMin).toBe(p.usualDinnerMin + 30)
    expect(p.walkUntilMin).toBe(p.usualBedMin - 60)
    expect(p.n).toBe(28)
  })
  it('falls back with too little history', () => {
    const p = planFor('early_dinner', history({ days: 5 }), TODAY)
    expect(p.cutoffMin).toBeNull()
    expect(p.headsUpMin).toBe(DEFAULT_HEADSUP)
  })
  it('gives no lead to a gap too small to mean anything, and then prefers the test most likely to show a result', () => {
    const { offers } = planOffers({ config: { birth_year: '1990' }, ...raw, sick: [], history: [], now: new Date(`${TODAY}T12:00:00`) })
    const rank = { likely: 0, possible: 1, unlikely: 2 }
    const live = offers.filter(o => o.plan)
    for (const o of live) if (o.plan.gap.gap != null && Math.abs(o.plan.gap.gap) < KINDS[o.key].useful * 0.5) expect(o.plan.signal).toBe(0)
    // among equal signals the likelier label never comes after the less likely one
    for (let i = 1; i < live.length; i++) {
      if (live[i - 1].plan.signal === live[i].plan.signal) expect(rank[live[i - 1].plan.preview?.label] ?? 3).toBeLessThanOrEqual(rank[live[i].plan.preview?.label] ?? 3)
    }
  })
  it('ranks by signal and keeps hidden tests hidden', () => {
    const { offers, tie } = planOffers({ config: { birth_year: '1990' }, ...raw, sick: [], history: [], now: new Date(`${TODAY}T12:00:00`) })
    expect(offers.map(o => o.key).sort()).toEqual(['dinner_walk', 'early_dinner', 'early_night'])
    expect(offers.every(o => o.status === 'ready' ? !!o.plan : true)).toBe(true)
    expect(typeof tie).toBe('boolean')
    const minor = planOffers({ config: { birth_year: '2012' }, ...raw, sick: [], history: [], now: new Date(`${TODAY}T12:00:00`) })
    expect(minor.offers.find(o => o.key === 'early_dinner').status).toBe('hidden')
  })
})

describe('the words for the sheet', () => {
  it('says the counts and the label, and quotes a pattern only when there is one', () => {
    const plan = { cutoffMin: 21 * 60 + 15, hits: 5, n: 28, headsUpMin: 13 * 60 + 30, reach: 0.18, gap: { a: 6, b: 22, gap: 40 / 60 }, preview: { spread: 0.7, expected: 70 / 60, label: 'possible' } }
    const r = reasonLines('early_dinner', plan)
    expect(r.pattern).toMatch(/After dinners by 9:15 PM you slept about 40 min longer \(6 days against 22\)/)
    expect(r.time).toMatch(/Dinner by 9:15 PM. You have managed it on 5 of 28 days/)
    expect(r.preview).toMatch(/about 1 h 10 min or more. Possible/)
    expect(r.reminders).toMatch(/1:30 PM/)
    expect(reasonLines('early_dinner', { ...plan, gap: { a: 3, b: 30, gap: null } }).pattern).toBeUndefined()
  })
  it('does not put a number on a gap far smaller than a real difference', () => {
    const plan = { cutoffMin: 21 * 60 + 15, hits: 5, n: 28, headsUpMin: 13 * 60 + 30, gap: { a: 6, b: 22, gap: 1 / 60 }, preview: { spread: 0.7, expected: 70 / 60, label: 'possible' } }
    const r = reasonLines('early_dinner', plan)
    expect(r.pattern).toMatch(/about the same \(6 days against 22\)/)
    expect(r.pattern).not.toMatch(/1 min/)
  })
})
