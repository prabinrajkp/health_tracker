import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { Check, FlaskConical, Lock } from 'lucide-react'
import { getExperimentState, startExperiment, stopExperiment, decideExperiment } from '../services/experimentStore'
import { KINDS, makeSchedule, habitText, fmtValue, fmtSize, lcFirst, PAIRS_NEEDED, MIN_PAIRS } from '../services/experiments'
import { planNudges } from '../services/nudgePlanner'

// ── Words ────────────────────────────────────────────────────────────────────
const WORDS = {
  early_dinner: { up: 'more sleep', down: 'less sleep' },
  dinner_walk: { up: 'later to bed', down: 'earlier to bed' },
  early_night: { up: 'more steps', down: 'fewer steps' },
}
// "18 min more sleep", for a signed difference in the outcome's own unit
export const phrase = (key, v) => `${fmtSize(KINDS[key].unit, v)} ${v >= 0 ? WORDS[key].up : WORDS[key].down}`
const guessLabel = (key, g) => KINDS[key].guesses.find(([id]) => id === g)?.[1]?.toLowerCase()

const NOT_TESTED = {
  few_pairs: (r) => `Too many days were set aside or had no log, so only ${r.n} full pairs could be compared. At least ${MIN_PAIRS} are needed.`,
  few_done: (r) => `The habit happened on ${Math.round((r.habitRate ?? 0) * 100)}% of habit days. It has to happen to be tested.`,
  alike: () => 'Habit days and normal days looked alike: the habit happened almost as often on normal days.',
  stopped: (r) => `You stopped early, with ${r.n ?? 0} full pairs in. At least ${MIN_PAIRS} are needed for a reading.`,
}

// ── The picture: one line a pair, from the normal day to the habit day ──────────
function PairsPicture({ result }) {
  const { pairs, unit } = result
  const vals = pairs.flatMap(p => [p.habit, p.normal])
  const lo = Math.min(...vals), hi = Math.max(...vals)
  const pad = (hi - lo || 1) * 0.08
  const W = 320, L = 8, R = 8, top = 6, row = 15, H = top + pairs.length * row + 22
  const x = (v) => L + ((v - (lo - pad)) / ((hi + pad) - (lo - pad))) * (W - L - R)
  const ink = { stroke: 'rgb(var(--c-text-muted))' }
  const ticks = [lo, (lo + hi) / 2, hi]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img"
      aria-label={`Your ${pairs.length} pairs of days. Each line joins a normal day to a habit day.`}>
      {pairs.map((p, i) => {
        const y = top + i * row + row / 2
        return (
          <g key={p.habitDay}>
            <line x1={x(p.normal)} x2={x(p.habit)} y1={y} y2={y} style={{ stroke: 'rgb(var(--c-surface-muted))' }} strokeWidth="2" strokeLinecap="round" />
            <circle cx={x(p.normal)} cy={y} r="4.2" fill="rgb(var(--c-surface-card))" style={{ stroke: 'rgb(var(--c-text-secondary))' }} strokeWidth="1.8" />
            <circle cx={x(p.habit)} cy={y} r="4.2" style={{ fill: 'rgb(var(--c-brand))' }} />
          </g>
        )
      })}
      <line x1={x(result.meanNormal)} x2={x(result.meanNormal)} y1={top} y2={top + pairs.length * row} strokeDasharray="3 3" strokeWidth="1" style={ink} />
      <line x1={x(result.meanHabit)} x2={x(result.meanHabit)} y1={top} y2={top + pairs.length * row} strokeWidth="1.5" style={{ stroke: 'rgb(var(--c-brand))' }} />
      {ticks.map((t, i) => (
        <text key={i} x={x(t)} y={H - 4} textAnchor={i === 0 ? 'start' : i === 2 ? 'end' : 'middle'} fontSize="10" style={{ fill: 'rgb(var(--c-text-muted))' }}>{fmtValue(unit, t)}</text>
      ))}
    </svg>
  )
}

function Legend() {
  return (
    <p className="flex items-center gap-4 text-xs text-text-muted">
      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full border-2 border-text-secondary" />Normal day</span>
      <span className="inline-flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-brand" />Habit day</span>
    </p>
  )
}

