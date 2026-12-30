import { describe, it, expect } from 'vitest'
import { format, subDays } from 'date-fns'
import { weeklyRhythm, restDayOffer, reminderReview, detectDrift, betterThanShare, sleepPattern, dinnerPattern, successMeasures } from '../rhythms'
import { responseOf, ignoreRates, needsReclassify, isHoldoutDay, computeRest, RULE_VERSION } from '../nudgeLearning'
import { planSlots, NUDGE_CAP } from '../nudgeEngine'

const NOW = new Date('2026-12-24T12:00:00')
const ago = (n) => format(subDays(NOW, n), 'yyyy-MM-dd')
const dow = (n) => subDays(NOW, n).getDay()

describe('weekly rhythm', () => {
  const scores = Array.from({ length: 56 }, (_, i) => ({ date: ago(i + 1), total_score: dow(i + 1) === 5 ? 25 : 55 }))
  it('finds the weakest day and offers one plan for it', () => {
    const r = weeklyRhythm({ scores, workouts: [], now: NOW })
    expect(r.lowest[0].name).toBe('Fridays')
    expect(r.clear).toBe(true)
    expect(r.plan).toMatch(/^If it is Friday/)
    expect(r.days).toBeGreaterThanOrEqual(28)
  })
  it('says nothing with too few days, or when days are all alike', () => {
    expect(weeklyRhythm({ scores: scores.slice(0, 20), now: NOW })).toBeNull()
    const flat = scores.map(s => ({ ...s, total_score: 50 }))
    expect(weeklyRhythm({ scores: flat, now: NOW }).clear).toBe(false)
  })
  it('leaves days set aside out', () => {
    const aside = new Set(scores.filter(s => new Date(s.date + 'T12:00:00').getDay() === 5).map(s => s.date))
    const r = weeklyRhythm({ scores, aside, now: NOW })
    expect(r.byDow.find(d => d.dow === 5)).toBeUndefined()
  })
})

describe('offering a rest day', () => {
  const sat = ['2026-03-07', '2026-03-08', '2026-03-21', '2026-03-22'].map(date => ({ date }))
  it('asks when nearly every sick day is a weekend', () => {
    expect(restDayOffer(sat)).toEqual({ sickDays: 4, weekendDays: 4 })
  })
  it('does not ask for ordinary illness, or after a rest day was already chosen', () => {
    expect(restDayOffer([...sat, { date: '2026-03-10' }, { date: '2026-03-11' }, { date: '2026-03-12' }])).toBeNull()
    expect(restDayOffer(sat.map(r => ({ ...r, kind: 'rest' })))).toBeNull()
    expect(restDayOffer(sat.slice(0, 2))).toBeNull()
  })
})

describe('reminders that follow the person', () => {
  it('asks only when four in five went unanswered over enough reminders', () => {
    expect(reminderReview({ rates: { bedtime: { sent: 12, ignored: 11, share: 11 / 12 } }, usual: { bed: 24 * 60 + 30 }, times: { bed: 23 * 60 } }))
      .toMatchObject({ trigger: 'bedtime', suggestMin: 0, nowMin: 23 * 60 })   // half an hour before the usual 00:30
    expect(reminderReview({ rates: { bedtime: { sent: 12, ignored: 6, share: 0.5 } } })).toBeNull()
    expect(reminderReview({ rates: { bedtime: { sent: 4, ignored: 4, share: 1 } } })).toBeNull()
  })
  it('uses the time the reminder really fires at, and is already at the habit when it follows the usual', () => {
    const rates = { bedtime: { sent: 12, ignored: 11, share: 11 / 12 } }
    // following the usual 00:30, the reminder fires at midnight: nothing to move
    expect(reminderReview({ rates, usual: { bed: 24 * 60 + 30 }, times: { bed: 24 * 60 + 30, bedReminder: 24 * 60 } }).suggestMin).toBeNull()
  })
  it('stays quiet while snoozed, and offers only to stop when the time is already the habit', () => {
    const rates = { dinner: { sent: 10, ignored: 9, share: 0.9 } }
    expect(reminderReview({ rates, snoozed: { dinner: true } })).toBeNull()
    expect(reminderReview({ rates, usual: { dinner: 22 * 60 + 45 }, times: { dinner: 22 * 60 + 15 } }).suggestMin).toBeNull()
  })
})

