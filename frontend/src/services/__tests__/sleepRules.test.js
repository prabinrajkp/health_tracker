import { describe, it, expect } from 'vitest'
import { calcSleepScore, sleepBreakdown, sleepPenaltyFor, computeScore } from '../scoring'
import { bedShare, bedShareV2, wakeShare, personalOn, ensureBedRule, enableTargets, periodsOf, asNight, toMin, regularityShare } from '../personalTargets'
import { believableHours } from '../sleepGuard'
import { FIXED, fixedBedShare, fixedWakeShare, kindOf } from '../scoringRules'
import { DEFAULT_WEIGHTS } from '../db'

// The sleep score as it was written before the parts were split, kept here word for word.
function parseHM(timeStr) { if (!timeStr) return [0, 0]; const p = timeStr.split(':').map(Number); return [p[0] || 0, p[1] || 0] }
function oldCalcSleepScore(sleep, weights, personal = null) {
  if (!sleep) return 0
  const w = weights.sleep || {}
  let score = 0
  let bedPts = 0
  if (sleep.sleep_time) {
    const [h, m] = parseHM(sleep.sleep_time)
    if (h === 22 || (h === 23 && m <= 30)) bedPts = w.sleep_before_1130 || 0
    else if (h === 23)                      bedPts = (w.sleep_before_1130 || 0) * 0.5
    bedPts = Math.max(bedPts, (w.sleep_before_1130 || 0) * bedShare(sleep.sleep_time, personal?.window))
  }
  score += bedPts
  const screenOff = sleep.screen_time_hours || 0
  const nightHours = believableHours(sleep.sleep_hours)
  const effective = Math.max(0, nightHours - screenOff)
  const hrs = effective > 0 ? effective : nightHours
  if (hrs >= 7)      score += w.seven_plus_hours || 0
  else if (hrs >= 6) score += (w.seven_plus_hours || 0) * 0.5
  else if (hrs >= 5) score += (w.seven_plus_hours || 0) * 0.2
  if (sleep.wake_time) {
    const [h, m] = parseHM(sleep.wake_time)
    let wakePts = 0
    if (h < 8)                   wakePts = w.wake_by_7 || 0
    else if (h === 8 && m === 0) wakePts = w.wake_by_7 || 0
    else if (h === 8)            wakePts = (w.wake_by_7 || 0) * 0.5
    else if (h === 9 && m === 0) wakePts = (w.wake_by_7 || 0) * 0.25
    score += Math.max(wakePts, (w.wake_by_7 || 0) * wakeShare(sleep.wake_time, personal?.window))
  }
  return Math.min(score, weights.sleep_max || 30)
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
const W = DEFAULT_WEIGHTS

describe('splitting the sleep score changes nothing', () => {
  const windows = [null, { window: { bedMin: asNight(toMin('00:50')), wakeMin: toMin('07:40') } }, { window: { bedMin: toMin('22:30'), wakeMin: toMin('06:30') } }, { window: { bedMin: toMin('23:00'), wakeMin: null } }]

  it('matches the old calcSleepScore on every bedtime, wake time and night length', () => {
    let compared = 0
    for (const personal of windows) {
      for (let bed = 18 * 60; bed < 30 * 60; bed += 5) {
        for (const wake of [toMin('04:30'), toMin('06:55'), toMin('07:59'), toMin('08:00'), toMin('08:01'), toMin('08:59'), toMin('09:00'), toMin('09:01'), toMin('10:30')]) {
          for (const [hours, screen] of [[0, 0], [4.5, 0], [5.2, 0], [6.1, 0.5], [7.3, 0], [7.3, 1.5], [9, 0], [15, 0]]) {
            const sleep = { sleep_time: hhmm(bed), wake_time: hhmm(wake), sleep_hours: hours, screen_time_hours: screen }
            expect(calcSleepScore(sleep, W, personal)).toBe(oldCalcSleepScore(sleep, W, personal))
            compared++
          }
        }
      }
    }
    expect(compared).toBeGreaterThan(10000)
  })

  it('matches with saved points that are not the defaults', () => {
    const saved = { ...W, sleep: { sleep_before_1130: 7, seven_plus_hours: 15, wake_by_7: 6 }, sleep_max: 25 }
    for (const bed of ['22:10', '23:40', '00:20']) for (const wake of ['07:00', '08:30', '09:00']) {
      const s = { sleep_time: bed, wake_time: wake, sleep_hours: 7.5 }
      expect(calcSleepScore(s, saved, windows[1])).toBe(oldCalcSleepScore(s, saved, windows[1]))
    }
  })

  it('has no night, nothing logged, and missing times', () => {
    expect(calcSleepScore(null, W)).toBe(0)
    expect(sleepBreakdown({ sleep_hours: 7.5 }, W)).toMatchObject({ bed: 0, wake: 0, hours: 12 })
  })

  it('reports the three parts, and the hours after screen time', () => {
    const b = sleepBreakdown({ sleep_time: '23:00', wake_time: '07:30', sleep_hours: 7.8, screen_time_hours: 0.4 }, W)
    expect(b).toMatchObject({ bed: 10, wake: 8, hours: 12 })
    expect(b.effectiveHours).toBeCloseTo(7.4, 5)
    expect(sleepBreakdown({ sleep_time: '23:50', wake_time: '08:30', sleep_hours: 6.2 }, W)).toMatchObject({ bed: 5, wake: 4, hours: 6 })
  })

  it('keeps the after-midnight penalty exactly as it was', () => {
    expect(sleepPenaltyFor({ sleep_time: '00:30' }, W)).toBe(W.penalties.sleep_after_midnight)
    expect(sleepPenaltyFor({ sleep_time: '05:59' }, W)).toBe(W.penalties.sleep_after_midnight)
    expect(sleepPenaltyFor({ sleep_time: '06:00' }, W)).toBe(0)
    expect(sleepPenaltyFor({ sleep_time: '23:59' }, W)).toBe(0)
    expect(sleepPenaltyFor({ sleep_time: '00:30' }, W, { window: { bedMin: asNight(toMin('00:20')) } })).toBe(0)
  })
})

describe('the fixed rules as constants', () => {
  it('say what the old code said', () => {
    expect(fixedBedShare(toMin('21:59'))).toBe(0)
    expect(fixedBedShare(toMin('22:00'))).toBe(1)
    expect(fixedBedShare(toMin('23:30'))).toBe(1)
    expect(fixedBedShare(toMin('23:31'))).toBe(0.5)
    expect(fixedBedShare(toMin('23:59'))).toBe(0.5)
    expect(fixedBedShare(0)).toBe(0)
    expect(fixedWakeShare(toMin('08:00'))).toBe(1)
    expect(fixedWakeShare(toMin('08:01'))).toBe(0.5)
    expect(fixedWakeShare(toMin('09:00'))).toBe(0.25)
    expect(fixedWakeShare(toMin('09:01'))).toBe(0)
    expect(FIXED.DINNER_FROM).toBe(21 * 60)
  })
  it('names a share of the points', () => {
    expect(kindOf(10, 10)).toBe('full')
    expect(kindOf(5, 10)).toBe('half')
    expect(kindOf(2.5, 10)).toBe('part')
    expect(kindOf(0, 10)).toBe('none')
  })
})

describe('the bedtime change, from the day it starts', () => {
  const usual = { bedMin: asNight(toMin('00:50')) }

  it('pays an earlier night as much as a later one', () => {
    // the oddity: 65 minutes early paid half while 40 minutes late paid full
    expect(regularityShare(asNight(toMin('23:45')) - usual.bedMin)).toBe(0.5)
    expect(bedShare('23:45', usual, false)).toBe(0.5)
    expect(bedShare('23:45', usual, true)).toBe(1)
    expect(bedShare('01:30', usual, true)).toBe(1)
  })

  it('keeps the half band on the late side and nothing beyond 90 minutes', () => {
    expect(bedShare('01:50', usual, true)).toBe(0.5)
    expect(bedShare('02:25', usual, true)).toBe(0)
  })

  it('never pays less than the symmetric rule did', () => {
    for (const usualBed of ['21:30', '22:30', '23:30', '00:50', '02:10']) {
      const win = { bedMin: asNight(toMin(usualBed)) }
      for (let t = 19 * 60; t < 30 * 60; t += 5) {
        const bed = hhmm(t)
        expect(bedShareV2(bed, win)).toBeGreaterThanOrEqual(bedShare(bed, win, false))
      }
    }
  })

  it('does not pay a very early night for a late sleeper', () => {
    expect(bedShareV2('20:00', usual)).toBe(0)
  })
})

describe('dating the change', () => {
  const periods = (raw) => periodsOf({ personal_targets: raw })
  const before = JSON.stringify({ periods: [{ from: '2026-11-01', until: null, dinnerStartMin: 1320, dinnerFrom: '2026-11-01' }] })

  it('splits the open period on the day, carrying the dinner steps', () => {
    const next = ensureBedRule(before, '2026-12-30')
    const ps = periods(next)
    expect(ps).toHaveLength(2)
    expect(ps[0]).toMatchObject({ from: '2026-11-01', until: '2026-12-30' })
    expect(ps[0].bedV2).toBeUndefined()
    expect(ps[1]).toMatchObject({ from: '2026-12-30', until: null, dinnerStartMin: 1320, dinnerFrom: '2026-11-01', bedV2: true })
  })

  it('is idempotent', () => {
    const once = ensureBedRule(before, '2026-12-30')
    expect(ensureBedRule(once, '2026-12-31')).toBeNull()
    expect(ensureBedRule(null, '2026-12-30')).toBeNull()
    expect(ensureBedRule(JSON.stringify({ periods: [{ from: '2026-11-01', until: '2026-12-01' }] }), '2026-12-30')).toBeNull()
  })

  it('does not split a period that starts the same day', () => {
    const ps = periods(ensureBedRule(JSON.stringify({ periods: [{ from: '2026-12-30', until: null }] }), '2026-12-30'))
    expect(ps).toEqual([{ from: '2026-12-30', until: null, bedV2: true }])
  })

  it('keeps the dinner target stepping across the split', () => {
    const next = ensureBedRule(before, '2026-12-30')
    const cfg = { personal_targets: next }
    const a = personalOn(cfg, '2026-12-29', []), b = personalOn(cfg, '2026-12-30', [])
    const old = personalOn({ personal_targets: before }, '2026-12-30', [])
    expect(b.dinnerLimitMin).toBe(old.dinnerLimitMin)
    expect(a.bedV2).toBe(false)
    expect(b.bedV2).toBe(true)
  })

  it('leaves every earlier day scoring exactly as before', () => {
    const next = ensureBedRule(before, '2026-12-30')
    const win = { bedMin: asNight(toMin('00:50')), wakeMin: toMin('07:40') }
    const sleepOn = (d, bed) => ({ date: d, sleep_time: bed, wake_time: '07:30', sleep_hours: 7.5 })
    for (const date of ['2026-11-15', '2026-12-10', '2026-12-29']) {
      for (const bed of ['22:40', '23:45', '00:10', '01:30']) {
        const withChange = personalOn({ personal_targets: next }, date, []) || {}
        const without = personalOn({ personal_targets: before }, date, []) || {}
        const a = computeScore(null, null, sleepOn(date, bed), W, [], null, null, null, { ...withChange, window: win })
        const b = computeScore(null, null, sleepOn(date, bed), W, [], null, null, null, { ...without, window: win })
        expect(a.sleepScore).toBe(b.sleepScore)
      }
    }
  })

  it('turns the new rule on for a period started afterwards', () => {
    const fresh = enableTargets([], '2027-01-05', null)
    expect(periods(fresh)[0].bedV2).toBe(true)
    expect(ensureBedRule(fresh, '2027-01-06')).toBeNull()
  })
})
