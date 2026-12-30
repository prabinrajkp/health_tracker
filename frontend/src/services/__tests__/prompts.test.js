import { describe, it, expect } from 'vitest'
import { choosePrompt, isSnoozed, PROMPT_ORDER } from '../prompts'
import { toSickOnlySet, toRestSet, toSickSet } from '../sickDays'

// choosePrompt is pure; the loader reads the database and is covered on the phone
const TODAY = '2026-12-24'
const none = () => null
const all = {
  parked: { startedAt: 1, endAt: 2 },
  partialDay: { date: '2026-12-23', eaten: 900 },
  experimentResult: { key: 'early_dinner' },
  check: { canRecalculate: true, preview: { fromEnergy: 2700, toEnergy: 2690 } },
  correction: { targetAfter: 2000 },
  personalOffer: { nights: 10 },
  reminder: { trigger: 'bedtime' },
  restOffer: { sickDays: 8 },
  waterAsk: { logged: 3 },
  drift: { kind: 'gym' },
  experimentOffer: { key: 'early_dinner' },
}

describe('one question at a time', () => {
  it('asks the most pressing first, and the rest wait', () => {
    expect(choosePrompt(all, TODAY, none).id).toBe('parked_sleep')
    const { parked, ...rest } = all
    expect(choosePrompt(rest, TODAY, none).id).toBe('partial_day')
  })
  it('follows the fixed order all the way down', () => {
    const seen = []
    let c = { ...all }
    for (let i = 0; i < PROMPT_ORDER.length; i++) {
      const p = choosePrompt(c, TODAY, none)
      seen.push(p.id)
      c = { ...c, [{ parked_sleep: 'parked', partial_day: 'partialDay', experiment_result: 'experimentResult', recalc: 'check', correction: 'correction', personal: 'personalOffer', reminder: 'reminder', rest_offer: 'restOffer', water: 'waterAsk', drift: 'drift', experiment_offer: 'experimentOffer' }[p.id]]: null }
    }
    expect(seen).toEqual(PROMPT_ORDER)
    expect(choosePrompt(c, TODAY, none)).toBeNull()
  })
  it('stays quiet after "Not now", for as long as that question waits', () => {
    const store = (k) => (k === 'hq-ask-recalc' ? '2026-12-20' : null)
    expect(isSnoozed('recalc', TODAY, store)).toBe(true)
    expect(isSnoozed('recalc', '2027-01-10', store)).toBe(false)
    const { parked, partialDay, experimentResult, ...rest } = all
    expect(choosePrompt(rest, TODAY, store).id).toBe('correction')
  })
  it('puts off each reminder question separately, and keeps one answered from coming straight back', () => {
    const store = (k) => (k === 'hq-ask-reminder:bedtime' ? '2026-12-23' : null)
    expect(isSnoozed('reminder:bedtime', TODAY, store)).toBe(true)
    expect(isSnoozed('reminder:dinner', TODAY, store)).toBe(false)
    expect(choosePrompt({ reminder: { trigger: 'bedtime' } }, TODAY, store)).toBeNull()
    expect(choosePrompt({ reminder: { trigger: 'dinner' } }, TODAY, store).id).toBe('reminder')
  })
  it('asks for the larger correction after the recalculation, not before it', () => {
    const both = { check: { canRecalculate: true, preview: {} }, correction: { targetAfter: 2000 } }
    expect(choosePrompt(both, TODAY, none).id).toBe('recalc')
    expect(choosePrompt({ correction: both.correction }, TODAY, none).id).toBe('correction')
  })
  it('offers the recalculation only when there is something to recalculate', () => {
    expect(choosePrompt({ check: { canRecalculate: false, preview: {} } }, TODAY, none)).toBeNull()
    expect(choosePrompt({ check: { canRecalculate: true, preview: null } }, TODAY, none)).toBeNull()
  })
})

describe('sick days and rest days', () => {
  const rows = [{ date: '2026-12-01' }, { date: '2026-12-02', kind: 'rest' }]
  it('set both aside for streaks and scores', () => {
    expect([...toSickSet(rows)]).toEqual(['2026-12-01', '2026-12-02'])
  })
  it('keep a rest day out of the illness set', () => {
    expect([...toSickOnlySet(rows)]).toEqual(['2026-12-01'])
    expect([...toRestSet(rows)]).toEqual(['2026-12-02'])
  })
})

describe('the experiment result question', () => {
  it('comes after a night or a day waiting for an answer, and before the offers', () => {
    const { parked, partialDay, ...rest } = all
    expect(choosePrompt(rest, TODAY, none).id).toBe('experiment_result')
  })
  it('waits a week after "Later"', () => {
    const store = (k) => (k === 'hq-ask-experiment_result' ? '2026-12-20' : null)
    const { parked, partialDay, ...rest } = all
    expect(choosePrompt(rest, TODAY, store).id).toBe('recalc')
    expect(choosePrompt(rest, '2026-12-28', store).id).toBe('experiment_result')
  })
})
