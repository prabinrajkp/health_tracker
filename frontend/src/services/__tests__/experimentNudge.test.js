import { describe, it, expect } from 'vitest'
import { planSlots } from '../nudgeEngine.js'
import { deriveFacts } from '../nudgeFacts.js'
import { DEFAULT_WEIGHTS } from '../db.js'
import { makeSchedule } from '../experiments'

// Tuesday 3 Nov 2026, 9 AM. The test starts the next day, so day 1 is Wednesday 4 Nov.
const NOW = new Date(2026, 10, 3, 9, 0)
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (n) => ymd(new Date(2026, 10, 3 + n))

const exp = { v: 2, key: 'early_dinner', seed: 4242, cutoffMin: 21 * 60 + 15, guess: null, start: '2026-11-04' }

const raw = (config = {}) => ({
  config: { notification_mode: 'standard', reminders_on: 'true', score_weights: JSON.stringify(DEFAULT_WEIGHTS), ...config },
  diets: [], workouts: [], sleeps: [], scores: [], sick: [], streak: 0, timerStart: null, quests: null, nearBadges: [],
  waterMl: 0, waterGoalMl: 0,
})

const habitSlots = (config, extra = {}, ctx = {}) => planSlots(deriveFacts({ ...raw(config), ...extra }, NOW), ctx).filter(s => s.trigger === 'if_then' && s.detail === 'experiment')
// A walker below the target, so the steps nudge (15 points of stake) competes for the one nudge a day
const walker = () => ({ workouts: Array.from({ length: 7 }, (_, i) => ({ date: ymd(new Date(2026, 10, 3 - i - 1)), steps: 5000 })) })

const sched = makeSchedule(exp.seed, exp.start)
const isHabit = (date) => sched.some(p => p.habitDay === date)

describe('the habit-day reminder', () => {

  it('is booked only on habit days', () => {
    const slots = habitSlots({ experiment: JSON.stringify(exp) })
    expect(slots.length).toBeGreaterThan(0)
    for (const s of slots) expect(isHabit(s.date)).toBe(true)
  })

  it('looks the day up from the coin, three days ahead, not from today', () => {
    const booked = habitSlots({ experiment: JSON.stringify(exp) }).map(s => s.date).sort()
    const expected = [1, 2].map(addDays).filter(isHabit)   // the horizon is today and the next two days
    expect(booked).toEqual(expected)
  })

  it('says the habit in plain words, before the cutoff, and is never reworded', () => {
    const s = habitSlots({ experiment: JSON.stringify(exp) })[0]
    expect(s.body).toBe('Dinner by 9:15 PM.')
    expect(s.ai).toBe(false)
    const at = new Date(s.at)
    // Aimed an hour ahead; the engine keeps reminders two hours apart, so it may move earlier in the day
    const minutes = at.getHours() * 60 + at.getMinutes()
    expect(minutes).toBeGreaterThanOrEqual(15 * 60)
    expect(minutes).toBeLessThan(21 * 60 + 15)
  })

  it('sends nothing without an experiment, and nothing in quiet mode', () => {
    expect(habitSlots({})).toHaveLength(0)
    expect(habitSlots({ experiment: JSON.stringify(exp), notification_mode: 'quiet' })).toHaveLength(0)
  })

  it('stops the evidence nudge for the link being tested, and only while it is tested', () => {
    const pattern = { id: 'dinner_sleep', pref: 18 * 60, title: 'A pattern', body: 'b', why: 'w', purpose: 'p', facts: {}, route: '/' }
    const slotsOf = (config) => { const f = deriveFacts(raw(config), NOW); f.patterns = [pattern]; return planSlots(f, {}) }
    expect(slotsOf({}).some(s => s.trigger === 'evidence')).toBe(true)
    expect(slotsOf({ experiment: JSON.stringify(exp) }).some(s => s.trigger === 'evidence')).toBe(false)
    // another link is not silenced
    const other = { ...exp, key: 'dinner_walk' }
    expect(slotsOf({ experiment: JSON.stringify(other) }).some(s => s.trigger === 'evidence')).toBe(true)
  })

  it('ignores a damaged record', () => {
    expect(habitSlots({ experiment: '{"key":"nope"}' })).toHaveLength(0)
    expect(habitSlots({ experiment: 'garbage' })).toHaveLength(0)
  })

  it('wins the day against the steps nudge, and does not fade after earlier sends', () => {
    const expected = [1, 2].map(addDays).filter(isHabit)
    const recent = [{ trigger: 'if_then', at: NOW.getTime() - 3600e3 }, { trigger: 'if_then', at: NOW.getTime() - 20 * 3600e3 }, { trigger: 'if_then', at: NOW.getTime() - 40 * 3600e3 }]
    const slots = planSlots(deriveFacts({ ...raw({ experiment: JSON.stringify(exp) }), ...walker() }, NOW), { recent })
    const booked = slots.filter(s => s.trigger === 'if_then' && s.detail === 'experiment').map(s => s.date).sort()
    expect(booked).toEqual(expected)
    // the competing nudge is there on other days, so the test is not vacuous
    expect(slots.some(s => s.trigger === 'steps')).toBe(true)
  })

  it('is placed even on a day the engine has throttled ignored nudges', () => {
    const slots = planSlots(deriveFacts({ ...raw({ experiment: JSON.stringify(exp) }), ...walker() }, NOW), { rest: { throttled: true } })
    expect(slots.some(s => s.detail === 'experiment')).toBe(true)
  })

  it('drops the usual dinner reminder on a dinner habit day, and keeps it on a normal day', () => {
    const slots = planSlots(deriveFacts(raw({ experiment: JSON.stringify(exp) }), NOW), {})
    for (let n = 0; n < 7; n++) {
      const date = addDays(n)
      const hasDinner = slots.some(s => s.trigger === 'dinner' && s.date === date)
      expect(hasDinner).toBe(!isHabit(date))
    }
  })
  it('keeps the dinner reminder when the habit is not about dinner', () => {
    const walk = { ...exp, key: 'dinner_walk' }
    const slots = planSlots(deriveFacts(raw({ experiment: JSON.stringify(walk) }), NOW), {})
    expect(slots.filter(s => s.trigger === 'dinner').length).toBeGreaterThanOrEqual(6)
  })
})