describe('drift', () => {
  const week = (i) => Array.from({ length: 7 }, (_, d) => ago(1 + (3 - i) * 7 + d))   // i = 0 is the oldest of four weeks
  const sessions = [5, 4, 3, 2]
  const workouts = sessions.flatMap((n, i) => week(i).map((date, d) => ({ date, exercise_done: d < n, steps: 4000 })))
  it('notices three falling weeks of training and offers a smaller goal', () => {
    const d = detectDrift({ workouts, diets: [], now: NOW })
    expect(d.kind).toBe('gym')
    expect(d.from).toBe(5)
    expect(d.to).toBe(2)
    expect(d.goal).toMatch(/3 sessions/)
  })
  it('says nothing for a steady person, or one who is recovering', () => {
    const steady = [4, 4, 4, 4].flatMap((n, i) => week(i).map((date, d) => ({ date, exercise_done: d < n, steps: 4000 })))
    expect(detectDrift({ workouts: steady, now: NOW })).toBeNull()
    const rising = [2, 3, 4, 5].flatMap((n, i) => week(i).map((date, d) => ({ date, exercise_done: d < n, steps: 4000 })))
    expect(detectDrift({ workouts: rising, now: NOW })).toBeNull()
  })
  it('does not count days set aside', () => {
    const aside = new Set(workouts.map(w => w.date).slice(0, 14))
    expect(detectDrift({ workouts, aside, now: NOW })).toBeNull()
  })
})

describe('a grade that can be won', () => {
  const scores = Array.from({ length: 30 }, (_, i) => ({ date: ago(i + 1), total_score: 20 + i }))
  it('says how many of the last 30 days a score beat', () => {
    expect(betterThanShare(40, scores, ago(0))).toBe(Math.round((20 / 30) * 100))
    expect(betterThanShare(10, scores, ago(0))).toBe(0)
  })
  it('waits for ten days', () => {
    expect(betterThanShare(40, scores.slice(0, 5), ago(0))).toBeNull()
  })
})

describe('your patterns', () => {
  const sleeps = Array.from({ length: 14 }, (_, i) => ({ date: ago(i + 1), sleep_time: '00:20', wake_time: '07:40', sleep_hours: 7.5 }))
  it('reads the usual bedtime and wake time', () => {
    const p = sleepPattern(sleeps, NOW)
    expect(p.bed).toBe('00:20')
    expect(p.wake).toBe('07:40')
    expect(p.sevenPlusShare).toBe(100)
  })
  it('leaves out a night nobody could believe', () => {
    const p = sleepPattern([...sleeps, { date: ago(20), sleep_time: '22:00', wake_time: '07:00', sleep_hours: 71 }], NOW)
    expect(p.medianHours).toBe(7.5)
  })
  it('reads the usual dinner and how often it is late', () => {
    const diets = Array.from({ length: 10 }, (_, i) => ({ date: ago(i + 1), meal_items: [{ mealType: 'dinner', time: '22:10' }] }))
    expect(dinnerPattern(diets, NOW)).toMatchObject({ usual: '22:10', lateShare: 100 })
  })
  it('compares four weeks with the four before, and counts a nudge only when it can be judged', () => {
    const scores = Array.from({ length: 56 }, (_, i) => ({ date: ago(i + 1), total_score: i < 28 ? 65 : 25 }))
    const m = successMeasures({ scores, nudgeRows: [], now: NOW })
    expect(m.poorDaysShare).toBe(0)
    expect(m.poorDaysBefore).toBe(100)
    expect(m.nudgeIgnoreShare).toBeNull()
  })
})