// ── The result ───────────────────────────────────────────────────────────────
export function ResultBody({ exp, result }) {
  const key = exp.key, kind = KINDS[key]
  if (!result) return null
  if (result.ending === 'not_tested') {
    return <p className="text-sm text-text-secondary leading-relaxed">{(NOT_TESTED[result.reason] || NOT_TESTED.few_pairs)(result)} Nothing is lost: try it again whenever you like.</p>
  }
  const clear = result.ending === 'clear'
  const guessed = exp.guess
  let guessLine = null
  if (guessed) {
    const was = clear ? (result.direction === 'better' ? 'better' : 'worse') : 'same'
    const said = `You guessed ${guessLabel(key, guessed)}.`
    if (guessed === 'same') guessLine = `${said} ${clear ? 'A clear difference showed up.' : 'Nothing clear showed up, which fits.'}`
    else if (clear) guessLine = `${said} ${guessed === was ? 'The test agrees.' : 'It went the other way.'}`
    else guessLine = `${said} Nothing clear showed up.`
  }
  return (
    <div className="space-y-3">
      <PairsPicture result={result} />
      <Legend />
      <p className="text-sm text-text-primary leading-relaxed">
        On habit days, {kind.unit === 'steps' ? 'you walked' : kind.unit === 'h' ? 'you slept' : 'you went to bed at'} <b>{fmtValue(result.unit, result.meanHabit)}</b>.
        On normal days, <b>{fmtValue(result.unit, result.meanNormal)}</b>.
      </p>
      <p className="text-sm text-text-secondary leading-relaxed">
        That is {phrase(key, result.diff)}. The likely range is from <b>{phrase(key, result.ci[0])}</b> to <b>{phrase(key, result.ci[1])}</b>.
      </p>
      <div className={`rounded-xl px-3 py-2.5 ${clear ? 'bg-brand/10' : 'bg-surface-elevated'}`}>
        <p className="text-sm font-semibold text-text-primary">{clear ? `A clear difference: ${phrase(key, result.diff)} on habit days.` : 'Nothing clear showed up.'}</p>
        {!clear && result.ceiling > 0 && (
          <p className="text-sm text-text-secondary mt-0.5">What you can say: any gain is probably under {fmtSize(result.unit, result.ceiling)}.</p>
        )}
        <p className="text-xs text-text-muted mt-1">
          A test this size finds differences of about {fmtSize(result.unit, result.detectable)} or more, so a smaller one could still be there. It is a hint about your own days, not proof.
        </p>
      </div>
      {guessLine && <p className="text-sm text-text-secondary">{guessLine}</p>}
    </div>
  )
}

// ── Running: the 34 drawn days, shown only up to today ───────────────────────
function DayStrip({ exp, today, states }) {
  const sched = makeSchedule(exp.seed, exp.start)
  const lost = new Set(states.filter(p => p.state === 'lost').flatMap(p => p.days))
  return (
    <div className="grid grid-cols-[repeat(17,minmax(0,1fr))] gap-1" aria-label="Days of the experiment">
      {[0, 1].map(row => sched.map(p => {
        const date = p.days[row]
        const shown = date <= today
        const habit = p.habitDay === date
        return (
          <span key={date} title={shown ? (habit ? 'Habit day' : 'Normal day') : 'Not drawn yet'}
            className={`h-3.5 rounded-full border-2 ${!shown ? 'border-surface-border' : habit ? 'bg-brand border-brand' : 'border-text-secondary'} ${lost.has(date) ? 'opacity-30' : ''}`} />
        )
      }))}
    </div>
  )
}

