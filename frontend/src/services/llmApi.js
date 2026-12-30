/**
 * Free-tier LLM nutrition analysis — OpenRouter primary, Groq fallback.
 * Both are OpenAI-chat-completions compatible, so one thin caller covers both.
 * Keys live in tracker_config (openrouter_api_key / groq_api_key), entered once
 * in Settings and reused from there — never hardcoded here.
 */

import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { describeItem } from './workoutItems'

const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'
const GROQ_URL       = 'https://api.groq.com/openai/v1/chat/completions'

// Ordered fallbacks — free-tier models get deprecated/renamed over time, so a
// single call tries each in turn before giving up on that provider. This list is
// only a starting value: refreshed from OpenRouter once a key is set (see below).
// Order measured on 2026-12-17 with this app's own food-lookup request: glm-5.3 and
// nemotron answer in 1 to 10 s; Gemma is quick when its shared pool has room.
const OPENROUTER_MODELS = [
  'z-ai/glm-5.3:free',
  'nvidia/nemotron-3.5-super-vl:free',
  'google/gemma-4-31b-it:free',
  'google/gemma-4-26b-a4b-it:free',
]
// Tried first, in this order, whatever order OpenRouter lists them in
const PREFERRED_MODELS = OPENROUTER_MODELS
// Reasoning models that cannot be switched off and ignore a low effort: the Flint models took
// 128 to 203 s for one food lookup, so they only run after everything else
const SLOW_MODEL = /flint/i

/** Free models in the order to try them: preferred first, slow last, aliases removed. */
export function rankModels(ids = []) {
  const unique = [...new Set(ids)].filter(id => !id.startsWith('~'))   // "~x/y-latest" repeats x/y
  const rank = (id) => (PREFERRED_MODELS.includes(id) ? PREFERRED_MODELS.indexOf(id) : SLOW_MODEL.test(id) ? 1000 : 100)
  return unique.map((id, i) => ({ id, i })).sort((a, b) => rank(a.id) - rank(b.id) || a.i - b.i).map(x => x.id)
}

let liveOpenRouterModels = null
const unavailable = new Set()   // models OpenRouter said no longer exist, skipped until the app restarts
const openRouterModels = () => {
  const ranked = rankModels(liveOpenRouterModels?.length ? liveOpenRouterModels : OPENROUTER_MODELS)
  const live = ranked.filter(id => !unavailable.has(id))
  return (live.length ? live : ranked).slice(0, MAX_TRIES)
}
export function setOpenRouterModels(ids) { liveOpenRouterModels = rankModels(ids) }

// Models tried per provider, and the time one question may take in all. A free model that
// is slow or busy is not worth minutes of waiting: Android also drops network connections
// while the screen is off, which turned a long wait into "No connection".
const MAX_TRIES        = 4
const ATTEMPT_TIMEOUT  = 25000
const CALL_BUDGET_MS   = 60000
export const GROQ_MODELS = [
  // llama-3.3-70b-versatile and llama-3.1-8b-instant were shut down 2026-08-16
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
]

const BULK_BATCH_SIZE = 12

export function hasLlmKey(config) {
  return !!(config?.openrouter_api_key || config?.groq_api_key)
}

const SKIP_MODEL = /code|safety|guard|embed/i
const NEAR_EXPIRY_DAYS = 14

// Keeps general free models that can return JSON and are not about to be removed.
export function pickFreeModels(models, now = new Date()) {
  const soon = now.getTime() + NEAR_EXPIRY_DAYS * 86400000
  return models
    .filter(m => m.id?.endsWith(':free') && !SKIP_MODEL.test(m.id))
    .filter(m => m.supported_parameters?.includes('response_format'))
    .filter(m => !m.expiration_date || new Date(m.expiration_date).getTime() > soon)
    .map(m => m.id)
}

export async function fetchFreeModels() {
  const res = await fetchWithTimeout(`${OPENROUTER_URL.replace('/chat/completions', '')}/models`, {}, 20000)
  if (!res.ok) throw new Error(`OpenRouter models: HTTP ${res.status}`)
  return pickFreeModels((await res.json())?.data || [])
}

