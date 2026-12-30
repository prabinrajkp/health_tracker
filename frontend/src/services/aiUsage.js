// What the AI features have used, and what each provider says is left.
//
// Every attempt is logged by llmApi through the recorder set in App.jsx: numbers, the
// model, the feature and the outcome, never the prompt or the answer. What is left is
// shown in the unit each provider limits: OpenRouter's free tier counts requests per UTC
// day (exact, from GET /api/v1/key); Groq counts requests and tokens per day for each
// model separately (requests exact from its headers, tokens estimated from this log).
// See docs/ai_usage_plan.md.
import db from './db'
import { fetchOpenRouterKey } from './llmApi'
import { NudgeBackground } from './nativePlugins'

const DAY_MS = 86400000
const KEEP_DAYS = 90
const RECENT = 20
const LOW = 5                      // requests left that earn a warning
const QUOTA_REFRESH_MS = 60000     // OpenRouter's figures are read at most once a minute
export const GROQ_DAILY_TOKENS = 200000   // published for gpt-oss; may not be the free figure, so shown as approximate

export const FEATURE_LABELS = {
  food_lookup: 'Food lookups',
  food_bulk: 'Nutrition fill',
  drink_tags: 'Drink tagging',
  health_summary: 'Health summaries',
  exercise_names: 'Exercise names',
  nudges: 'Nudges',
  nudges_background: 'Nudges, in the background',
  experiments: 'Experiments',
  other: 'Other',
}
const FEATURE_ORDER = Object.keys(FEATURE_LABELS)

// OpenRouter's day starts at 00:00 UTC (5:30 AM in India)
export const utcDay = (at) => new Date(at).toISOString().slice(0, 10)

