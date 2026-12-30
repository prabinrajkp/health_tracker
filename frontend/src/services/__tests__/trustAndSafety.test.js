import { describe, it, expect } from 'vitest'
import { backupConfigRows, restoreConfigRows, backupHasKeys, staleRuleKeys, planRestore, DATE_TABLES } from '../backupSafety'
import { judgeSleepHours, believableHours, isImplausibleNight } from '../sleepGuard'
import { calcSleepScore, computeScore } from '../scoring'
import { DEFAULT_WEIGHTS } from '../db'

describe('backups never carry AI keys', () => {
  const rows = [
    { key: 'height_cm', value: '180' },
    { key: 'groq_api_key', value: 'gsk_test' },
    { key: 'openrouter_api_key', value: 'sk-or-test' },
  ]
  it('leaves the keys out of an export', () => {
    expect(backupConfigRows(rows).map(r => r.key)).toEqual(['height_cm'])
  })
  it('does not overwrite keys already on the phone when restoring an older backup', () => {
    const phone = [{ key: 'groq_api_key', value: 'gsk_mine' }]
    expect(restoreConfigRows(rows, phone).map(r => r.key)).toEqual(['height_cm', 'openrouter_api_key'])
  })
  it('uses a key from an older backup only to fill a gap', () => {
    expect(restoreConfigRows(rows, []).map(r => r.key)).toEqual(['height_cm', 'groq_api_key', 'openrouter_api_key'])
  })
  it('ignores empty key values and tells when a file still has keys', () => {
    expect(restoreConfigRows([{ key: 'groq_api_key', value: '' }], [])).toEqual([])
    expect(backupHasKeys(rows)).toBe(true)
    expect(backupHasKeys(backupConfigRows(rows))).toBe(false)
  })
})

describe('restoring onto a phone that was set up since', () => {
  it('drops the phone\'s dated rules when the backup has none, so they are not applied to history they never saw', () => {
    expect(staleRuleKeys([{ key: 'height_cm', value: '170' }]).sort())
      .toEqual(['complete_days', 'energy_basis_history', 'experiment', 'experiment_history', 'migration_v9_unpin_defaults', 'personal_targets', 'recalc_undo'])
  })
  it('keeps them when the backup carries its own, which then replace the phone\'s', () => {
    expect(staleRuleKeys([{ key: 'energy_basis_history', value: '[]' }, { key: 'personal_targets', value: '{}' }]).sort())
      .toEqual(['complete_days', 'experiment', 'experiment_history', 'migration_v9_unpin_defaults', 'recalc_undo'])
  })
})

describe('planning a restore', () => {
  const data = {
    config: [{ key: 'height_cm', value: '170' }, { key: 'groq_api_key', value: 'x' }],
    weight_logs: [{ id: 5, date: '2026-03-01', weight_kg: 80 }, { id: 6, date: '2026-03-02', weight_kg: 79.5 }],
    diet_logs: [{ id: 9, date: '2026-03-01', meal_items: [] }],
    nudge_log: [{ id: 12, key: 'a', date: '2026-03-01' }],
    sick_days: [{ date: '2026-03-02', kind: 'rest' }],
  }
  it('drops the id of every one-row-a-day table, so a backup row can never overwrite another day on the phone', () => {
    const plan = planRestore(data, [])
    for (const t of DATE_TABLES) for (const row of plan.dated[t]) expect(row).not.toHaveProperty('id')
    expect(plan.dated.weight_logs).toEqual([{ date: '2026-03-01', weight_kg: 80 }, { date: '2026-03-02', weight_kg: 79.5 }])
  })
  it('leaves the phone alone for a day the backup does not have', () => {
    // The days to replace are exactly the backup's own days: a phone weigh-in on another date is never touched
    const plan = planRestore(data, [])
    expect(plan.dated.weight_logs.map(r => r.date)).toEqual(['2026-03-01', '2026-03-02'])
    expect(plan.dated.sleep_logs).toEqual([])
  })
  it('keeps the ids of nudge rows, so a second restore replaces them instead of repeating them', () => {
    expect(planRestore(data, []).nudges).toEqual([{ id: 12, key: 'a', date: '2026-03-01' }])
  })
  it('keeps the phone key, clears dated rules the backup lacks, and carries rest days', () => {
    const plan = planRestore(data, [{ key: 'groq_api_key', value: 'phone' }])
    expect(plan.configRows.map(r => r.key)).toEqual(['height_cm'])
    expect(plan.staleKeys).toContain('energy_basis_history')
    expect(plan.sick).toEqual([{ date: '2026-03-02', kind: 'rest' }])
    expect(plan.sickDates).toEqual(['2026-03-02'])
  })
  it('clears nothing when the backup has no config at all', () => {
    expect(planRestore({ weight_logs: [] }, []).staleKeys).toEqual([])
  })
})