// ── Usage ─────────────────────────────────────────────────────────────────────
// Every attempt, successful or not, is reported to a recorder the app sets at start
// (services/aiUsage.js), so this file stays free of database code. Only numbers, the
// model and the feature are reported: never the prompt or the answer.
// See docs/ai_usage_plan.md.
let recorder = null
export function setUsageRecorder(r) { recorder = r }
const report = (kind, row) => { try { recorder?.[kind]?.(row) } catch { /* recording never breaks a call */ } }

const count = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : 0)

/** The token counts both providers put in every reply. */
export function usageOf(data) {
  const u = data?.usage || {}
  return {
    promptTokens:     count(u.prompt_tokens),
    completionTokens: count(u.completion_tokens),
    reasoningTokens:  count(u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens),
    cachedTokens:     count(u.prompt_tokens_details?.cached_tokens),
  }
}

const headerNumber = (h, name) => (h[name] != null && Number.isFinite(Number(h[name])) ? Number(h[name]) : null)

/**
 * Groq's limits for the model that answered. Its request headers always count the
 * day, its token headers always count the minute. Null when the headers are missing,
 * as they are to a web page's fetch.
 */
export function groqLimitsOf(headers = {}) {
  const out = {
    remainingRequests: headerNumber(headers, 'x-ratelimit-remaining-requests'),
    limitRequests:     headerNumber(headers, 'x-ratelimit-limit-requests'),
    resetRequests:     headers['x-ratelimit-reset-requests'] || null,
    remainingTokensMinute: headerNumber(headers, 'x-ratelimit-remaining-tokens'),
  }
  return out.remainingRequests == null && out.limitRequests == null ? null : out
}

// An OpenRouter 429 that comes from the provider behind one model carries that provider's
// details: provider_name, provider_error_code, or a limit_source starting "upstream"
// (seen 2026-12-17: Google AI Studio, "upstream_provider_shared_pool"). One without them is
// OpenRouter's own free-model cap, which covers every free model.
const isUpstream = (meta = {}) =>
  !!(meta.provider_name || meta.provider_code || meta.provider_error_code || /^upstream/.test(meta.limit_source || ''))

/**
 * After a failed attempt: try the next model, or skip the rest of this provider.
 *   401, 402, 403       the key, its credit or its budget: every model behind it fails
 *   429 on Groq         that model's own allowance: Groq limits each model separately
 *   429 on OpenRouter   from OpenRouter itself, its free-model cap covers every free model;
 *                       from the provider behind one model, try the next
 */
export function nextStep(provider, status, body) {
  if (status === 401 || status === 402 || status === 403) return 'provider'
  if (status === 429 && provider === 'openrouter' && !isUpstream(body?.error?.metadata)) return 'provider'
  return 'model'
}

// ── Reasoning ─────────────────────────────────────────────────────────────────
// Free models are reasoning models, and left alone they spend hundreds to thousands of
// tokens thinking about a food lookup: "dal" took 316 to 341 tokens on Groq and 519 to
// 2,868 on OpenRouter, up to 203 s. Measured 2026-12-17: Groq reasoning_effort "low" gives
// 72 to 134 tokens in 0.6 s. On OpenRouter, switching reasoning off takes nemotron from
// 13 s to 1.1 s; models that insist on reasoning refuse that with a 400, and are retried
// with a low effort, which helps glm-5.3 (8.8 s to 2.2 s).
const reasoningMode = new Map()   // OpenRouter model → 'off' or 'low', learned this session

export function reasoningFor(provider, model) {
  if (provider === 'groq') return /gpt-oss/.test(model) ? { reasoning_effort: 'low' } : {}
  return { reasoning: reasoningMode.get(model) === 'low' ? { effort: 'low' } : { enabled: false } }
}
export const LOW_REASONING = { reasoning: { effort: 'low' } }

const reasoningMandatory = (status, data) => status === 400 && /reasoning is mandatory/i.test(data?.error?.message || '')

const OPENROUTER_KEY_URL = OPENROUTER_URL.replace('/chat/completions', '/key')

