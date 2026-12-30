import { describe, it, expect } from 'vitest'
import { planSlots } from '../nudgeEngine.js'
import { deriveFacts } from '../nudgeFacts.js'
import { DEFAULT_WEIGHTS } from '../db.js'
import { makeSchedule, readyDate } from '../experiments'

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
    const booked = [...new Set(habitSlots({ experiment: JSON.stringify(exp) }).map(s => s.date))].sort()
    const expected = [1, 2].map(addDays).filter(isHabit)   // the horizon is today and the next two days
    expect(booked).toEqual(expected)
  })

  it('sends a heads-up for planning and a last call for doing, in that order, on each habit day', () => {
    const day = habitSlots({ experiment: JSON.stringify(exp) }).filter(s => s.date === [1, 2].map(addDays).find(isHabit))
    expect(day.map(s => s.kind || s.title)).toEqual(expect.arrayContaining(['Tonight is a habit day', 'Dinner by 9:15 PM']))
    const [first, second] = [...day].sort((a, b) => a.at - b.at)
    expect(first.title).toBe('Tonight is a habit day')
    expect(second.title).toBe('Dinner by 9:15 PM')
    expect(second.body).toBe('55 minutes to go.')
  })

  it('words only the heads-up by AI, and puts the button on the last call', () => {
    const day = habitSlots({ experiment: JSON.stringify(exp) })
    const heads = day.find(s => s.title === 'Tonight is a habit day'), last = day.find(s => s.title === 'Dinner by 9:15 PM')
    expect(heads.ai).toBe(true)
    expect(heads.action).toBeNull()
    expect(last.ai).toBe(false)
    expect(last.action).toMatchObject({ type: 'exp_dinner', title: 'Starting dinner now' })
    // the last call is aimed 55 minutes before the cutoff and kept close to it
    const m = new Date(last.at).getHours() * 60 + new Date(last.at).getMinutes()
    expect(m).toBeGreaterThanOrEqual(21 * 60 + 15 - 55 - 15)
    expect(m).toBeLessThanOrEqual(21 * 60 + 15 - 55 + 10)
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
    const booked = [...new Set(slots.filter(s => s.trigger === 'if_then' && s.detail === 'experiment').map(s => s.date))].sort()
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

  it('is silent for a day the person said "not today", and when reminders are switched off', () => {
    const date = [1, 2].map(addDays).find(isHabit)
    expect(habitSlots({ experiment: JSON.stringify({ ...exp, declined: [date] }) }).some(s => s.date === date)).toBe(false)
    expect(habitSlots({ experiment: JSON.stringify({ ...exp, reminders: false }) })).toHaveLength(0)
  })

  it('drops the usual bedtime reminder on an early-night habit day, so the last call has room', () => {
    const night = { ...exp, key: 'early_night', cutoffMin: 24 * 60 }
    const slots = planSlots(deriveFacts(raw({ experiment: JSON.stringify(night) }), NOW), {})
    const dates = [0, 1, 2].map(addDays)
    for (const date of dates) {
      const bedtime = slots.some(s => s.trigger === 'bedtime' && s.date === date)
      expect(bedtime).toBe(!isHabit(date))
    }
    // a day when the person already started the sleep timer is not reminded either
    const last = slots.find(s => s.detail === 'experiment' && s.title.startsWith('Asleep by'))
    if (last) expect(last.action).toMatchObject({ type: 'sleep_start' })
  })

  it('books a result-ready note for the morning after the last pair, only when no day was lost', () => {
    const ready = readyDate(exp)
    const near = { ...exp, start: addDays(-28) }        // so that the result date falls inside the horizon
    const nd = readyDate(near)
    const make = (e, extra = {}) => planSlots(deriveFacts({ ...raw({ experiment: JSON.stringify(e) }), ...extra }, NOW), {}).filter(s => s.kind === 'result' || s.title === 'Your experiment has finished')
    expect(nd >= addDays(0) && nd <= addDays(2)).toBe(true)
    expect(make(near).length).toBe(1)
    expect(make({ ...near, away: [addDays(-20)] })).toHaveLength(0)
    expect(make(near, { sick: [{ date: addDays(-10) }] })).toHaveLength(0)
    expect(ready > nd).toBe(true)
  })
})

describe('the last call is never dropped for sitting near another reminder', () => {
  const lastCalls = (e, config) => habitSlots({ experiment: JSON.stringify(e), ...config }).filter(s => s.kind === 'last_call' || /to go\.$/.test(s.body))
  const sch = (e) => makeSchedule(e.seed, e.start)
  it('keeps a 9 PM-ish last call beside a 10:30 PM bedtime reminder', () => {
    const late = { ...exp, cutoffMin: 22 * 60 }                                  // last call about 9:05 PM
    const got = lastCalls(late, { bed_time: '23:00' })
    expect(got.length).toBeGreaterThan(0)
    for (const s of got) { const m = s.at.getHours() * 60 + s.at.getMinutes(); expect(m).toBeGreaterThanOrEqual(22 * 60 - 55 - 15); expect(m).toBeLessThanOrEqual(22 * 60 - 55 + 10) }
  })
  it('keeps an early-night last call that falls after the bedtime the person typed in', () => {
    const night = { v: 2, key: 'early_night', seed: 4242, cutoffMin: 24 * 60 + 15, guess: null, start: '2026-11-04' }   // asleep by 12:15 AM, last call 11:30 PM
    const got = habitSlots({ experiment: JSON.stringify(night), bed_time: '23:00' }).filter(s => /to go\.$/.test(s.body))
    expect(got.length).toBeGreaterThan(0)
    expect(sch(night).some(p => p.habitDay === got[0].date)).toBe(true)
  })
  it('still keeps the other reminders two hours apart from each other', () => {
    const all = planSlots(deriveFacts({ ...raw({ experiment: JSON.stringify({ ...exp, cutoffMin: 22 * 60 }), bed_time: '23:00' }) }, NOW), {})
    const plain = all.filter(s => s.detail !== 'experiment' && s.trigger !== 'comeback').sort((a, b) => a.at - b.at)
    const nudges = plain.filter(s => !['bedtime', 'dinner'].includes(s.trigger))
    for (let i = 1; i < nudges.length; i++) if (nudges[i].date === nudges[i - 1].date) expect(nudges[i].at - nudges[i - 1].at).toBeGreaterThanOrEqual(2 * 3600000)
  })
})
