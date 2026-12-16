import { useEffect, useState } from 'react'
import { ChevronDown, AlertTriangle } from 'lucide-react'
import { GROQ_MODELS } from '../services/llmApi'
import {
  loadUsage, refreshOpenRouterQuota, drainBackgroundUsage, quotaHint, FEATURE_LABELS, GROQ_DAILY_TOKENS,
} from '../services/aiUsage'

// Settings → AI assistant: tokens used by each feature this week, and what each provider
// says is left today, in the unit it limits. See docs/ai_usage_plan.md.

const n = (v) => Math.round(v || 0).toLocaleString()
const shortModel = (id) => String(id).replace(/^[^/]+\//, '').replace(/:free$/, '')
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
function ago(at, now = Date.now()) {
  const mins = Math.round((now - at) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.round(mins / 60)
  return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
}

function Bar({ share }) {
  return (
    <div className="h-1.5 rounded-full bg-surface-elevated overflow-hidden mt-1.5">
      <div className="h-full rounded-full bg-brand" style={{ width: `${Math.min(100, Math.max(0, share * 100))}%` }} />
    </div>
  )
}

/** The short warning line, for wherever an AI action is offered. */
export function AiQuotaHint({ config, watch }) {
  const [hint, setHint] = useState(null)
  const hasOpenRouter = !!config?.openrouter_api_key, hasGroq = !!config?.groq_api_key
  useEffect(() => {
    if (!hasOpenRouter && !hasGroq) { setHint(null); return }
    loadUsage(Date.now(), { groqModels: hasGroq ? GROQ_MODELS : [] })
      .then(s => setHint(quotaHint(s, { hasOpenRouter, hasGroq })))
      .catch(() => setHint(null))
  }, [hasOpenRouter, hasGroq, watch])
  if (!hint) return null
  return <p className="text-sm text-warning flex items-start gap-1.5"><AlertTriangle size={14} className="shrink-0 mt-0.5" />{hint}</p>
}

export default function AiUsage({ config }) {
  const [summary, setSummary] = useState(null)
  const [showRecent, setShowRecent] = useState(false)
  const hasOpenRouter = !!config?.openrouter_api_key, hasGroq = !!config?.groq_api_key

  useEffect(() => {
    let live = true
    const load = () => loadUsage(Date.now(), { groqModels: hasGroq ? GROQ_MODELS : [] }).then(s => { if (live) setSummary(s) })
    ;(async () => {
      await drainBackgroundUsage()
      await load()
      // OpenRouter's own figure for the key, read fresh whenever this screen opens
      if (hasOpenRouter && await refreshOpenRouterQuota({ force: true })) await load()
    })().catch(() => {})
    return () => { live = false }
  }, [hasOpenRouter, hasGroq])

  if (!summary) return null
  const { openrouter, groq, features, failures, recent } = summary
  const hint = quotaHint(summary, { hasOpenRouter, hasGroq })
  const snap = openrouter.snapshot
  const failedTotal = Object.values(failures).reduce((s, v) => s + v, 0)

  return (
    <div className="card space-y-5">
      <p className="t-heading">AI usage</p>
      {hint && <p className="text-sm text-warning flex items-start gap-1.5"><AlertTriangle size={14} className="shrink-0 mt-0.5" />{hint}</p>}

      {hasOpenRouter && (
        <section className="space-y-1">
          <p className="section-label">OpenRouter{snap && !snap.isFreeTier && snap.limitRemaining != null ? '' : ' · free'}</p>
          {snap?.limit != null ? (
            <>
              <div className="flex justify-between text-sm">
                <span className="text-text-secondary">Requests today</span>
                <span className="tabular-nums text-text-primary font-semibold">{n(snap.used)} of {n(snap.limit)}</span>
              </div>
              <Bar share={snap.limit ? snap.used / snap.limit : 0} />
              <p className="t-caption">
                {n(snap.remaining)} left · resets {clock(openrouter.resetsAt)} · from OpenRouter, {ago(snap.at)} · every device on this key
              </p>
            </>
          ) : (
            <p className="text-sm text-text-secondary">
              {openrouter.sentToday} request{openrouter.sentToday === 1 ? '' : 's'} sent from this phone today. OpenRouter's own figure isn't available right now.
            </p>
          )}
          {snap?.limitRemaining != null && <p className="t-caption">Credit left on the key: {snap.limitRemaining.toFixed(2)}</p>}
        </section>
      )}

      {hasGroq && (
        <section className="space-y-3">
          <p className="section-label">Groq · each model has its own allowance</p>
          {groq.map(g => (
            <div key={g.model} className="space-y-1">
              <p className="text-sm font-semibold text-text-primary">{shortModel(g.model)}</p>
              <div className="flex justify-between text-sm">
                <span className="text-text-secondary">Requests left today</span>
                <span className="tabular-nums text-text-primary">
                  {g.requests ? `${n(g.requests.remainingRequests)}${g.requests.limitRequests != null ? ` of ${n(g.requests.limitRequests)}` : ''}` : '–'}
                </span>
              </div>
              <p className="t-caption">{g.requests ? `From Groq, at its last call ${ago(g.requests.at)}` : 'Shown after its next call'}</p>
              <div className="flex justify-between text-sm">
                <span className="text-text-secondary">Tokens, last 24 hours</span>
                <span className="tabular-nums text-text-primary">about {n(g.tokens24h)} of ~{n(GROQ_DAILY_TOKENS)}</span>
              </div>
              <Bar share={g.tokens24h / GROQ_DAILY_TOKENS} />
              <p className="t-caption">Counted on this phone. Groq's limits page has the exact figure.</p>
            </div>
          ))}
        </section>
      )}

      <section className="space-y-1">
        <p className="section-label">This week, on this phone</p>
        {features.length === 0 ? (
          <p className="text-sm text-text-secondary">No AI calls this week.</p>
        ) : (
          <div className="group-list">
            {features.map(f => (
              <div key={f.feature} className="flex items-center gap-3 py-2.5 text-sm">
                <span className="flex-1 min-w-0">
                  <span className="block text-text-primary">{FEATURE_LABELS[f.feature] || f.feature}</span>
                  {(f.cutShort > 0 || f.failed > 0) && (
                    <span className="block t-caption">
                      {[f.cutShort ? `${f.cutShort} cut short` : null, f.failed ? `${f.failed} failed` : null].filter(Boolean).join(' · ')}
                    </span>
                  )}
                </span>
                <span className="tabular-nums text-text-secondary">{f.calls} call{f.calls === 1 ? '' : 's'}</span>
                <span className="tabular-nums text-text-primary w-20 text-right">{n(f.tokens)} tokens</span>
              </div>
            ))}
          </div>
        )}
        {failedTotal > 0 && (
          <p className="t-caption">
            Failed attempts: {failedTotal} · {Object.entries(failures).map(([k, v]) => `${v} ${k.toLowerCase()}`).join(' · ')}
          </p>
        )}
      </section>

      {recent.length > 0 && (
        <section>
          <button onClick={() => setShowRecent(o => !o)} className="w-full flex items-center gap-2 text-left h-10" aria-expanded={showRecent}>
            <span className="flex-1 text-sm font-semibold text-brand-light">Recent calls</span>
            <ChevronDown size={16} className={`text-text-muted transition-transform ${showRecent ? 'rotate-180' : ''}`} />
          </button>
          {showRecent && (
            <div className="group-list">
              {recent.map(r => (
                <div key={r.id ?? `${r.at}-${r.model}`} className="py-2 text-sm">
                  <div className="flex justify-between gap-2">
                    <span className="text-text-primary truncate">{FEATURE_LABELS[r.feature] || r.feature}</span>
                    <span className={`shrink-0 ${r.ok ? (r.outcome === 'Cut short' ? 'text-warning' : 'text-text-secondary') : 'text-danger'}`}>{r.outcome}</span>
                  </div>
                  <p className="t-caption tabular-nums">
                    {clock(r.at)} · {shortModel(r.model)}{r.tokens ? ` · ${n(r.tokens)} tokens` : ''}{r.reasoningTokens ? ` (${n(r.reasoningTokens)} reasoning)` : ''}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <p className="t-caption">Counted on this phone and kept 90 days. Only numbers are kept: never what was asked or answered.</p>
    </div>
  )
}