/** OpenRouter's own figures for the key: free requests today, and credit for paid keys. */
export async function fetchOpenRouterKey(apiKey) {
  try {
    const res = await fetchWithTimeout(OPENROUTER_KEY_URL, { headers: { Authorization: `Bearer ${apiKey}` } }, 10000)
    if (!res.ok) return null
    const data = (await res.json())?.data || {}
    const free = data.free_model_daily_requests || {}
    const snapshot = {
      at: Date.now(),
      used: typeof free.used === 'number' ? free.used : null,
      limit: typeof free.limit === 'number' ? free.limit : null,
      remaining: typeof free.remaining === 'number' ? free.remaining : null,
      limitRemaining: typeof data.limit_remaining === 'number' ? data.limit_remaining : null,
      isFreeTier: data.is_free_tier === true,
    }
    report('quota', snapshot)
    return snapshot
  } catch {
    return null
  }
}

// Requests left today on free models, or null when OpenRouter does not say.
export async function openRouterQuota(apiKey) {
  return (await fetchOpenRouterKey(apiKey))?.remaining ?? null
}

const DEFAULT_TIMEOUT_MS = 45000

async function fetchWithTimeout(url, options, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(url, { ...options, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

export function extractJson(text, opener = '{', closer = '}') {
  if (!text) return null
  const start = text.indexOf(opener)
  const end   = text.lastIndexOf(closer)
  if (start === -1 || end === -1 || end <= start) return null
  try { return JSON.parse(text.slice(start, end + 1)) } catch { return null }
}

const lowerKeys = (h) => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), v]))

/**
 * One POST, returning status, headers and the parsed body. Groq calls on the phone go
 * through Android's own networking: Groq does not expose its rate-limit headers to web
 * pages, and native requests can read every header. Everything else uses fetch.
 */
async function post(url, apiKey, body, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }
  if (url.includes('groq') && Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.request({
      url, method: 'POST', headers, data: body, responseType: 'json',
      connectTimeout: 20000, readTimeout: timeoutMs,
    })
    let data = res.data
    if (typeof data === 'string') { try { data = JSON.parse(data) } catch { data = null } }
    return { status: res.status, ok: res.status >= 200 && res.status < 300, headers: lowerKeys(res.headers), data }
  }
  const res = await fetchWithTimeout(url, { method: 'POST', headers, body: JSON.stringify(body) }, timeoutMs)
  const read = {}
  res.headers?.forEach?.((v, k) => { read[k.toLowerCase()] = v })
  const data = await res.json().catch(() => null)
  return { status: res.status, ok: res.ok, headers: read, data }
}

async function callChat(url, apiKey, model, prompt, { temperature = 0.2, maxTokens, timeoutMs, extra, feature = 'other', retried = false } = {}) {
  const provider = url.includes('groq') ? 'groq' : 'openrouter'
  const label = provider === 'groq' ? 'Groq' : 'OpenRouter'
  const started = Date.now()
  const attempt = (row) => report('attempt', { feature, provider, model, ms: Date.now() - started, ...row })
  const body = {
    model,
    temperature,
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
    messages: [{ role: 'user', content: prompt }],
    // Callers that build the whole body (nudges) pass their own reasoning setting
    ...(extra || reasoningFor(provider, model)),
  }
  let res
  try {
    res = await post(url, apiKey, body, timeoutMs)
  } catch (e) {
    const timedOut = e?.name === 'AbortError'
    attempt({ ok: false, status: 0, finish: timedOut ? 'timeout' : null, ...usageOf(null) })
    const err = new Error(`${label} ${model}: ${timedOut ? 'timed out' : 'no connection'}`)
    err.status = 0
    err.timedOut = timedOut
    err.provider = provider
    throw err
  }
  const groqLimits = provider === 'groq' ? groqLimitsOf(res.headers) : null
  if (!res.ok) {
    attempt({ ok: false, status: res.status, finish: null, ...usageOf(res.data), groqLimits })
    // A model that insists on reasoning refuses it being switched off: ask again for a low effort
    if (provider === 'openrouter' && !extra && !retried && reasoningMandatory(res.status, res.data)) {
      reasoningMode.set(model, 'low')
      return callChat(url, apiKey, model, prompt, { temperature, maxTokens, timeoutMs, extra, feature, retried: true })
    }
    const err = new Error(`${label} ${model}: HTTP ${res.status}`)
    err.status = res.status
    err.provider = provider
    err.model = model
    err.step = nextStep(provider, res.status, res.data)
    throw err
  }
  const choice = res.data?.choices?.[0]
  const content = choice?.message?.content
  attempt({ ok: !!content, status: res.status, finish: choice?.finish_reason || null, ...usageOf(res.data), groqLimits })
  if (!content) throw new Error(`${model}: empty response`)
  return content
}

