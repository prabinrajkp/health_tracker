import { describe, it, expect } from 'vitest'
import { sleepCard, dinnerCard, bedZones, fastingCard, caloriesCard } from '../ruleModel'
import { pinnedDefaultKeys, DEFAULT_BY_KEY, UNPIN_FLAG } from '../reminderDefaults'
import { dinnerStartOf, dinnerLimitOn, asNight, toMin } from '../personalTargets'
import { DEFAULT_WEIGHTS } from '../db'

const W = DEFAULT_WEIGHTS
const win = { bedMin: asNight(toMin('00:50')), wakeMin: toMin('07:40') }
const night = { sleep_time: '01:05', wake_time: '08:55', sleep_hours: 7.8, screen_time_hours: 0.4 }

describe('the Sleep card, in each state', () => {
  it('rules off: the fixed rule only, nothing of yours', () => {
    const c = sleepCard({ weights: W, personal: null, last: null, switchOn: false })
    expect(c.mode).toBe('fixed')
    expect(c.bed.yours).toBeNull()
    expect(c.bed.zones.yoursFull).toBeNull()
    expect(c.bed.fixed).toMatch(/10 PM to 11:30 PM pays full/)
  })

  it('switched on but too few nights: says how many, and scores by the fixed rule alone', () => {
    const c = sleepCard({ weights: W, personal: null, nights: 4, switchOn: true })
    expect(c.mode).toBe('building')
    expect(c.building).toEqual({ have: 4, need: 7 })
  })

  it('on with a usual: both rules, the new bedtime zones, and what last night earned under each', () => {
    const c = sleepCard({ weights: W, personal: { window: win, bedV2: true }, last: night, switchOn: true })
    expect(c.mode).toBe('personal')
    expect(c.bed.yours).toMatch(/From 10 PM up to 45 min past your usual 12:50 AM pays full/)
    expect(c.bed.zones.yoursFull).toEqual([22 * 60, asNight(toMin('00:50')) + 45])
    expect(c.bed.last).toMatchObject({ kind: 'full', points: 10 })
    expect(c.wake.last).toMatchObject({ kind: 'half', points: 4 })      // 08:55 is 75 minutes past the usual 07:40
    expect(c.hours.last.text).toMatch(/7\.8 h − 0\.4 h screen = 7\.4 h · full · 12 pts/)
    expect(c.late.last.applied).toBe(false)
  })

  it('before the bedtime change, the zones are the symmetric ones', () => {
    const z = bedZones({ usual: win.bedMin, v2: false })
    expect(z.yoursFull).toEqual([win.bedMin - 45, win.bedMin + 45])
    expect(z.yoursHalf).toHaveLength(2)
  })

  it('no usual wake time yet: the wake rule shows the fixed line alone', () => {
    const c = sleepCard({ weights: W, personal: { window: { bedMin: win.bedMin, wakeMin: null }, bedV2: true }, switchOn: true })
    expect(c.wake.yours).toBeNull()
    expect(c.wake.fixed).toMatch(/By 8 AM full/)
  })

  it('says what a very late night cost, and that only a night past the usual counts', () => {
    const c = sleepCard({ weights: W, personal: { window: win, bedV2: true }, last: { ...night, sleep_time: '03:30' }, switchOn: true })
    expect(c.late.last.applied).toBe(true)
    expect(c.late.last.text).toMatch(/cost 8 pts/)
    expect(c.late.yours).toMatch(/after midnight that is also 90\+ min past your usual/)
  })

  it('reads the points the person has saved, not the defaults', () => {
    const c = sleepCard({ weights: { ...W, sleep: { sleep_before_1130: 6, seven_plus_hours: 14, wake_by_7: 4 } }, personal: null, last: night })
    expect(c.bed.max).toBe(6)
    expect(c.hours.max).toBe(14)
  })
})

describe('the late dinner part of the Diet card', () => {
  it('fixed rule only: a dinner from 21:00 costs points, 21:00 itself included', () => {
    const c = dinnerCard({ weights: W, personal: null, lastDinnerMin: 21 * 60 })
    expect(c.summary).toBe('A dinner from 9 PM costs points.')
    expect(c.stepping).toBe(false)
    expect(c.last.late).toBe(true)
    expect(dinnerCard({ weights: W, personal: null, lastDinnerMin: 20 * 60 + 59 }).last.late).toBe(false)
  })

  it('a stepping limit: the ladder runs to 21:00, and only a dinner past that day\'s limit is late', () => {
    const personal = { dinnerLimitMin: 22 * 60 + 15, dinnerTargetMin: 21 * 60 + 45 }
    const c = dinnerCard({ weights: W, personal, lastDinnerMin: 22 * 60 })
    expect(c.stepping).toBe(true)
    expect(c.steps.map(s => s.min)).toEqual([22 * 60 + 15, 22 * 60, 21 * 60 + 45, 21 * 60])
    expect(c.steps[3].when).toBe('in 5 weeks')
    expect(c.last.late).toBe(false)
    expect(dinnerCard({ weights: W, personal, lastDinnerMin: 22 * 60 + 30 }).last.late).toBe(true)
  })

  it('judges the last dinner against its own day\'s limit, not today\'s', () => {
    const personal = { dinnerLimitMin: 21 * 60 + 30 }
    expect(dinnerCard({ weights: W, personal, lastDinnerMin: 21 * 60 + 40, lastDinnerLimit: 22 * 60 }).last.late).toBe(false)
    expect(dinnerCard({ weights: W, personal, lastDinnerMin: 21 * 60 + 40, lastDinnerLimit: null }).last.late).toBe(true)
  })

  it('once the steps reach 21:00 there is no ladder and the text says so', () => {
    const c = dinnerCard({ weights: W, personal: { dinnerLimitMin: 21 * 60, dinnerTargetMin: 21 * 60 }, lastDinnerMin: null })
    expect(c.stepping).toBe(false)
    expect(c.detail).toMatch(/reached the fixed rule/)
    expect(c.last).toBeNull()
  })
})

