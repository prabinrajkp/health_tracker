import { describe, it, expect } from 'vitest'
import {
  sleepWindowBefore, dinnerTargetOn, isLateForDinner, personalOn, enableTargets, disableTargets, withDinnerStart,
  asNight, regularityShare, usualDinner, isActive, periodsOf,
} from '../personalTargets'
import { computeScore } from '../scoring'
import { DEFAULT_WEIGHTS } from '../db'

const nights = (n, bed = '00:20', wake = '07:40', end = '2026-12-20') =>
  Array.from({ length: n }, (_, i) => {
    const d = new Date(end + 'T12:00:00'); d.setDate(d.getDate() - i)
    return { date: d.toISOString().slice(0, 10), sleep_time: bed, wake_time: wake, sleep_hours: 7.5 }
  })

describe('the sleep window', () => {
  it('is the median of earlier nights, counting small hours as after midnight', () => {
    const w = sleepWindowBefore('2026-12-21', nights(14))
    expect(w.bedMin).toBe(asNight(20))
    expect(w.wakeMin).toBe(460)
  })
  it('needs seven believable nights', () => {
    expect(sleepWindowBefore('2026-12-21', nights(6))).toBeNull()
    const junk = nights(10).map((n, i) => (i < 5 ? { ...n, sleep_hours: 45 } : n))
    expect(sleepWindowBefore('2026-12-21', junk)).toBeNull()
  })
  it('only looks at nights before the day being scored', () => {
    const logs = [...nights(14), { date: '2026-12-21', sleep_time: '05:00', wake_time: '12:00', sleep_hours: 7 }]
    expect(sleepWindowBefore('2026-12-21', logs).bedMin).toBe(asNight(20))
  })
  it('scores regularity in steps', () => {
    expect(regularityShare(30)).toBe(1)
    expect(regularityShare(-60)).toBe(0.5)
    expect(regularityShare(120)).toBe(0)
  })
})

describe('the stepping dinner target', () => {
  const dinner = { startMin: 22 * 60 + 10, from: '2026-12-01' }
  it('starts a little after the usual dinner and steps earlier each week', () => {
    expect(dinnerTargetOn(dinner, '2026-12-01').limit).toBe(22 * 60 + 40)
    expect(dinnerTargetOn(dinner, '2026-12-08').limit).toBe(22 * 60 + 25)
    expect(dinnerTargetOn(dinner, '2027-03-01').limit).toBe(21 * 60)   // meets the fixed rule in the end
  })
  it('never goes past the fixed 21:00 line', () => {
    expect(dinnerTargetOn(dinner, '2030-01-01').limit).toBe(21 * 60)
  })
  it('costs points only when later than the target, and only when the fixed rule would too', () => {
    const w = DEFAULT_WEIGHTS
    const late = { meal_times: { dinner: '22:30' }, meal_items: [] }
    const personal = { dinnerLimitMin: 22 * 60 + 40 }
    expect(computeScore(late, null, null, w).dietScore).toBe(0)       // 0 either way: floor at zero
    expect(isLateForDinner('22:30', personal)).toBe(false)
    expect(isLateForDinner('23:10', personal)).toBe(true)
    expect(isLateForDinner('22:30', null)).toBe(true)
  })
})

describe('the dated switch', () => {
  const diets = Array.from({ length: 8 }, (_, i) => ({ date: `2026-12-1${i}`, meal_items: [{ mealType: 'dinner', time: '22:10' }] }))
  it('is off until its date, so history is not rewritten', () => {
    const config = { personal_targets: enableTargets(diets, '2026-12-20') }
    expect(personalOn(config, '2026-12-19', nights(14))).toBeNull()
    expect(personalOn(config, '2026-12-21', nights(14)).window.bedMin).toBe(asNight(20))
  })
  it('takes the usual dinner as the start, and waits for enough dinners', () => {
    expect(usualDinner(diets, '2026-12-20')).toBe(22 * 60 + 10)
    expect(usualDinner(diets.slice(0, 2), '2026-12-20')).toBeNull()
    const config = { personal_targets: JSON.stringify({ from: '2026-12-01', dinnerStartMin: null, dinnerFrom: null }) }
    const next = periodsOf({ personal_targets: withDinnerStart(config, diets, '2026-12-20') })[0]
    expect(next.dinnerStartMin).toBe(22 * 60 + 10)
    expect(next.dinnerFrom).toBe('2026-12-20')
  })
  it('is null without it', () => {
    expect(personalOn({}, '2026-12-21', nights(14))).toBeNull()
  })
  it('turning it off ends a period: days before stay under the personal rules, days after use the fixed ones', () => {
    const on = { personal_targets: enableTargets(diets, '2026-12-01') }
    const off = { personal_targets: disableTargets(on, '2026-12-20') }
    expect(personalOn(off, '2026-12-19', nights(14))).not.toBeNull()   // an earlier day opened later is rescored the same way
    expect(personalOn(off, '2026-12-20', nights(14))).toBeNull()
    expect(personalOn(off, '2026-12-25', nights(14))).toBeNull()
    expect(isActive(off, '2026-12-10')).toBe(true)
    expect(isActive(off, '2026-12-21')).toBe(false)
  })
  it('turning it on again keeps the earlier period', () => {
    const on = { personal_targets: enableTargets(diets, '2026-12-01') }
    const off = { personal_targets: disableTargets(on, '2026-12-10') }
    const again = { personal_targets: enableTargets(diets, '2026-12-20', off.personal_targets) }
    expect(periodsOf(again)).toHaveLength(2)
    expect(isActive(again, '2026-12-05')).toBe(true)
    expect(isActive(again, '2026-12-15')).toBe(false)
    expect(isActive(again, '2026-12-21')).toBe(true)
  })
  it('still reads the first version, which stored one period', () => {
    const legacy = { personal_targets: JSON.stringify({ from: '2026-12-01', dinnerStartMin: null, dinnerFrom: null }) }
    expect(isActive(legacy, '2026-12-05')).toBe(true)
    expect(isActive(legacy, '2026-11-30')).toBe(false)
  })
})