// The reason a provider gave up, in words, from its last failed attempt
const FAILURE_WORDS = { 0: 'no connection', 401: 'the key was not accepted', 402: 'no credit left', 403: 'blocked by the key\'s limits', 404: 'the models are not available', 429: 'limit reached' }
export function describeFailure(errors) {
  const last = {}
  for (const e of errors) if (e?.provider) last[e.provider] = e
  const parts = Object.entries(last).map(([p, e]) =>
    `${p === 'groq' ? 'Groq' : 'OpenRouter'}: ${e.timedOut ? 'took too long' : FAILURE_WORDS[e.status] || (e.status ? `error ${e.status}` : 'no answer')}`)
  return parts.length ? `AI is unavailable right now. ${parts.join('. ')}.` : 'AI is unavailable right now.'
}

/**
 * Tries Groq first, then OpenRouter, a few models each, within one minute in all.
 * A refused key or OpenRouter's own daily cap skips the rest of that provider; a limit on
 * one model skips only that model.
 */
async function chatCompletion(prompt, config, feature = 'other') {
  const errors = []
  const deadline = Date.now() + CALL_BUDGET_MS
  const tryEach = async (url, key, models) => {
    for (const model of models) {
      const left = deadline - Date.now()
      if (left < 3000) break   // out of time: say so rather than keep a person waiting
      try { return await callChat(url, key, model, prompt, { feature, timeoutMs: Math.min(ATTEMPT_TIMEOUT, left) }) }
      catch (e) {
        errors.push(e)
        if (e.status === 404 && e.model) unavailable.add(e.model)   // listed, but gone
        // A key that is refused, or OpenRouter's own daily cap, fails every model alike
        if (e.step === 'provider') break
      }
    }
    return null
  }
  // Groq first when both keys are set: in measurements on 2026-12-17 it answered in about
  // 1 s where free OpenRouter models took 2 to 200 s, and its two models have separate
  // daily allowances. OpenRouter stays as the fallback.
  const providers = [
    config?.groq_api_key && [GROQ_URL, config.groq_api_key, GROQ_MODELS],
    config?.openrouter_api_key && [OPENROUTER_URL, config.openrouter_api_key, openRouterModels()],
  ].filter(Boolean)
  for (const [url, key, models] of providers) {
    const text = await tryEach(url, key, models)
    if (text) return text
  }
  if (!errors.length) {
    if (providers.length) throw new Error('AI took too long to answer. Try again in a moment.')
    throw new Error('No AI provider configured — add an API key in Settings')
  }
  throw new Error(describeFailure(errors))
}

// ── Nudge copy ────────────────────────────────────────────────────────────────
// This call runs without the user pressing a button and carries behaviour figures,
// so it differs from the rest: Groq first, for its strict JSON and data policy, then
// OpenRouter only on hosts that do not collect data. If nothing qualifies, the
// privacy setting is not relaxed: nudges simply stay rule-written.
const NUDGE_ATTEMPTS   = 2
const NUDGE_TIMEOUT_MS = 20000
// 500 was not enough for 8 messages: on 2026-12-17 both Groq models returned a 400 (JSON cut off
// mid-answer), and with a low reasoning effort gpt-oss-120b still stopped at 7 of 8
const NUDGE_MAX_TOKENS = 1000
const MIN_OPENROUTER_REMAINING = 10
const PRIVATE_ROUTE = { provider: { data_collection: 'deny' } }

export function nudgeRequests(prompt, schema, config) {
  const shared = { temperature: 0.7, max_tokens: NUDGE_MAX_TOKENS, messages: [{ role: 'user', content: prompt }] }
  const requests = []
  if (config?.groq_api_key) {
    for (const model of GROQ_MODELS) {
      requests.push({ url: GROQ_URL, keyName: 'groq', body: { ...shared, model, ...reasoningFor('groq', model),
        response_format: { type: 'json_schema', json_schema: { name: 'nudges', strict: true, schema } } } })
    }
  }
  if (config?.openrouter_api_key) {
    for (const model of openRouterModels()) {
      requests.push({ url: OPENROUTER_URL, keyName: 'openrouter', body: { ...shared, model, ...LOW_REASONING,
        response_format: { type: 'json_object' }, ...PRIVATE_ROUTE } })
    }
  }
  // Both providers get a chance when both have keys
  const groq = requests.filter(r => r.keyName === 'groq'), or = requests.filter(r => r.keyName === 'openrouter')
  return (groq.length && or.length ? [groq[0], or[0]] : requests).slice(0, NUDGE_ATTEMPTS)
}

