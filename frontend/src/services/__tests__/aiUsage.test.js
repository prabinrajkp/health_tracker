import { describe, it, expect, vi, afterEach } from 'vitest'
import {
  usageOf, groqLimitsOf, nextStep, describeFailure, setUsageRecorder, analyzeFoodWithAI, setOpenRouterModels, GROQ_MODELS,
  rankModels, reasoningFor, nudgeRequests,
} from '../llmApi'
import { summariseUsage, quotaHint, outcomeOf, utcDay, nextUtcReset } from '../aiUsage'

const reply = (content, extra = {}) => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 40, completion_tokens_details: { reasoning_tokens: 10 } }, ...extra }),
})
const fail = (status, body = {}) => ({ ok: false, status, json: async () => body })
const FOOD = '{"name":"Dal","points":3,"idealPortions":1,"category":"good","kcal":150}'

afterEach(() => { vi.unstubAllGlobals(); setUsageRecorder(null); setOpenRouterModels(null) })

describe('reading usage from replies', () => {
  it('takes the token counts both providers send', () => {
    expect(usageOf({ usage: { prompt_tokens: 412, completion_tokens: 96, completion_tokens_details: { reasoning_tokens: 40 }, prompt_tokens_details: { cached_tokens: 5 } } }))
      .toEqual({ promptTokens: 412, completionTokens: 96, reasoningTokens: 40, cachedTokens: 5 })
  })
  it('copes with missing fields and error replies', () => {
    expect(usageOf(null)).toEqual({ promptTokens: 0, completionTokens: 0, reasoningTokens: 0, cachedTokens: 0 })
    expect(usageOf({ error: { code: 429 } }).promptTokens).toBe(0)
  })
  it("reads Groq's per-day request headers, and nothing when they are hidden", () => {
    expect(groqLimitsOf({ 'x-ratelimit-remaining-requests': '93', 'x-ratelimit-limit-requests': '100', 'x-ratelimit-remaining-tokens': '7900', 'x-ratelimit-reset-requests': '14m24s' }))
      .toEqual({ remainingRequests: 93, limitRequests: 100, resetRequests: '14m24s', remainingTokensMinute: 7900 })
    expect(groqLimitsOf({ 'content-type': 'application/json' })).toBeNull()
  })
})

describe('when to stop trying', () => {
  it('skips the rest of a provider when its key is refused', () => {
    expect(nextStep('openrouter', 401)).toBe('provider')
    expect(nextStep('groq', 401)).toBe('provider')
    expect(nextStep('openrouter', 402)).toBe('provider')
  })
  it("skips only the model on Groq's limit, which is per model", () => {
    expect(nextStep('groq', 429, { error: { message: 'Rate limit reached' } })).toBe('model')
  })
  it("skips the rest of OpenRouter on its own free cap, but only the model on a busy provider", () => {
    expect(nextStep('openrouter', 429, { error: { code: 429, metadata: { error_type: 'rate_limit_exceeded' } } })).toBe('provider')
    expect(nextStep('openrouter', 429, { error: { code: 429, metadata: { error_type: 'rate_limit_exceeded', provider_code: 'rate_limited' } } })).toBe('model')
  })
  it("reads the real upstream 429 as one busy model, not OpenRouter's own cap", () => {
    // Seen 2026-12-17 for Gemma and GLM on a free key with requests to spare
    const upstream = { error: { code: 429, message: 'Provider returned error', metadata: {
      raw: 'google/gemma-4-31b-it:free is temporarily rate-limited upstream.', provider_name: 'Google AI Studio',
      provider_error_code: '429', limit_source: 'upstream_provider_shared_pool' } } }
    expect(nextStep('openrouter', 429, upstream)).toBe('model')
    expect(nextStep('openrouter', 429, { error: { metadata: { limit_source: 'upstream_provider_shared_pool' } } })).toBe('model')
    expect(nextStep('openrouter', 429, { error: { code: 429, message: 'Rate limit exceeded', metadata: { error_type: 'rate_limit_exceeded' } } })).toBe('provider')
  })
  it('tries the next model on anything else', () => {
    expect(nextStep('openrouter', 404)).toBe('model')
    expect(nextStep('groq', 500)).toBe('model')
  })
})