describe('the other cards', () => {
  it('fasting and calories say what the saved points say', () => {
    expect(fastingCard({ weights: { ...W, fasting: { target_hours: 14, min_hours: 10, max_points: 12 } } }).text).toBe('Dinner to breakfast. Nothing under 10 h, about 95% at 14 h, full at 16 h.')
    expect(caloriesCard({ weights: W }).text).toMatch(/within 10% of your target, nothing beyond 35%/)
  })
})

describe('reading a dinner the way the score does', () => {
  it('takes the start of dinner, not the last thing added', () => {
    const diet = { meal_items: [{ mealType: 'dinner', time: '21:40' }, { mealType: 'dinner', time: '21:00' }] }
    expect(dinnerStartOf(diet)).toBe('21:00')
    expect(dinnerStartOf({ meal_times: { dinner: '20:30' } })).toBe('20:30')
    expect(dinnerStartOf({ dinner_time: '19:45' })).toBe('19:45')
    expect(dinnerStartOf(null)).toBeNull()
  })
  it('lets a real dinner log override a "starting dinner" tap made far too early', () => {
    const item = (time) => ({ mealType: 'dinner', time })
    // tapped at 15:08, ate at 22:30: the stamp was a mistake
    expect(dinnerStartOf({ meal_times: { dinner: '15:08' }, dinner_time: '15:08', dinner_stamp: '15:08', meal_items: [item('22:30')] })).toBe('22:30')
    // tapped at 21:00, the first item logged at 21:20: the stamp is the start of dinner
    expect(dinnerStartOf({ meal_times: { dinner: '21:00' }, dinner_time: '21:00', dinner_stamp: '21:00', meal_items: [item('21:20')] })).toBe('21:00')
    // the same early time typed in by hand carries no stamp, so it is left alone
    expect(dinnerStartOf({ meal_times: { dinner: '15:08' }, dinner_time: '15:08', meal_items: [item('22:30')] })).toBe('15:08')
    // a stamp that was later edited is no longer a stamp
    expect(dinnerStartOf({ meal_times: { dinner: '21:30' }, dinner_time: '21:30', dinner_stamp: '15:08', meal_items: [item('22:45')] })).toBe('21:30')
    // a stamp with no meal logged yet stands
    expect(dinnerStartOf({ meal_times: { dinner: '20:50' }, dinner_time: '20:50', dinner_stamp: '20:50', meal_items: [] })).toBe('20:50')
  })

  it('has no limit on a day without a stepping target', () => {
    expect(dinnerLimitOn({}, '2026-12-30')).toBeNull()
    const cfg = { personal_targets: JSON.stringify({ periods: [{ from: '2026-12-01', until: null, dinnerStartMin: 1305, dinnerFrom: '2026-12-01' }] }) }
    expect(dinnerLimitOn(cfg, '2026-12-01')).toBe(1305 + 30)
    expect(dinnerLimitOn(cfg, '2026-11-20')).toBeNull()
  })
})

describe('clearing times nobody chose, once', () => {
  const rows = [{ key: 'bed_time', value: '23:00' }, { key: 'wake_time', value: '07:30' }, { key: 'dinner_reminder_time', value: '20:00' }, { key: 'lunch_reminder_time', value: '12:45' }]
  it('clears a saved time equal to its default and keeps a chosen one', () => {
    expect(pinnedDefaultKeys(rows, null).sort()).toEqual(['bed_time', 'dinner_reminder_time'])
  })
  it('does nothing once it has run, so a time chosen later is kept even if it equals a default', () => {
    expect(pinnedDefaultKeys(rows, { key: UNPIN_FLAG, value: 'done' })).toEqual([])
  })
  it('knows every default', () => {
    expect(Object.keys(DEFAULT_BY_KEY).sort()).toEqual(['bed_time', 'dinner_reminder_time', 'evening_log_time', 'lunch_reminder_time', 'wake_time'])
  })
})