export async function completeNudges(prompt, schema, config, feature = 'nudges') {
  const reasons = []
  for (const r of nudgeRequests(prompt, schema, config)) {
    const key = r.keyName === 'groq' ? config.groq_api_key : config.openrouter_api_key
    if (r.keyName === 'openrouter') {
      const remaining = await openRouterQuota(key)
      if (remaining != null && remaining < MIN_OPENROUTER_REMAINING) { reasons.push('quota_low'); continue }
    }
    try {
      const { model, messages, temperature, max_tokens, ...extra } = r.body
      const text = await callChat(r.url, key, model, prompt, { temperature, maxTokens: max_tokens, timeoutMs: NUDGE_TIMEOUT_MS, extra, feature })
      return { text, provider: r.keyName, model }
    } catch (e) {
      reasons.push(r.keyName === 'openrouter' && e.status === 404 ? 'no_private_model' : e.status === 429 ? 'rate_limited' : 'failed')
    }
  }
  const err = new Error('Nudge copy not written')
  err.reason = reasons.includes('no_private_model') ? 'no_private_model' : reasons[0] || 'failed'
  throw err
}

const SCORING_GUIDE = `Scoring guide:
points 3 = protein-rich, very healthy (chicken, fish, eggs, dal, lentils, salad)
points 2 = moderately healthy (rice, chapati, milk, yogurt, fruits, paneer)
points 1 = low-nutrition (light fried items, white bread, packaged snacks)
category bad = junk food (deep fried, fast food, sugary drinks, sweets, chips)
category good = everything else`

function singleFoodPrompt(foodName) {
  return `You are a nutrition analyst for an Indian health-tracking app.

Respond with ONLY valid JSON (no markdown, no code fences, no extra text), in exactly this shape:
{"name":"...","points":1|2|3,"idealPortions":number,"category":"good"|"bad","kcal":number,"protein":number,"carbs":number,"fat":number,"isDrink":true|false,"mlPerPortion":number,"reason":"..."}

${SCORING_GUIDE}

Nutrition is for ONE typical Indian household portion (1 chapati, 1 katori dal, 1 cup rice, 1 egg). reason is max 10 words.

isDrink is true only for a beverage that is drunk (tea, coffee, juice, milk, buttermilk, soft drinks), never for food that merely contains liquid (soup, curd, fruit, oats with milk). mlPerPortion is the volume in mL of ONE typical serving of that drink (a cup of tea about 150, a glass of juice about 200), or 0 when isDrink is false.

Analyze: ${foodName}`
}

function bulkFoodsPrompt(labels) {
  const list = labels.map(l => `- ${l}`).join('\n')
  return `You are a nutrition analyst for an Indian health-tracking app.

For EACH food below, give the nutrition of ONE typical Indian household portion
(1 chapati, 1 katori dal, 1 cup rice, 1 egg, 1 glass, 1 piece).

Respond with ONLY a valid JSON array (no markdown, no extra text), in exactly this shape:
[{"name":"...","kcal":number,"protein":number,"carbs":number,"fat":number}, ...]

Keep each "name" EXACTLY as given below, one object per food, same order.

Foods:
${list}`
}

const GOAL_WORDS = { lose: 'lose weight', keep: 'keep their current weight', gain: 'gain weight' }

// Only added once a goal is chosen, so the summary is otherwise unchanged.
function goalBlock(plan, net) {
  if (!plan) return ''
  const lines = [`\n\nBODY GOAL: The user wants to ${GOAL_WORDS[plan.goal]}${plan.muscle ? ' and build muscle' : ''}.`]
  lines.push(plan.goal === 'gain'
    ? 'Frame diet advice around eating enough, with good food. Never suggest eating less, smaller portions or fasting.'
    : 'Frame diet advice around this goal. Never suggest skipping meals or eating very little.')
  if (net?.counts) {
    lines.push(`ESTIMATED CALORIES: eaten ${net.eaten}, burned about ${Math.round(net.burned / 10) * 10}, net about ${Math.round(net.net / 10) * 10}, goal net ${Math.round(net.netGoal)}. These are rough estimates: treat them as a direction, and do not recompute them.`)
  }
  return lines.join('\n')
}