describe('every attempt is recorded, with its feature', () => {
  const models = ['a:free', 'b:free', 'c:free']

  it('Groq answers first when both keys are set, and OpenRouter is not touched', async () => {
    setOpenRouterModels(models)
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.includes('groq') ? reply(FOOD) : fail(401))))
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o', groq_api_key: 'g' })
    expect(rows.map(r => `${r.provider}:${r.status}`)).toEqual(['groq:200'])
    expect(rows[0]).toMatchObject({ feature: 'food_lookup', ok: true, finish: 'stop', promptTokens: 100, completionTokens: 40, reasoningTokens: 10 })
  })

  it('a wrong Groq key costs one attempt, then OpenRouter answers', async () => {
    setOpenRouterModels(models)
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    vi.stubGlobal('fetch', vi.fn(async (url) => (url.includes('groq') ? fail(401) : reply(FOOD))))
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o', groq_api_key: 'g' })
    expect(rows.map(r => `${r.provider}:${r.status}`)).toEqual(['groq:401', 'openrouter:200'])
  })

  it("OpenRouter's own daily cap stops OpenRouter after one try", async () => {
    setOpenRouterModels(models)
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    vi.stubGlobal('fetch', vi.fn(async () => fail(429, { error: { code: 429, metadata: { error_type: 'rate_limit_exceeded' } } })))
    await expect(analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })).rejects.toThrow(/OpenRouter: limit reached/)
    expect(rows).toHaveLength(1)
  })

  it("a busy provider behind one OpenRouter model moves on to the next model", async () => {
    setOpenRouterModels(models)
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    let n = 0
    vi.stubGlobal('fetch', vi.fn(async () => (++n === 1 ? fail(429, { error: { metadata: { provider_code: 'rate_limited' } } }) : reply(FOOD))))
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })
    expect(rows.map(r => r.model)).toEqual(['a:free', 'b:free'])
  })

  it("Groq's first model at its limit leaves the second to answer", async () => {
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    vi.stubGlobal('fetch', vi.fn(async (_u, o) => (JSON.parse(o.body).model === GROQ_MODELS[0] ? fail(429) : reply(FOOD))))
    await analyzeFoodWithAI('dal', { groq_api_key: 'g' })
    expect(rows.map(r => `${r.model}:${r.status}`)).toEqual([`${GROQ_MODELS[0]}:429`, `${GROQ_MODELS[1]}:200`])
  })

  it('records a lost connection as status 0', async () => {
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(analyzeFoodWithAI('dal', { groq_api_key: 'g' })).rejects.toThrow(/no connection/)
    expect(rows.every(r => r.status === 0 && !r.ok)).toBe(true)
  })

  it('a recorder that throws never breaks the call', async () => {
    setUsageRecorder({ attempt: () => { throw new Error('disk full') } })
    vi.stubGlobal('fetch', vi.fn(async () => reply(FOOD)))
    await expect(analyzeFoodWithAI('dal', { groq_api_key: 'g' })).resolves.toMatchObject({ name: 'Dal' })
  })

  it('says why in words', () => {
    const e = (provider, status) => Object.assign(new Error(), { provider, status })
    expect(describeFailure([e('openrouter', 429), e('groq', 401)])).toBe('AI is unavailable right now. OpenRouter: limit reached. Groq: the key was not accepted.')
  })
})

describe('which models, in what order', () => {
  it('puts the fast ones first, drops "~" aliases and the duplicates, and the slow ones last', () => {
    expect(rankModels([
      '~recursive/flint-latest:free', 'recursive/flint-v1.1:free', 'liquid/lfm-3-1.7b:free', 'nvidia/nemotron-3.5-super-vl:free',
      '~z-ai/glm-latest:free', 'z-ai/glm-5.3:free', 'google/gemma-4-26b-a4b-it:free', 'google/gemma-4-31b-it:free', 'nvidia/nemotron-3.5-super-vl:free',
    ])).toEqual([
      'z-ai/glm-5.3:free', 'nvidia/nemotron-3.5-super-vl:free', 'google/gemma-4-31b-it:free', 'google/gemma-4-26b-a4b-it:free',
      'liquid/lfm-3-1.7b:free', 'recursive/flint-v1.1:free',
    ])
  })
  it('tries at most four OpenRouter models, so a slow one at the end is never reached', async () => {
    setOpenRouterModels(['z-ai/glm-5.3:free', 'a/b:free', 'c/d:free', 'e/f:free', 'recursive/flint-v1.1:free'])
    const tried = []
    vi.stubGlobal('fetch', vi.fn(async (_u, o) => { tried.push(JSON.parse(o.body).model); return fail(500) }))
    await expect(analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })).rejects.toThrow()
    expect(tried).toEqual(['z-ai/glm-5.3:free', 'a/b:free', 'c/d:free', 'e/f:free'])
  })
  it('skips a model OpenRouter says is gone, for the rest of the session', async () => {
    setOpenRouterModels(['z-ai/glm-5.3:free', 'nvidia/nemotron-3.5-super-vl:free'])
    const tried = []
    vi.stubGlobal('fetch', vi.fn(async (_u, o) => { const m = JSON.parse(o.body).model; tried.push(m); return m === 'z-ai/glm-5.3:free' ? fail(404) : reply(FOOD) }))
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })
    expect(tried).toEqual(['z-ai/glm-5.3:free', 'nvidia/nemotron-3.5-super-vl:free', 'nvidia/nemotron-3.5-super-vl:free'])
  })
})