describe('sleep timer limits', () => {
  it('saves a normal night, asks about a long one, discards an impossible one', () => {
    expect(judgeSleepHours(7.5)).toBe('ok')
    expect(judgeSleepHours(14)).toBe('ok')
    expect(judgeSleepHours(14.1)).toBe('ask')
    expect(judgeSleepHours(20)).toBe('ask')
    expect(judgeSleepHours(45)).toBe('discard')
    expect(judgeSleepHours(71)).toBe('discard')
  })
  it('does not believe a night over 14 hours', () => {
    expect(believableHours(8)).toBe(8)
    expect(believableHours(71)).toBe(0)
    expect(isImplausibleNight({ sleep_hours: 45 })).toBe(true)
  })
  it('gives a 71-hour night no duration points', () => {
    const w = DEFAULT_WEIGHTS
    const night = { sleep_time: '23:00', wake_time: '07:00', sleep_hours: 71 }
    const normal = { ...night, sleep_hours: 8 }
    expect(calcSleepScore(normal, w)).toBe(30)
    expect(calcSleepScore(night, w)).toBe(18)   // bedtime and wake points only
  })
})

describe('personal rules only ever add points', () => {
  const w = DEFAULT_WEIGHTS
  const window = { bedMin: 24 * 60 + 20, wakeMin: 7 * 60 + 40, nights: 14 }
  const night = { sleep_time: '00:20', wake_time: '07:40', sleep_hours: 7.3 }
  it('gives the fixed rule alone when there is no personal window', () => {
    expect(calcSleepScore(night, w)).toBe(12 + 8)
    expect(calcSleepScore(night, w, null)).toBe(12 + 8)
  })
  it('earns bedtime points for a regular late sleeper', () => {
    expect(calcSleepScore(night, w, { window })).toBe(10 + 12 + 8)
  })
  it('never takes away what the fixed rule gave', () => {
    const early = { sleep_time: '23:00', wake_time: '07:00', sleep_hours: 8 }
    expect(calcSleepScore(early, w, { window })).toBeGreaterThanOrEqual(calcSleepScore(early, w))
  })
  it('does not penalise a regular after-midnight bedtime, but still penalises a late night', () => {
    const regular = computeScore(null, null, night, w, [], null, null, null, { window })
    const plain   = computeScore(null, null, night, w)
    expect(regular.sleepScore).toBe(30)
    expect(plain.sleepScore).toBe(12)   // 20 minus the 8-point penalty
    const lateNight = { sleep_time: '03:30', wake_time: '09:00', sleep_hours: 6 }
    // 6 h = 6 points, a wake time 80 minutes off the usual earns half of 8, and the -8 still applies
    expect(computeScore(null, null, lateNight, w, [], null, null, null, { window }).sleepScore).toBe(6 + 4 - 8)
    expect(computeScore(null, null, lateNight, w, [], null, null, null, { window }).sleepScore)
      .toBeGreaterThanOrEqual(computeScore(null, null, lateNight, w).sleepScore)
  })
})