function buildHealthSummaryPrompt(data) {
  const { score, diet, workout, sleep, yesterdayDiet, plan, net } = data

  // Build fasting window
  let fastingText = ''
  if (diet && yesterdayDiet) {
    const dinnerItems = (yesterdayDiet.meal_items || []).filter(i => i.mealType === 'dinner')
    const lastDinner = [...dinnerItems.map(i => i.time).filter(Boolean)].sort().pop()
      || yesterdayDiet.meal_times?.dinner || null
    const bfItems = (diet.meal_items || []).filter(i => i.mealType === 'breakfast')
    const firstBf = [...bfItems.map(i => i.time).filter(Boolean)].sort()[0]
      || diet.meal_times?.breakfast || null
    if (lastDinner && firstBf) {
      const [dh, dm] = lastDinner.split(':').map(Number)
      const [bh, bm] = firstBf.split(':').map(Number)
      let d = dh * 60 + dm, b = bh * 60 + bm
      if (b <= d) b += 24 * 60
      const fh = Math.round(((b - d) / 60) * 10) / 10
      fastingText = `\nFasting window: ${fh} hours (last dinner to first breakfast)`
    }
  }

  // Meals
  const mealLines = []
  const mt = diet?.meal_times || {}
  const mealGroups = ['breakfast', 'lunch', 'dinner', 'snacks']
  for (const type of mealGroups) {
    const items = (diet?.meal_items || []).filter(i => i.mealType === type)
    if (items.length === 0 && !mt[type]) continue
    const timeTag = mt[type] ? ` (at ${mt[type]})` : ''
    const foodList = items.length
      ? items.map(i => `${i.label} ×${i.portions}`).join(', ')
      : 'no items recorded'
    mealLines.push(`  ${type.charAt(0).toUpperCase() + type.slice(1)}${timeTag}: ${foodList}`)
  }
  const dietNotes = [diet?.breakfast_notes, diet?.lunch_notes, diet?.notes].filter(Boolean)

  // Sleep
  const screenH = sleep?.screen_time_hours || 0
  const effectiveSleep = sleep?.sleep_hours ? Math.max(0, sleep.sleep_hours - screenH) : null
  const qualityLabel = { 1: 'Terrible', 2: 'Poor', 3: 'Okay', 4: 'Good', 5: 'Excellent' }

  const lines = [
    `You are a personal health-coaching summarization engine.

Using the user's daily health data, generate a SHORT executive summary focused ONLY on these three pillars:

1. Diet
2. Sleep
3. Workout

For each pillar:
- Identify one meaningful positive aspect from today's data, if one exists.
- Identify one meaningful weakness/problem, ONLY if one exists.
- Do not invent problems when the data does not support them.
- Translate the raw data into a practical insight rather than merely repeating numbers.

Then provide a single "Tomorrow's Focus" with 2–3 highly actionable priorities based on the biggest opportunities from today.

IMPORTANT:
- Prioritize patterns and behaviors over individual food items.
- Consider timing, quantity, consistency, quality, and balance where the available data supports it.
- For sleep, consider duration, bedtime/wake time, sleep quality, screen-time impact, and fasting window when available.
- For diet, consider meal timing, protein, food quality, variety, sweets/processed foods, portions, and late-night eating when available.
- For workout, consider whether exercise was completed, duration, consistency, and intensity when available.
- Do not make medical diagnoses or medical claims.
- Do not praise everything. Be objective and balanced.
- If a pillar has no meaningful negative, simply state the positive and avoid forcing a weakness.
- Keep the tone professional, concise, motivating, and actionable.
- The summary should feel like a human health coach giving a daily executive briefing.

OUTPUT FORMAT (use exactly this structure):

### Today's Executive Summary — [total_score]/100

- 🍽️ **Diet:** [Positive]. **Improve:** [Weakness/opportunity, if applicable].
- 😴 **Sleep:** [Positive]. **Improve:** [Weakness/opportunity, if applicable].
- 💪 **Workout:** [Positive]. **Improve:** [Weakness/opportunity, if applicable].

**Tomorrow's Focus:** [2–3 specific actions based on today's weaknesses while maintaining the positives.]

Do not include unnecessary details, calculations, disclaimers, or a long explanation.

---

DAILY HEALTH DATA:

Total Score: ${score?.total_score ?? 0}/100
Diet Score: ${score?.diet_score ?? 0}/35 | Workout Score: ${score?.workout_score ?? 0}/35 | Sleep Score: ${score?.sleep_score ?? 0}/30${score?.fasting_score > 0 ? ` | Fasting Bonus: ${score.fasting_score}/10` : ''}

DIET:
${mealLines.length ? mealLines.join('\n') : '  No meals logged'}${fastingText}${dietNotes.length ? `\n  Notes: ${dietNotes.join('; ')}` : ''}

SLEEP:
${sleep?.sleep_time ? `  Bedtime: ${sleep.sleep_time}` : '  Bedtime: Not recorded'}
${sleep?.wake_time ? `  Wake time: ${sleep.wake_time}` : '  Wake time: Not recorded'}
${sleep?.sleep_hours > 0 ? `  Total sleep: ${sleep.sleep_hours} hours` : '  Duration: Not recorded'}${screenH > 0 ? `\n  Screen time before bed: ${screenH} hours (effective sleep: ${effectiveSleep} hours)` : ''}${sleep?.quality ? `\n  Quality: ${qualityLabel[sleep.quality] || sleep.quality}/5` : ''}${sleep?.notes ? `\n  Notes: ${sleep.notes}` : ''}

WORKOUT:
${workout?.workout_items?.length ? `  Exercise: ${workout.workout_items.map(i => `${i.name}${describeItem(i) ? ` (${describeItem(i)})` : ''}`).join(', ')}` : workout?.exercise_type ? `  Exercise: ${workout.exercise_type}${workout.exercise_duration_minutes ? ` — ${workout.exercise_duration_minutes} min` : ''}` : '  No workout logged'}${workout?.notes ? `\n  Notes: ${workout.notes}` : ''}${goalBlock(plan, net)}`,
  ]
  return lines.join('')
}

