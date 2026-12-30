import { useCallback, useEffect, useState } from 'react'
import { format, parseISO } from 'date-fns'
import toast from 'react-hot-toast'
import { Check, FlaskConical } from 'lucide-react'
import BottomSheet from './BottomSheet'
import { Toggle } from '../pages/log/shared'
import { ResultPanel } from './ExperimentResult'
import {
  getExperimentState, getOffers, startExperiment, stampDinner, saveWalk, startTimerNow, declineToday, setAwayDate,
  clearAwayDate, setExperimentFlag, decideExperiment,
} from '../services/experimentStore'
import { KINDS, makeSchedule, awayLeft, canSetAside, lcFirst, habitText, normalText, MAX_AWAY } from '../services/experiments'
import { reasonLines } from '../services/experimentPlan'
import { planNudges } from '../services/nudgePlanner'
import { fmtClock } from '../services/nudgeTime'
import { toMin } from '../services/personalTargets'

const WALK_CHOICES = [10, 15, 20, 30]
const clock = (m) => (m == null ? '' : fmtClock(((m % 1440) + 1440) % 1440))
const minsWords = (m) => (m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`)

// ── A habit or normal day: do it in one tap ──────────────────────────────────
function DayView({ state, reload, onGo, onClose, onChanged }) {
  const { exp, today_view: v, today } = state
  const kind = KINDS[exp.key], plan = exp.plan || {}
  const [busy, setBusy] = useState(false)
  const [walkMin, setWalkMin] = useState(plan.walkMinutes || 15)
  const [awayOpen, setAwayOpen] = useState(false)

  const done = async (message, fn) => {
    setBusy(true)
    try {
      const out = await fn()
      toast.success(typeof message === 'function' ? message(out) : message)
      await planNudges({ skipAi: true }).catch(() => {})
      await reload(); onChanged?.()
    } catch (e) { toast.error('Could not save that') } finally { setBusy(false) }
  }

  const habit = v?.role === 'habit'
  const usual = exp.key === 'early_dinner' ? plan.usualDinnerMin : exp.key === 'early_night' ? plan.usualBedMin : null
  const sub = (() => {
    if (!v) return 'It starts tomorrow. Today is a normal day.'
    if (!habit) return 'Nothing to do today. Eat and sleep as you usually do.'
    if (v.phase === 'done') return 'Done. Nothing more to do today.'
    if (v.declined) return 'Skipped for today. It counts as not done unless your log says otherwise, and the pair stays in.'
    if (exp.key === 'dinner_walk') return v.phase === 'past' ? 'The evening is over. This day counts as not done unless your log says otherwise.' : `About ${plan.walkMinutes || 15} minutes this evening, between ${clock(plan.walkFromMin)} and ${clock(plan.walkUntilMin)}.`
    if (v.phase === 'past') return 'The cutoff has passed. This day counts as not done unless your log says otherwise.'
    return `${v.left != null ? `${minsWords(v.left)} to go. ` : ''}${usual != null ? `You usually ${exp.key === 'early_night' ? 'go to bed' : 'start'} around ${clock(usual)}.` : ''}`
  })()

  const awayPairs = (() => {
    const sched = makeSchedule(exp.seed, exp.start)
    return sched.filter(p => p.days[0] > today).slice(0, 7)
  })()
  const toggleAway = async (pair) => {
    const set = (exp.away || []).includes(pair.days[1])
    if (set) { await clearAwayDate(pair.days[1]); await reload(); return }
    const out = await setAwayDate(pair.days[1])
    if (!out) { toast.error(canSetAside(exp, pair.days[1], today).why === 'none_left' ? 'No more pairs to set aside' : 'That pair has started'); return }
    await reload(); toast.success('Set aside. A spare pair takes its place.')
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold tracking-wide uppercase text-brand-light">Experiment · {!v ? 'starts tomorrow' : habit ? 'habit day' : 'normal day'}</p>
        <p className="text-2xl font-bold text-text-primary mt-0.5 leading-tight">{habit ? habitText(exp.key, exp.cutoffMin) : v ? 'Nothing to do today' : kind.title}</p>
        <p className="text-sm text-text-secondary mt-1">{sub}</p>
        {v && !habit && <p className="text-sm text-text-muted mt-0.5">{normalText(exp.key)}.</p>}
      </div>

      {habit && v.phase !== 'done' && !v.declined && (
        <div className="space-y-2">
          {exp.key === 'early_dinner' && v.phase !== 'past' && (
            <button disabled={busy} className="btn-primary w-full py-4" onClick={() => done(r => (r.already ? `Dinner already started at ${r.time}` : `Dinner started at ${clock(toMin(r.time))}`), () => stampDinner())}>Starting dinner now</button>
          )}
          {exp.key === 'early_dinner' && <button className="btn-ghost w-full" onClick={() => { onClose(); onGo({ type: 'meal', category: 'dinner' }) }}>Log what I am eating</button>}
          {exp.key === 'dinner_walk' && (
            <>
              <div className="flex gap-2" role="group" aria-label="How long you walked">
                {(WALK_CHOICES.includes(walkMin) ? WALK_CHOICES : [...WALK_CHOICES, walkMin].sort((a, b) => a - b)).map(m => (
                  <button key={m} onClick={() => setWalkMin(m)} aria-pressed={walkMin === m} className={`flex-1 ${walkMin === m ? 'pill-option-active' : 'pill-option'}`}>{m} min</button>
                ))}
              </div>
              <button disabled={busy} className="btn-primary w-full py-4" onClick={() => done('Walk saved', () => saveWalk({ minutes: walkMin }))}>I walked</button>
              <button className="btn-ghost w-full" onClick={() => { onClose(); onGo({ type: 'log', tab: 'move' }) }}>Open the Move tab</button>
            </>
          )}
          {exp.key === 'early_night' && (
            <>
              <button disabled={busy} className="btn-primary w-full py-4" onClick={() => done('Sleep timer started', () => startTimerNow())}>Start sleep timer now</button>
              <button className="btn-ghost w-full" onClick={() => { onClose(); onGo({ type: 'log', tab: 'sleep' }) }}>Open the Sleep tab</button>
            </>
          )}
          <button disabled={busy} className="w-full text-center text-sm font-semibold text-text-secondary py-2"
            onClick={() => done('Okay. No more reminders today.', async () => { await declineToday(); onClose() })}>Not today</button>
        </div>
      )}
      {habit && v.phase === 'done' && (
        <p className="flex items-center gap-2 text-sm font-semibold text-success"><Check size={16} />Done today</p>
      )}

      {habit && plan.hits != null && exp.cutoffMin != null && (
        <p className="text-sm text-text-secondary bg-surface-base rounded-xl px-3 py-2.5">
          <b className="text-text-primary">Why {clock(exp.cutoffMin)}?</b> You managed it on {plan.hits} of your last {plan.n} {exp.key === 'early_dinner' ? 'days' : 'nights'}: a time you can reach, earlier than usual.
        </p>
      )}
      {habit && <p className="text-xs text-text-muted">Not today counts as not done, and the pair stays in. What you do is read from your logs; this sheet only makes it quicker.</p>}

      <div className="border-t border-surface-border pt-3 space-y-2">
        <button onClick={() => setAwayOpen(o => !o)} className="w-full flex items-center justify-between text-sm text-text-secondary" aria-expanded={awayOpen}>
          <span>Away on some days? Set them aside</span>
          <span className="text-text-muted shrink-0 ml-3">{awayLeft(exp)} left ›</span>
        </button>
        {awayOpen && (
          <div className="space-y-1.5">
            <p className="text-xs text-text-muted">A pair set aside is left out whole, and a spare takes its place. Only pairs that have not started can be set aside, so the draw cannot play a part.</p>
            {awayPairs.map(p => {
              const on = (exp.away || []).includes(p.days[1])
              return (
                <button key={p.i} onClick={() => toggleAway(p)} aria-pressed={on}
                  className={`w-full flex items-center justify-between rounded-xl px-3 py-2.5 text-sm ${on ? 'bg-brand/15 text-text-primary font-semibold' : 'bg-surface-elevated text-text-secondary'}`}>
                  <span>{format(parseISO(p.days[0]), 'EEE d MMM')} to {format(parseISO(p.days[1]), 'EEE d')}</span>
                  <span>{on ? 'Set aside' : 'Set aside?'}</span>
                </button>
              )
            })}
          </div>
        )}
        <div className="group-list">
          <Toggle label="Reminders for this test" sublabel="A heads-up and a last call on habit days only" checked={exp.reminders !== false}
            onChange={async on => { await setExperimentFlag('reminders', on); await planNudges({ skipAi: true }).catch(() => {}); await reload() }} />
          <Toggle label="Open this sheet on habit days" sublabel="Once a day, never on a normal day" checked={exp.popup !== false}
            onChange={async on => { await setExperimentFlag('popup', on); await reload() }} />
        </div>
      </div>
    </div>
  )
}

// ── Starting a test: guess first, then the reasons from your own logs ─────────
function PlanView({ state, offerKey, reload, onClose, onChanged }) {
  const offers = state.offers || []
  const offer = offers.find(o => o.key === offerKey) || offers.find(o => o.status === 'ready') || offers[0]
  const [guess, setGuess] = useState(null)
  const [skipped, setSkipped] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setGuess(null); setSkipped(false) }, [offer?.key])
  if (!offer || offer.status === 'hidden') return <p className="text-sm text-text-secondary">Nothing to suggest yet. A few more weeks of logs will help.</p>
  const kind = KINDS[offer.key]
  const top = offers.find(o => o.status === 'ready')
  const reasons = offer.plan ? reasonLines(offer.key, offer.plan) : {}
  const unlikely = offer.plan?.preview?.label === 'unlikely'
  const reveal = guess || skipped

  if (offer.status === 'locked') {
    return (
      <div className="space-y-2">
        <p className="text-xl font-bold text-text-primary">{kind.question}</p>
        <p className="text-sm text-text-secondary">{offer.why}</p>
      </div>
    )
  }
  const go = async () => {
    setBusy(true)
    try {
      await startExperiment({ key: offer.key, guess })
      await planNudges({ skipAi: true }).catch(() => {})
      toast.success('Starts tomorrow. Today is a normal day.')
      await reload(); onChanged?.(); onClose()
    } catch (e) { toast.error(e.message || 'Could not start') } finally { setBusy(false) }
  }
  const numbered = [['pattern', reasons.pattern, 'What your logs already hint.'], ['time', reasons.time, 'Your time.'], ['preview', reasons.preview, 'What four weeks can show for you.'], ['reminders', reasons.reminders, 'Reminders.']].filter(r => r[1])
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold tracking-wide uppercase text-brand-light">{top?.key === offer.key && !unlikely ? 'Suggested for you' : unlikely ? 'Try anyway' : 'A test'}</p>
        <p className="text-xl font-bold text-text-primary leading-tight mt-0.5">{kind.question}</p>
        {offer.aiReason && <p className="text-sm text-text-secondary mt-1">{offer.aiReason}</p>}
      </div>
      <p className="text-sm text-text-secondary leading-relaxed">
        For 4 weeks, a coin flip decides which day of each pair is a <b>habit day</b>: {lcFirst(habitText(offer.key, offer.cutoffMin))}. The other day is normal. Only half the days ask anything of you, and {kind.outcomeText} is read from your logs and kept sealed until the end.
      </p>
      <div>
        <p className="text-sm font-semibold text-text-primary">Your guess first</p>
        <div className="flex flex-wrap gap-2 mt-2">
          {kind.guesses.map(([id, label]) => (
            <button key={id} onClick={() => setGuess(id)} aria-pressed={guess === id} className={guess === id ? 'pill-option-active' : 'pill-option'}>{label}</button>
          ))}
        </div>
        {!reveal && <button onClick={() => setSkipped(true)} className="text-xs text-text-muted underline mt-2">Skip the guess</button>}
      </div>
      {reveal && (
        <div className="space-y-2 border-t border-surface-border pt-3">
          {numbered.map(([k, text, lead], i) => (
            <div key={k} className="flex gap-2.5 text-sm text-text-secondary">
              <span className="w-5 h-5 rounded-full bg-brand/15 text-brand-light text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">{i + 1}</span>
              <span><b className="text-text-primary">{lead}</b> {text}</span>
            </div>
          ))}
          {offer.key === 'early_dinner' && <p className="text-xs text-text-muted">Skip this one if you take medicine with food or have a condition that affects eating.</p>}
          <button onClick={go} disabled={busy} className="btn-primary w-full py-4">{unlikely ? 'Start anyway' : 'Start tomorrow'}</button>
        </div>
      )}
    </div>
  )
}

// ── A finished test ──────────────────────────────────────────────────────────
function ResultView({ state, reload, onClose, onChanged, onNext }) {
  const [offers, setOffers] = useState([])
  useEffect(() => { getOffers().then(setOffers).catch(() => {}) }, [])
  const decide = async (d, tryKey = null) => {
    await decideExperiment(d)
    await planNudges({ skipAi: true }).catch(() => {})
    toast.success(d === 'keep' ? 'Kept. It is in your lab book.' : 'In your lab book.')
    onChanged?.()
    if (tryKey) { await reload(); onNext(tryKey) } else onClose()
  }
  return (
    <div className="space-y-3">
      <div>
        <p className="text-xs font-semibold tracking-wide uppercase text-brand-light">Your experiment has finished</p>
        <p className="text-xl font-bold text-text-primary leading-tight mt-0.5">{habitText(state.exp.key, state.exp.cutoffMin)}: your result</p>
      </div>
      <ResultPanel exp={state.exp} result={state.result} offers={offers} onDecide={decide} onTry={(k) => decide('drop', k)} />
    </div>
  )
}

/**
 * One sheet for a test: today's day (do it in one tap), starting one (guess, then the reasons) and its result.
 * `mode` 'auto' picks by the state; 'plan' starts one (with `offerKey`, or the best offer).
 */
export default function ExperimentSheet({ open, onClose, mode = 'auto', offerKey = null, onGo = () => {}, onChanged }) {
  const [state, setState] = useState(null)
  const [planKey, setPlanKey] = useState(null)
  const reload = useCallback(async () => { try { setState(await getExperimentState()) } catch (e) { console.warn('[Experiments]', e); setState({ exp: null, offers: [] }) } }, [])
  useEffect(() => { if (open) { setPlanKey(offerKey); reload() } }, [open, offerKey, reload])

  let body = null
  if (!state) body = <p className="text-sm text-text-muted py-6 text-center">Reading your logs…</p>
  else if (state.exp && state.ready) body = <ResultView state={state} reload={reload} onClose={onClose} onChanged={onChanged} onNext={(k) => setPlanKey(k)} />
  else if (state.exp) body = <DayView state={state} reload={reload} onGo={onGo} onClose={onClose} onChanged={onChanged} />
  else body = <PlanView state={state} offerKey={planKey} reload={reload} onClose={onClose} onChanged={onChanged} />

  return (
    <BottomSheet open={open} onClose={onClose} title="Experiment" headerRight={<FlaskConical size={16} className="text-text-muted" />}>
      <div className="px-5 pt-4 pb-8 overflow-y-auto">{body}</div>
    </BottomSheet>
  )
}