describe('what a notification really led to', () => {
  const row = (trigger, over = {}) => ({ trigger, date: '2026-12-20', at: new Date('2026-12-20T22:00:00').getTime(), ...over })
  const later = new Date('2026-12-21T09:00:00')
  it('does not count the drinks check as acted: nothing can tell', () => {
    expect(responseOf(row('drinks_check'), {}, later)).toBe('seen')
  })
  it('counts the evening log nudge only when a meal is written down afterwards', () => {
    const diets = (time) => ({ diets: { '2026-12-20': { meal_items: [{ mealType: 'dinner', time }] } } })
    expect(responseOf(row('log_day'), diets('22:30'), later)).toBe('acted')
    expect(responseOf(row('log_day'), diets('13:00'), later)).toBe('ignored')   // eaten earlier: not a response
  })
  it('reads the right night for a bedtime reminder that fires after midnight', () => {
    // Booked on the 20th for 00:10, so it fires on the 21st, and the night it belongs to ends that morning
    const after = row('bedtime', { date: '2026-12-21', at: new Date('2026-12-21T00:10:00').getTime() })
    const sleeps = { '2026-12-21': { sleep_time: '00:25' } }
    expect(responseOf(after, { sleeps }, new Date('2026-12-21T09:00:00'))).toBe('acted')
    // The same row read the old way (the next day's night) would have found nothing
    expect(responseOf(after, { sleeps: { '2026-12-22': {} } }, new Date('2026-12-21T09:00:00'))).toBe('ignored')
    // An evening reminder still belongs to the night that ends the next day
    const evening = row('bedtime', { date: '2026-12-20', at: new Date('2026-12-20T23:00:00').getTime() })
    expect(responseOf(evening, { sleeps: { '2026-12-21': { sleep_time: '23:30' } } }, new Date('2026-12-21T09:00:00'))).toBe('acted')
  })
  it('counts only what was sent since a reminder last changed', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ trigger: 'bedtime', status: 'sent', at: NOW.getTime() - (i + 1) * 86400000, response: 'ignored' }))
    expect(ignoreRates(rows, NOW).bedtime.sent).toBe(10)
    expect(ignoreRates(rows, NOW, 14, ['bedtime'], { bedtime: NOW.getTime() - 3.5 * 86400000 }).bedtime.sent).toBe(3)
  })
  it('counts a stopped sleep timer, and nothing else, as a response to the wake reminder', () => {
    const r = row('wake_timer', { date: '2026-12-21', at: new Date('2026-12-21T07:00:00').getTime() })
    expect(responseOf(r, { sleeps: { '2026-12-21': { sleep_hours: 8, wake_time: '07:30' } } }, new Date('2026-12-21T12:00:00'))).toBe('acted')
    expect(responseOf(r, { diets: { '2026-12-21': { meal_items: [{ mealType: 'lunch' }] } } }, new Date('2026-12-21T12:00:00'))).toBe('ignored')
  })
  it('does not guess for a kind it cannot check', () => {
    expect(responseOf(row('something_new'), { diets: { '2026-12-20': { meal_items: [{}] } } }, later)).toBe('seen')
  })
  it('reclassifies old rows once', () => {
    expect(needsReclassify({ status: 'sent', trigger: 'drinks_check', response: 'acted' })).toBe(true)
    expect(needsReclassify({ status: 'sent', trigger: 'drinks_check', response: 'seen', rule_v: RULE_VERSION })).toBe(false)
    expect(needsReclassify({ status: 'sent', trigger: 'steps', response: 'acted' })).toBe(false)
  })
  it('measures how often a reminder goes unanswered', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ trigger: 'bedtime', status: 'sent', at: NOW.getTime() - i * 86400000, response: i < 9 ? 'ignored' : 'acted' }))
    expect(ignoreRates(rows, NOW).bedtime).toEqual({ sent: 10, ignored: 9, share: 0.9 })
  })
  it('keeps rule-written text on a larger share of days', () => {
    const dates = Array.from({ length: 365 }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10))
    const share = dates.filter(isHoldoutDay).length / dates.length
    expect(share).toBeGreaterThan(0.2)
    expect(share).toBeLessThan(0.3)
  })
})

describe('slowing the nudges', () => {
  const rows = (trigger, n, response) => Array.from({ length: n }, (_, i) => ({ trigger, status: 'sent', at: NOW.getTime() - (i + 1) * 3600000 * 5, response }))
  it('is not set off by reminders that went unanswered: they are promises, and are not slowed', () => {
    expect(computeRest([...rows('bedtime', 8, 'ignored'), ...rows('dinner', 8, 'ignored')], NOW).throttled).toBe(false)
  })
  it('is still set off when the nudges themselves go unanswered', () => {
    expect(computeRest(rows('steps', 12, 'ignored'), NOW).throttled).toBe(true)
  })
})

describe('fewer nudges', () => {
  it('caps Coach at two beside the two reminders', () => {
    expect(NUDGE_CAP.coach).toBe(2)
    expect(NUDGE_CAP.standard + 2).toBe(3)
  })
  it('keeps bedtime and nothing else on a planned rest day', () => {
    const times = { wake: 7 * 60, bed: 23 * 60, dinner: 20 * 60, lunch: 12 * 60 + 30, eveningLog: 22 * 60 }
    const f = {
      now: new Date('2026-12-24T09:00:00'), today: '2026-12-24', dow: 4, mode: 'coach', anchorsOn: true, plan: null, times,
      usual: {}, penaltyDinner: 5, dinnerLimit: 21 * 60, stepTarget: 8000, points: {},
      logged: {}, timerRunning: false, sickToday: false, sickYesterday: false, restToday: true, streak: 0,
      breakfastMissed: 0, breakfastDays: 0, lateDinners: 0, avgSteps7: 3000, patterns: [], drinks: { ml: 0, goalMl: 2000 }, isLastDayOfMonth: false,
    }
    const today = planSlots(f).filter(s => s.date === undefined || true).filter(s => new Date(s.at).getDate() === 24)
    expect(today.every(s => s.trigger === 'bedtime' || s.trigger.startsWith('wrap'))).toBe(true)
  })
})