describe('reasoning', () => {
  it('asks Groq for a low effort, and OpenRouter to switch it off', () => {
    expect(reasoningFor('groq', 'openai/gpt-oss-120b')).toEqual({ reasoning_effort: 'low' })
    expect(reasoningFor('openrouter', 'nvidia/nemotron-3.5-super-vl:free')).toEqual({ reasoning: { enabled: false } })
  })
  it('sends that on every food lookup', async () => {
    const bodies = []
    vi.stubGlobal('fetch', vi.fn(async (_u, o) => { bodies.push(JSON.parse(o.body)); return reply(FOOD) }))
    await analyzeFoodWithAI('dal', { groq_api_key: 'g' })
    expect(bodies[0].reasoning_effort).toBe('low')
  })
  it('asks again with a low effort when a model refuses to stop reasoning, and remembers', async () => {
    setOpenRouterModels(['stubborn/model:free'])
    const bodies = []
    vi.stubGlobal('fetch', vi.fn(async (_u, o) => {
      const b = JSON.parse(o.body); bodies.push(b.reasoning)
      return b.reasoning?.enabled === false ? fail(400, { error: { message: 'Reasoning is mandatory for this endpoint and cannot be disabled.', code: 400 } }) : reply(FOOD)
    }))
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })
    await analyzeFoodWithAI('dal', { openrouter_api_key: 'o' })
    expect(bodies).toEqual([{ enabled: false }, { effort: 'low' }, { effort: 'low' }])
  })
  it('keeps nudge replies from spending their 500 tokens on thinking', () => {
    setOpenRouterModels(['z-ai/glm-5.3:free'])
    const bodies = nudgeRequests('p', {}, { groq_api_key: 'g', openrouter_api_key: 'o' }).map(r => r.body)
    expect(bodies[0].reasoning_effort).toBe('low')
    expect(bodies[1].reasoning).toEqual({ effort: 'low' })
  })
})

describe('slow or silent providers', () => {
  it('records a timeout as taking too long, not as no connection', async () => {
    vi.useFakeTimers()
    const rows = []
    setUsageRecorder({ attempt: r => rows.push(r) })
    vi.stubGlobal('fetch', vi.fn((_u, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))))))
    const p = analyzeFoodWithAI('dal', { groq_api_key: 'g' })
    const check = expect(p).rejects.toThrow(/Groq: took too long/)
    await vi.advanceTimersByTimeAsync(80000)
    await check
    expect(rows[0]).toMatchObject({ status: 0, finish: 'timeout' })
    expect(outcomeOf(rows[0])).toBe('Took too long')
    vi.useRealTimers()
  })
  it('gives up after a minute in all, however many models are left', async () => {
    vi.useFakeTimers()
    setOpenRouterModels(['a/a:free', 'b/b:free', 'c/c:free', 'd/d:free'])
    const tried = []
    vi.stubGlobal('fetch', vi.fn((_u, o) => { tried.push(JSON.parse(o.body).model); return new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) }))
    const p = analyzeFoodWithAI('dal', { groq_api_key: 'g', openrouter_api_key: 'o' })
    const check = expect(p).rejects.toThrow()
    await vi.advanceTimersByTimeAsync(120000)
    await check
    // 25 s each: Groq's two models and one OpenRouter model fit in 60 s, the rest do not start
    expect(tried).toHaveLength(3)
    vi.useRealTimers()
  })
})

