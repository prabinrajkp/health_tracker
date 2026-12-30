// Small choices an experiment may hand to the free AI model, and every guard around them.
// The model never sees logs, foods, weights or names; it is given a few aggregates and a closed list, and must
// answer with one id from that list and a short reason. The reason is checked like any nudge: no figure that is
// not in the facts, no blocked word, no link. Anything else, no key, no connection or a spent budget means the
// rule-written answer, with no error shown. See docs/experiments_within_reach_plan.md §6.
import db from './db'
import { completeNudges, hasLlmKey, extractJson } from './llmApi'
import { BLOCKED, LINK_PATTERN, NUMBER_WORD_PATTERN, allowedNumbers } from './nudgeWriter'
import { KINDS, KIND_KEYS } from './experiments'

export const MAX_REASON = 90
export const DAILY_CALLS = 3

export const CHOICE_SCHEMA = {
  type: 'object',
  properties: { choice: { type: 'string' }, reason: { type: 'string' } },
  required: ['choice', 'reason'],
  additionalProperties: false,
}

const BLOCKED_RE = new RegExp(BLOCKED, 'i')
const LINK_RE = new RegExp(LINK_PATTERN, 'i')
const NUMBER_WORDS = new RegExp(NUMBER_WORD_PATTERN, 'i')
const numbersIn = (text) => (String(text).replace(/(\d),(\d)/g, '$1$2').match(/\d+(?:\.\d+)?/g) || [])

/** The prompt: the question, a closed list, and only the facts. */
export function choicePrompt({ question, options, facts }) {
  return [
    'You help a person choose one small next step in a private health habit app. Reply with JSON only.',
    `Question: ${question}`,
    `Choose exactly one id from this list: ${options.map(o => `"${o.id}" (${o.label})`).join('; ')}.`,
    `Facts you may use, and no others: ${JSON.stringify(facts)}.`,
    `Give a reason in one short plain sentence of at most ${MAX_REASON} characters. Use only numbers that appear in the facts.`,
    'Never give medical advice, and never suggest fasting, skipping meals or eating less. No links, no emoji.',
    'Reply as {"choice": "<id>", "reason": "<sentence>"}.',
  ].join('\n')
}

/** A reply is used only if it passes every check. Returns { choice, reason } or null. */
export function checkChoice(text, options, facts) {
  let data = null
  try { data = typeof text === 'string' ? (extractJson(text) ?? JSON.parse(text)) : text } catch { return null }
  if (!data || typeof data.choice !== 'string' || typeof data.reason !== 'string') return null
  const choice = data.choice.trim(), reason = data.reason.trim()
  if (!options.some(o => o.id === choice)) return null
  if (!reason || reason.length > MAX_REASON) return null
  if (BLOCKED_RE.test(reason) || LINK_RE.test(reason) || NUMBER_WORDS.test(reason)) return null
  const allowed = new Set(allowedNumbers(facts))
  if (numbersIn(reason).some(n => !allowed.has(n))) return null
  return { choice, reason }
}

const parse = (raw, fallback) => { try { return JSON.parse(raw || 'null') ?? fallback } catch { return fallback } }
const stamp = (now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** Ask for one choice. null whenever the rules should answer instead. */
export async function aiChoose({ question, options, facts, now = new Date(), complete = completeNudges }) {
  if (options.length < 2) return null
  const rows = await db.tracker_config.toArray()
  const config = Object.fromEntries(rows.map(r => [r.key, r.value]))
  if (config.nudge_ai !== 'true' || !hasLlmKey(config)) return null
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return null
  const state = parse(config.experiment_ai_state, {})
  const day = stamp(now)
  const calls = state.date === day ? state.calls : 0
  if (calls >= DAILY_CALLS) return null
  await db.tracker_config.put({ key: 'experiment_ai_state', value: JSON.stringify({ date: day, calls: calls + 1 }), description: 'experiment AI calls today', updated_at: now.toISOString() })
  try {
    const { text } = await complete(choicePrompt({ question, options, facts }), CHOICE_SCHEMA, config, 'experiments')
    return checkChoice(text, options, facts)
  } catch { return null }
}

// ── The two small decisions ──────────────────────────────────────────────────
const GOALS = { lose: 'losing weight', gain: 'gaining weight', keep: 'keeping weight' }

/**
 * Which test first, when the top two are nearly tied. Rules decide the order; this may swap the top two.
 * Returns { key, reason } or null.
 */
export async function tieBreak(offers, { goal = null, tried = [], now = new Date(), complete } = {}) {
  const top = offers.filter(o => o.status === 'ready' && o.plan).slice(0, 2)
  if (top.length < 2) return null
  const options = top.map(o => ({ id: o.key, label: KINDS[o.key].title }))
  const facts = {
    goal: GOALS[goal] || 'general health',
    already_tried: tried.length,
    first: { chance: top[0].plan.preview?.label || 'unknown', days_each_side: `${top[0].plan.gap?.a ?? 0} and ${top[0].plan.gap?.b ?? 0}` },
    second: { chance: top[1].plan.preview?.label || 'unknown', days_each_side: `${top[1].plan.gap?.a ?? 0} and ${top[1].plan.gap?.b ?? 0}` },
  }
  const got = await aiChoose({ question: 'Which habit test should this person try first? They are about equally promising.', options, facts, now, complete })
  return got ? { key: got.choice, reason: got.reason } : null
}

/** The next steps the rules allow after a result. The model may only pick among these. */
export function allowedNextSteps(result, offers = [], currentKey = null) {
  const others = offers.filter(o => o.status === 'ready' && o.key !== currentKey)
  const out = []
  const ending = result?.ending
  if (ending === 'clear') out.push({ id: 'keep', label: 'Keep the habit' }, { id: 'drop', label: 'Drop it' })
  if (ending === 'none') out.push({ id: 'drop', label: 'Drop it' }, { id: 'repeat', label: 'Run it again' })
  if (ending === 'not_tested') out.push({ id: 'repeat', label: 'Run it again' })
  for (const o of others.slice(0, 1)) out.push({ id: `try:${o.key}`, label: `Try ${KINDS[o.key].title.toLowerCase()}` })
  if (ending !== 'clear') out.push({ id: 'rest', label: 'Rest for a while' })
  return out
}

/** One suggested next step with a line of why: the model's pick if it passes, else the first the rules allow. */
export async function suggestNext(result, offers, { currentKey = null, now = new Date(), complete } = {}) {
  const options = allowedNextSteps(result, offers, currentKey)
  if (!options.length) return null
  const fallback = { choice: options[0].id, reason: null, label: options[0].label, via: 'rules' }
  const facts = { ending: result.ending, days_each_side_known: result.n ?? 0, any_gain_under: result.ceiling != null && result.ceiling > 0 ? Math.round(result.ceiling * 10) / 10 : null }
  const got = await aiChoose({ question: 'What should this person do after this habit test?', options, facts, now, complete })
  if (!got) return fallback
  const hit = options.find(o => o.id === got.choice)
  return { choice: got.choice, reason: got.reason, label: hit.label, via: 'ai' }
}

export { KIND_KEYS }