export async function generateHealthSummary(data, config) {
  return await chatCompletion(buildHealthSummaryPrompt(data), config, 'health_summary')
}

const num = (v) => (v == null || isNaN(Number(v)) ? null : Math.max(0, Math.round(Number(v) * 10) / 10))

function normaliseSingle(json, fallbackName) {
  if (!json) return null
  const points = Number(json.points)
  if (!points || points < 0.5 || points > 10) return null
  return {
    name:          json.name || fallbackName,
    points,
    idealPortions: Number(json.idealPortions) || 1,
    category:      json.category === 'bad' ? 'bad' : 'good',
    kcal:          num(json.kcal),
    protein:       num(json.protein),
    carbs:         num(json.carbs),
    fat:           num(json.fat),
    isDrink:       json.isDrink === true && Number(json.mlPerPortion) > 0,
    mlPerPortion:  json.isDrink === true ? num(json.mlPerPortion) : null,
    reason:        json.reason || '',
  }
}

/** Analyzes one food (existing or newly added) — points, category, ideal portions, macros. */
export async function analyzeFoodWithAI(foodName, config) {
  const text   = await chatCompletion(singleFoodPrompt(foodName), config, 'food_lookup')
  const result = normaliseSingle(extractJson(text), foodName)
  if (!result) throw new Error("Couldn't parse the AI response — try again")
  return result
}

/**
 * Fills nutrition (kcal/protein/carbs/fat) for a batch of existing foods that
 * are missing it. Returns a Map keyed by lower-cased label.
 */
export async function bulkAnalyzeFoodsWithAI(labels, config, onProgress) {
  const results = new Map()
  for (let i = 0; i < labels.length; i += BULK_BATCH_SIZE) {
    const batch = labels.slice(i, i + BULK_BATCH_SIZE)
    const text  = await chatCompletion(bulkFoodsPrompt(batch), config, 'food_bulk')
    const json  = extractJson(text, '[', ']')
    if (Array.isArray(json)) {
      for (const row of json) {
        if (!row?.name || row.kcal == null) continue
        results.set(String(row.name).toLowerCase().trim(), {
          kcal: num(row.kcal), protein: num(row.protein), carbs: num(row.carbs), fat: num(row.fat),
        })
      }
    }
    onProgress?.(Math.min(i + BULK_BATCH_SIZE, labels.length), labels.length)
  }
  if (results.size === 0) throw new Error("Couldn't parse the AI response — try again")
  return results
}