export function nextUtcReset(now = Date.now()) {
  const d = new Date(now)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1))
}
const clockTime = (date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

/** One attempt's outcome, in words. */
export function outcomeOf(row) {
  if (row.ok) return row.finish === 'length' ? 'Cut short' : 'Done'
  switch (row.status) {
    case 0: return row.finish === 'timeout' ? 'Took too long' : 'No connection'
    case 200: return 'Empty reply'
    case 401: return 'Key not accepted'
    case 402: return 'No credit'
    case 403: return 'Blocked by key limits'
    case 404: return 'Model unavailable'
    case 429: return 'Limit reached'
    default: return `Error ${row.status}`
  }
}

const tokensOf = (r) => (r.promptTokens || 0) + (r.completionTokens || 0)

/**
 * Everything the Usage card shows, from the log and the saved provider figures. Pure,
 * so it can be tested at any time of day.
 */
export function summariseUsage(rows = [], quotas = {}, now = Date.now(), { groqModels = [] } = {}) {
  const week = rows.filter(r => r.at >= now - 7 * DAY_MS)
  const byFeature = {}
  for (const r of week) {
    const f = (byFeature[r.feature || 'other'] ||= { feature: r.feature || 'other', calls: 0, failed: 0, tokens: 0, cutShort: 0 })
    f.calls++
    if (!r.ok) f.failed++
    f.tokens += tokensOf(r)
    if (r.ok && r.finish === 'length') f.cutShort++
  }
  const features = Object.values(byFeature)
    .sort((a, b) => FEATURE_ORDER.indexOf(a.feature) - FEATURE_ORDER.indexOf(b.feature))

  const failures = {}
  for (const r of week) if (!r.ok) failures[outcomeOf(r)] = (failures[outcomeOf(r)] || 0) + 1

  // OpenRouter: its own figure when read today (UTC); otherwise what this phone sent today
  const today = utcDay(now)
  const or = quotas.openrouter
  const openrouter = {
    snapshot: or && utcDay(or.at) === today ? or : null,
    sentToday: rows.filter(r => r.provider === 'openrouter' && r.utcDay === today).length,
    resetsAt: nextUtcReset(now),
  }

  // Groq: each model has its own allowance. Requests from its headers, tokens from this log.
  const groqNames = new Set([...groqModels, ...Object.keys(quotas.groq || {}),
    ...rows.filter(r => r.provider === 'groq' && r.at >= now - DAY_MS).map(r => r.model)])
  const groq = [...groqNames].filter(Boolean).map(model => {
    const snap = quotas.groq?.[model]
    return {
      model,
      requests: snap && now - snap.at < DAY_MS ? snap : null,
      tokens24h: rows.filter(r => r.provider === 'groq' && r.model === model && r.at >= now - DAY_MS).reduce((s, r) => s + tokensOf(r), 0),
    }
  })

  const recent = [...rows].sort((a, b) => b.at - a.at).slice(0, RECENT).map(r => ({ ...r, outcome: outcomeOf(r), tokens: tokensOf(r) }))
  return {
    features, failures,
    weekCalls: week.length,
    weekTokens: week.reduce((s, r) => s + tokensOf(r), 0),
    openrouter, groq, recent,
  }
}

/**
 * A short line for when little is left, shown in Settings, beside Ask AI and on the
 * health summary. Null when there is nothing to warn about. It never blocks anything.
 */
export function quotaHint(summary, { hasOpenRouter = false, hasGroq = false, now = Date.now() } = {}) {
  if (!summary) return null
  const lines = []
  const snap = hasOpenRouter ? summary.openrouter?.snapshot : null
  if (snap?.remaining != null && snap.remaining <= LOW) {
    const reset = clockTime(nextUtcReset(now))
    lines.push(snap.remaining <= 0
      ? `OpenRouter's free requests are used up until ${reset}.`
      : `OpenRouter: ${snap.remaining} request${snap.remaining === 1 ? '' : 's'} left today, until ${reset}.`)
  }
  const groqKnown = hasGroq ? (summary.groq || []).filter(g => g.requests?.remainingRequests != null) : []
  if (groqKnown.length && groqKnown.every(g => g.requests.remainingRequests <= LOW)) {
    const left = groqKnown.reduce((s, g) => s + Math.max(0, g.requests.remainingRequests), 0)
    lines.push(left <= 0 ? 'Groq: no requests left today.' : `Groq: ${left} request${left === 1 ? '' : 's'} left today.`)
  } else if (lines.length && hasGroq) {
    lines.push('Groq may still answer.')
  }
  return lines.length ? lines.join(' ') : null
}

// ── Saved provider figures: on this phone only ───────────────────────────────
// Kept in local storage, not the settings table: they belong to this phone, and a
// settings write would redraw the widgets after every AI call.
const QUOTA_KEY = 'hq-ai-quota'
export function readQuotas() {
  try { return JSON.parse(localStorage.getItem(QUOTA_KEY) || '{}') } catch { return {} }
}
function writeQuotas(next) {
  try { localStorage.setItem(QUOTA_KEY, JSON.stringify(next)) } catch { /* the card shows what the log knows */ }
}
export function saveOpenRouterQuota(snapshot) {
  if (!snapshot) return
  writeQuotas({ ...readQuotas(), openrouter: snapshot })
}
export function saveGroqLimits(model, limits, at = Date.now()) {
  if (!model || !limits) return
  const q = readQuotas()
  writeQuotas({ ...q, groq: { ...(q.groq || {}), [model]: { ...limits, at } } })
}

// ── Recording ────────────────────────────────────────────────────────────────
let lastQuotaCheck = 0

/** Reads OpenRouter's figures for the key, at most once a minute unless forced. */
export async function refreshOpenRouterQuota({ force = false } = {}) {
  if (!force && Date.now() - lastQuotaCheck < QUOTA_REFRESH_MS) return null
  const key = (await db.tracker_config.get('openrouter_api_key'))?.value
  if (!key) return null
  lastQuotaCheck = Date.now()
  return fetchOpenRouterKey(key)   // reported back through the recorder, and saved
}

export async function recordAttempt(row, { refresh = true } = {}) {
  const at = row.at || Date.now()
  const { groqLimits, ...rest } = row
  await db.ai_usage.add({ ...rest, at, utcDay: utcDay(at) })
  if (groqLimits && row.model) saveGroqLimits(row.model, groqLimits, at)
  if (refresh && row.provider === 'openrouter') refreshOpenRouterQuota().catch(() => {})
}

// Set once in App.jsx: llmApi reports here
export const usageRecorder = {
  attempt: (row) => { recordAttempt(row).catch(() => {}) },
  quota: (snapshot) => saveOpenRouterQuota(snapshot),
}

/** Calls the background nudge writer made while the app was closed. */
export async function drainBackgroundUsage() {
  try {
    const { usage } = await NudgeBackground.consumeUsage()
    const rows = JSON.parse(usage || '[]')
    for (const r of rows) await recordAttempt({ ...r, feature: 'nudges_background' }, { refresh: false })
    return rows.length
  } catch {
    return 0
  }
}

export async function pruneUsage(now = Date.now()) {
  await db.ai_usage.where('at').below(now - KEEP_DAYS * DAY_MS).delete()
}

export async function loadUsage(now = Date.now(), options = {}) {
  const rows = await db.ai_usage.where('at').aboveOrEqual(now - 7 * DAY_MS).toArray()
  return summariseUsage(rows, readQuotas(), now, options)
}
