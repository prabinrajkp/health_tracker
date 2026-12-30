import { describe, it, expect } from 'vitest'
import { checkChoice, choicePrompt, allowedNextSteps, MAX_REASON } from '../experimentAi'

const options = [{ id: 'early_dinner', label: 'Earlier dinner' }, { id: 'early_night', label: 'An earlier night' }]
const facts = { goal: 'losing weight', first: { chance: 'possible', days_each_side: '6 and 22' } }
const reply = (o) => JSON.stringify(o)

describe('the AI answers only from a closed list, and only if it passes the checks', () => {
  it('accepts an id from the list with a short plain reason', () => {
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'Its link is clearer in your own days.' }), options, facts))
      .toEqual({ choice: 'early_dinner', reason: 'Its link is clearer in your own days.' })
  })
  it('accepts a reply wrapped in text', () => {
    expect(checkChoice(`Sure: ${reply({ choice: 'early_night', reason: 'Fine.' })}`, options, facts)?.choice).toBe('early_night')
  })
  it('throws away an id that is not on the list', () => {
    expect(checkChoice(reply({ choice: 'fast_longer', reason: 'ok' }), options, facts)).toBeNull()
  })
  it('throws away a figure that is not in the facts, a number word, a link and a blocked word', () => {
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'You would sleep 45 minutes longer.' }), options, facts)).toBeNull()
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'It has two good signs.' }), options, facts)).toBeNull()
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'See https://example.com for more.' }), options, facts)).toBeNull()
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'Skipping dinner could help.' }), options, facts)).toBeNull()
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'It may help with a medical condition.' }), options, facts)).toBeNull()
  })
  it('allows a figure that is in the facts', () => {
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'You have 6 days on the early side.' }), options, facts)?.choice).toBe('early_dinner')
  })
  it('throws away a reason that is too long, empty or malformed, and non-JSON', () => {
    expect(checkChoice(reply({ choice: 'early_dinner', reason: 'x'.repeat(MAX_REASON + 1) }), options, facts)).toBeNull()
    expect(checkChoice(reply({ choice: 'early_dinner', reason: '' }), options, facts)).toBeNull()
    expect(checkChoice(reply({ choice: 'early_dinner' }), options, facts)).toBeNull()
    expect(checkChoice('I think dinner.', options, facts)).toBeNull()
    expect(checkChoice(null, options, facts)).toBeNull()
  })
  it('puts the question, the closed list and the facts in the prompt, and forbids advice', () => {
    const p = choicePrompt({ question: 'Which first?', options, facts })
    expect(p).toMatch(/"early_dinner" \(Earlier dinner\)/)
    expect(p).toMatch(/Never give medical advice/)
    expect(p).toMatch(/losing weight/)
  })
})

describe('the next steps the rules allow after a result', () => {
  const offers = [{ key: 'early_night', status: 'ready' }, { key: 'dinner_walk', status: 'ready' }, { key: 'early_dinner', status: 'ready' }]
  it('after a clear result: keep or drop, and one other test', () => {
    expect(allowedNextSteps({ ending: 'clear' }, offers, 'early_dinner').map(o => o.id)).toEqual(['keep', 'drop', 'try:early_night'])
  })
  it('after nothing clear: drop, run it again, one other, or rest', () => {
    expect(allowedNextSteps({ ending: 'none' }, offers, 'early_dinner').map(o => o.id)).toEqual(['drop', 'repeat', 'try:early_night', 'rest'])
  })
  it('after not tested: run it again, one other, or rest', () => {
    expect(allowedNextSteps({ ending: 'not_tested' }, offers, 'early_dinner').map(o => o.id)).toEqual(['repeat', 'try:early_night', 'rest'])
  })
  it('never offers the same test as another, nor one that is not ready', () => {
    expect(allowedNextSteps({ ending: 'none' }, [{ key: 'early_night', status: 'locked' }], 'early_dinner').map(o => o.id)).toEqual(['drop', 'repeat', 'rest'])
  })
})