function bulkDrinksPrompt(labels) {
  const list = labels.map(l => `- ${l}`).join('\n')
  return `You are helping an Indian health-tracking app decide which of its foods are drinks.

For EACH item below, say whether it is a beverage that is drunk (tea, coffee, juice, milk,
buttermilk, lassi, soft drinks, coconut water). Food that merely contains liquid is NOT a
drink (soup, curd, fruit, oats with milk, ice cream).

Respond with ONLY a valid JSON array (no markdown, no extra text), in exactly this shape:
[{"name":"...","isDrink":true|false,"mlPerPortion":number}, ...]

mlPerPortion is the volume in mL of ONE typical Indian household serving of that drink
(a cup of tea or coffee about 150, a glass of juice or milk about 200), or 0 when isDrink is false.

Keep each "name" EXACTLY as given below, one object per item, same order.

Items:
${list}`
}

/**
 * Decides which of a batch of foods are drinks, and the volume of one serving.
 * Returns a Map keyed by lower-cased label → { isDrink, mlPerPortion }.
 */
export async function bulkTagDrinksWithAI(labels, config, onProgress) {
  const results = new Map()
  for (let i = 0; i < labels.length; i += BULK_BATCH_SIZE) {
    const batch = labels.slice(i, i + BULK_BATCH_SIZE)
    const text  = await chatCompletion(bulkDrinksPrompt(batch), config, 'drink_tags')
    const json  = extractJson(text, '[', ']')
    if (Array.isArray(json)) {
      for (const row of json) {
        if (!row?.name || typeof row.isDrink !== 'boolean') continue
        results.set(String(row.name).toLowerCase().trim(), {
          isDrink: row.isDrink, mlPerPortion: row.isDrink ? num(row.mlPerPortion) : null,
        })
      }
    }
    onProgress?.(Math.min(i + BULK_BATCH_SIZE, labels.length), labels.length)
  }
  if (results.size === 0) throw new Error("Couldn't parse the AI response — try again")
  return results
}

// ── Exercise names ────────────────────────────────────────────────────────────
// The AI only says which library entry a name means. It is never asked for calories,
// METs or minutes: the app works those out, so they are the same every time. Only the
// names are sent, never weight or anything else about the user.
export function exerciseMappingPrompt(names, library) {
  const options = library.map(e => `${e.id}: ${e.name} (${e.kind})`).join('\n')
  return `You match exercise names written by gym-goers and athletes to a fixed list.

Respond with ONLY a valid JSON array (no markdown, no extra text), one object per name, same order:
[{"text":"...","library":"<an id from the list, or null>","effort":"normal"|"hard"}]

Keep "text" exactly as given. Use null when nothing in the list fits. effort is "hard" only
when the name itself says so (sprints, competitive, heavy), otherwise "normal".
Do not add calories, minutes or any other field.

List:
${options}

Names:
${names.map(n => `- ${n}`).join('\n')}`
}

/**
 * The library ids the AI picked, checked: an id not in the library is dropped, so a
 * made-up answer can never become a logged exercise. Returns { [name]: { library, effort } }.
 */
export function parseExerciseMapping(text, names, validIds) {
  const rows = extractJson(text, '[', ']')
  if (!Array.isArray(rows)) return {}
  const out = {}
  rows.forEach((row, i) => {
    const name = names.includes(row?.text) ? row.text : names[i]
    if (!name || !validIds.has(row?.library)) return
    out[name] = { library: row.library, effort: row.effort === 'hard' ? 'hard' : 'normal' }
  })
  return out
}

export async function mapExercisesWithAI(names, library, config) {
  if (!names.length) return {}
  const text = await chatCompletion(exerciseMappingPrompt(names, library), config, 'exercise_names')
  return parseExerciseMapping(text, names, new Set(library.map(e => e.id)))
}