// ── The whole card ───────────────────────────────────────────────────────────
function Start({ offer, onDone }) {
  const kind = KINDS[offer.key]
  const [guess, setGuess] = useState(null)
  const [busy, setBusy] = useState(false)
  const go = async () => {
    setBusy(true)
    try {
      await startExperiment({ key: offer.key, guess })
      planNudges({ skipAi: true }).catch(() => {})
      toast.success('Starts tomorrow. Today is a normal day.')
      await onDone()
    } catch (e) { toast.error(e.message || 'Could not start') } finally { setBusy(false) }
  }
  return (
    <div className="space-y-3 pt-1">
      <p className="text-sm text-text-secondary leading-relaxed">
        For 4 weeks, a coin flip decides which day of each pair is a <b>habit day</b>: {lcFirst(habitText(offer.key, offer.cutoffMin))}.
        The other day is normal. Only half the days ask anything of you. We read {kind.outcomeText} from your logs, and keep it sealed until the end.
      </p>
      <p className="text-sm font-semibold text-text-primary">Your guess first</p>
      <div className="flex flex-wrap gap-2">
        {kind.guesses.map(([id, label]) => (
          <button key={id} onClick={() => setGuess(id)} aria-pressed={guess === id}
            className={guess === id ? 'pill-option-active' : 'pill-option'}>{label}</button>
        ))}
      </div>
      {offer.key === 'early_dinner' && (
        <p className="text-xs text-text-muted">Skip this one if you take medicine with food or have a condition that affects eating.</p>
      )}
      <div className="flex gap-2">
        <button onClick={go} disabled={busy} className="btn-primary flex-1">Start tomorrow</button>
        <button onClick={onDone} className="btn-ghost px-5">Not now</button>
      </div>
    </div>
  )
}

function Offer({ offer, onChanged }) {
  const [open, setOpen] = useState(false)
  const kind = KINDS[offer.key]
  if (offer.status === 'locked') {
    return (
      <div className="flex items-start gap-3 py-2.5 opacity-80">
        <Lock size={16} className="text-text-muted mt-0.5 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-text-primary">{kind.title}</p>
          <p className="text-sm text-text-secondary">{offer.why}</p>
        </div>
      </div>
    )
  }
  return (
    <div className="py-2.5">
      <button onClick={() => setOpen(o => !o)} className="w-full flex items-start gap-3 text-left" aria-expanded={open}>
        <FlaskConical size={16} className="text-brand-light mt-0.5 shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-text-primary">{kind.question}</span>
          <span className="block text-sm text-text-secondary">{habitText(offer.key, offer.cutoffMin)} on half the days, by coin flip.</span>
        </span>
      </button>
      {open && <Start offer={offer} onDone={async () => { setOpen(false); await onChanged() }} />}
    </div>
  )
}

const ENDINGS = { clear: 'Clear difference', none: 'Nothing clear', not_tested: 'Not tested' }