describe('the usage summary', () => {
  // 16 Dec 2026, 04:00 UTC = 9:30 AM in India
  const now = Date.UTC(2026, 11, 16, 4, 0)
  const H = 3600000
  const row = (over) => ({ at: now - H, utcDay: utcDay(now - H), provider: 'openrouter', model: 'a:free', feature: 'food_lookup', ok: true, status: 200, finish: 'stop', promptTokens: 300, completionTokens: 100, ...over })

  it("buckets OpenRouter's day by UTC, across 5:30 AM in India", () => {
    // 11 PM in India on the 15th is still the 15th in UTC; 6 AM on the 16th is the 16th
    expect(utcDay(Date.UTC(2026, 11, 15, 17, 30))).toBe('2026-12-15')
    expect(utcDay(Date.UTC(2026, 11, 16, 0, 30))).toBe('2026-12-16')
    expect(nextUtcReset(now).toISOString()).toBe('2026-12-17T00:00:00.000Z')
  })

  it('adds up the week by feature, with cut-short and failed attempts', () => {
    const s = summariseUsage([
      row({}), row({ feature: 'nudges', finish: 'length' }), row({ ok: false, status: 429, promptTokens: 0, completionTokens: 0 }),
      row({ at: now - 8 * 24 * H, feature: 'health_summary' }),
    ], {}, now)
    expect(s.features.map(f => [f.feature, f.calls, f.tokens, f.cutShort, f.failed])).toEqual([
      ['food_lookup', 2, 400, 0, 1], ['nudges', 1, 400, 1, 0],
    ])
    expect(s.failures).toEqual({ 'Limit reached': 1 })
    expect(s.weekTokens).toBe(800)
  })

  it("uses OpenRouter's own figure only when it was read today (UTC)", () => {
    const today = { at: now - 2 * 60000, used: 12, limit: 50, remaining: 38 }
    expect(summariseUsage([], { openrouter: today }, now).openrouter.snapshot).toEqual(today)
    const yesterday = { ...today, at: Date.UTC(2026, 11, 15, 23, 0) }
    const s = summariseUsage([row({})], { openrouter: yesterday }, now)
    expect(s.openrouter.snapshot).toBeNull()
    expect(s.openrouter.sentToday).toBe(1)
  })

  it('counts Groq per model: requests from headers, tokens from the last 24 hours', () => {
    const s = summariseUsage([
      row({ provider: 'groq', model: 'openai/gpt-oss-120b', promptTokens: 1000, completionTokens: 400 }),
      row({ provider: 'groq', model: 'openai/gpt-oss-120b', at: now - 30 * H }),
    ], { groq: { 'openai/gpt-oss-120b': { remainingRequests: 93, limitRequests: 100, at: now - H } } }, now,
    { groqModels: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'] })
    const big = s.groq.find(g => g.model === 'openai/gpt-oss-120b')
    const small = s.groq.find(g => g.model === 'openai/gpt-oss-20b')
    expect(big.tokens24h).toBe(1400)
    expect(big.requests.remainingRequests).toBe(93)
    expect(small).toMatchObject({ tokens24h: 0, requests: null })
  })

  it('names each outcome', () => {
    expect([outcomeOf({ ok: true, finish: 'length' }), outcomeOf({ ok: false, status: 401 }), outcomeOf({ ok: false, status: 0 }), outcomeOf({ ok: true })])
      .toEqual(['Cut short', 'Key not accepted', 'No connection', 'Done'])
  })

  it('warns when little is left, and says Groq may still answer', () => {
    const s = summariseUsage([], { openrouter: { at: now, used: 47, limit: 50, remaining: 3 } }, now)
    const hint = quotaHint(s, { hasOpenRouter: true, hasGroq: true, now })
    expect(hint).toMatch(/^OpenRouter: 3 requests left today, until /)
    expect(hint).toMatch(/Groq may still answer\.$/)
    expect(quotaHint(summariseUsage([], { openrouter: { at: now, used: 10, limit: 50, remaining: 40 } }, now), { hasOpenRouter: true, now })).toBeNull()
  })

  it('warns when every Groq model is nearly out', () => {
    const s = summariseUsage([], { groq: { a: { remainingRequests: 2, at: now }, b: { remainingRequests: 0, at: now } } }, now)
    expect(quotaHint(s, { hasGroq: true, now })).toBe('Groq: 2 requests left today.')
  })
})