function LabBook({ history, autoOpen }) {
  const [open, setOpen] = useState(autoOpen ? 0 : null)
  useEffect(() => { if (autoOpen) setOpen(0) }, [autoOpen])
  if (!history.length) return null
  return (
    <div className="pt-2">
      <p className="section-label mb-1">Lab book</p>
      <ul className="divide-y divide-surface-border">
        {history.map((h, i) => (
          <li key={`${h.key}-${h.start}`} className="py-2">
            <button onClick={() => setOpen(open === i ? null : i)} aria-expanded={open === i} className="w-full flex items-start gap-3 text-left">
              <span className="flex-1 min-w-0">
                <span className="block text-sm text-text-primary">{KINDS[h.key]?.title}</span>
                <span className="block text-xs text-text-muted">{h.end < h.start ? `planned for ${h.start.slice(5)}, stopped before it began` : `${h.start.slice(5)} to ${h.end.slice(5)}`}{h.decision === 'kept' ? ' · kept' : h.decision === 'dropped' ? ' · dropped' : h.reason === 'stopped' ? ' · stopped early' : ''}</span>
              </span>
              <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-surface-elevated text-text-secondary shrink-0">
                {h.ending === 'clear' && h.result?.diff != null ? phrase(h.key, h.result.diff) : ENDINGS[h.ending]}
              </span>
            </button>
            {open === i && (
              <div className="mt-3">
                {h.result ? <ResultBody exp={{ key: h.key, guess: h.guess }} result={h.result} />
                  : <p className="text-sm text-text-secondary">This one was recorded before results were kept.</p>}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

export default function ExperimentCard() {
  const [state, setState] = useState(null)
  const [confirmStop, setConfirmStop] = useState(false)
  const [justStopped, setJustStopped] = useState(false)
  const load = async () => { try { setState(await getExperimentState()) } catch (e) { console.warn('[Experiments]', e); setState({ offers: [], history: [] }) } }
  useEffect(() => { load() }, [])
  if (!state) return null

  const { exp, history = [] } = state
  const decide = async (d) => {
    await decideExperiment(d)
    planNudges({ skipAi: true }).catch(() => {})
    toast.success(d === 'keep' ? 'Kept. It is in your lab book.' : 'Dropped. It is in your lab book.')
    await load()
  }
  const stop = async () => {
    await stopExperiment()
    planNudges({ skipAi: true }).catch(() => {})
    setConfirmStop(false)
    setJustStopped(true)           // the lab book opens on what it found, or says there was not enough
    await load()
  }

  // A finished test: the result comes first
  if (exp && state.ready) {
    const kind = KINDS[exp.key]
    return (
      <section className="card space-y-3">
        <div>
          <h2 className="t-heading">{habitText(exp.key, exp.cutoffMin)}: your result</h2>
          <p className="text-xs text-text-muted">{kind.title} · {state.result?.n ?? state.progress.usable} full pairs</p>
        </div>
        <ResultBody exp={exp} result={state.result} />
        {state.result?.ending === 'not_tested'
          ? <button onClick={() => decide('drop')} className="btn-primary w-full">Done</button>
          : (
            <div className="flex gap-2">
              <button onClick={() => decide('keep')} className="btn-primary flex-1">Keep it</button>
              <button onClick={() => decide('drop')} className="btn-ghost flex-1">Drop it</button>
            </div>
          )}
      </section>
    )
  }

  // A running test
  if (exp) {
    const kind = KINDS[exp.key]
    const dayNo = Math.max(0, Math.round((new Date(state.today) - new Date(exp.start)) / 86400000) + 1)
    const view = state.today_view
    return (
      <section className="card space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="t-heading">Experiment: {kind.title.toLowerCase()}</h2>
          <span className="text-xs text-text-muted shrink-0">{dayNo <= 0 ? 'starts tomorrow' : `day ${Math.min(dayNo, 28)} of 28`}</span>
        </div>
        {view ? (
          <p className="text-sm text-text-primary">
            Today is a <b>{view.role === 'habit' ? 'habit day' : 'normal day'}</b>: {lcFirst(view.text)}.
            {view.done === true && <span className="inline-flex items-center gap-1 ml-2 text-success"><Check size={14} />done</span>}
          </p>
        ) : dayNo <= 0 ? <p className="text-sm text-text-secondary">It starts tomorrow. Today is a normal day.</p> : null}
        <DayStrip exp={exp} today={state.today} states={state.states} />
        <p className="text-xs text-text-muted">
          {state.progress.usable} of {PAIRS_NEEDED} pairs complete. Filled is a habit day, hollow a normal day, faint a day still to be drawn.{' '}
          {kind.outcomeText[0].toUpperCase() + kind.outcomeText.slice(1)} stays sealed until the end.
        </p>
        {confirmStop ? (
          <div className="flex gap-2">
            <button onClick={stop} className="btn-primary flex-1">Stop it</button>
            <button onClick={() => setConfirmStop(false)} className="btn-ghost flex-1">Keep going</button>
          </div>
        ) : <button onClick={() => setConfirmStop(true)} className="btn-ghost w-full">Stop early</button>}
      </section>
    )
  }

  // Nothing running: what could be tried, and the lab book
  const offers = (state.offers || []).filter(o => o.status !== 'hidden')
  if (!offers.length && !history.length) return null
  return (
    <section className="card space-y-1">
      <div>
        <h2 className="t-heading">Try an experiment</h2>
        <p className="text-sm text-text-secondary mt-0.5">Four weeks, a coin flip for each pair of days, and your own logs for the answer. A result of "nothing clear" is allowed.</p>
      </div>
      <div className="divide-y divide-surface-border">
        {offers.map(o => <Offer key={o.key} offer={o} onChanged={load} />)}
      </div>
      <LabBook history={history} autoOpen={justStopped} />
    </section>
  )
}
