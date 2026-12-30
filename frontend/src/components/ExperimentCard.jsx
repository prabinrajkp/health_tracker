import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { Check, FlaskConical, Lock } from 'lucide-react'
import { getExperimentState, getOffers, stopExperiment, decideExperiment } from '../services/experimentStore'
import { KINDS, makeSchedule, habitText, lcFirst, PAIRS_NEEDED } from '../services/experiments'
import { planNudges } from '../services/nudgePlanner'
import { phrase, ResultBody, ResultPanel } from './ExperimentResult'
import ExperimentSheet from './ExperimentSheet'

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

const CHANCE = { likely: 'Likely to show a result', possible: 'Possible', unlikely: 'Unlikely for you' }

function Offer({ offer, top, onOpen }) {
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
  const label = offer.plan?.preview?.label
  return (
    <button onClick={() => onOpen(offer.key)} className="w-full flex items-start gap-3 py-2.5 text-left">
      <FlaskConical size={16} className="text-brand-light mt-0.5 shrink-0" />
      <span className="flex-1 min-w-0">
        {top && <span className="block text-[11px] font-semibold tracking-wide uppercase text-brand-light">Suggested for you</span>}
        <span className="block text-sm font-semibold text-text-primary">{kind.question}</span>
        <span className="block text-sm text-text-secondary">{habitText(offer.key, offer.cutoffMin)} on half the days, by coin flip.</span>
        {label && <span className={`inline-block mt-1 text-xs font-semibold px-2 py-0.5 rounded-full ${label === 'unlikely' ? 'bg-warning/15 text-warning' : 'bg-surface-elevated text-text-secondary'}`}>{CHANCE[label]}</span>}
      </span>
    </button>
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
                <span className="block text-xs text-text-muted">{h.end < h.start ? `planned for ${h.start.slice(5)}, stopped before it began` : `${h.start.slice(5)} to ${h.end.slice(5)}`}{h.decision === 'kept' ? ' · kept' : h.decision === 'dropped' ? ' · dropped' : h.reason === 'stopped' ? ' · stopped early' : ''}{h.away ? ` · ${h.away} set aside` : ''}</span>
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
  const [offers, setOffers] = useState([])
  const [confirmStop, setConfirmStop] = useState(false)
  const [justStopped, setJustStopped] = useState(false)
  const [sheet, setSheet] = useState({ open: false, key: null })
  const load = async () => {
    try {
      const s = await getExperimentState()
      setState(s)
      if (s.exp && s.ready) setOffers(await getOffers().catch(() => []))
    } catch (e) { console.warn('[Experiments]', e); setState({ offers: [], history: [] }) }
  }
  useEffect(() => { load() }, [])
  if (!state) return null

  const { exp, history = [] } = state
  const decide = async (d, tryKey = null) => {
    await decideExperiment(d)
    planNudges({ skipAi: true }).catch(() => {})
    toast.success(d === 'keep' ? 'Kept. It is in your lab book.' : 'In your lab book.')
    await load()
    if (tryKey) setSheet({ open: true, key: tryKey })
  }
  const stop = async () => {
    await stopExperiment()
    planNudges({ skipAi: true }).catch(() => {})
    setConfirmStop(false)
    setJustStopped(true)           // the lab book opens on what it found, or says there was not enough
    await load()
  }
  const openSheet = (key = null) => setSheet({ open: true, key })
  const sheetEl = <ExperimentSheet open={sheet.open} offerKey={sheet.key} onClose={() => setSheet({ open: false, key: null })} onChanged={load} onGo={() => {}} />

  // A finished test: the result comes first
  if (exp && state.ready) {
    const kind = KINDS[exp.key]
    return (
      <section className="card space-y-3">
        <div>
          <h2 className="t-heading">{habitText(exp.key, exp.cutoffMin)}: your result</h2>
          <p className="text-xs text-text-muted">{kind.title} · {state.result?.n ?? state.progress.usable} full pairs</p>
        </div>
        <ResultPanel exp={exp} result={state.result} offers={offers} onDecide={decide} onTry={(k) => decide('drop', k)} />
        {sheetEl}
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
        <button onClick={() => openSheet()} className="btn-primary w-full">Open today's sheet</button>
        {confirmStop ? (
          <div className="flex gap-2">
            <button onClick={stop} className="btn-primary flex-1">Stop it</button>
            <button onClick={() => setConfirmStop(false)} className="btn-ghost flex-1">Keep going</button>
          </div>
        ) : <button onClick={() => setConfirmStop(true)} className="btn-ghost w-full">Stop early</button>}
        {sheetEl}
      </section>
    )
  }

  // Nothing running: what could be tried, ranked, and the lab book
  const live = (state.offers || []).filter(o => o.status !== 'hidden')
  if (!live.length && !history.length) return null
  const fair = live.filter(o => o.status === 'locked' || o.plan?.preview?.label !== 'unlikely')
  const unlikely = live.filter(o => o.status === 'ready' && o.plan?.preview?.label === 'unlikely')
  const firstReady = fair.find(o => o.status === 'ready')
  return (
    <section className="card space-y-1">
      <div>
        <h2 className="t-heading">Try an experiment</h2>
        <p className="text-sm text-text-secondary mt-0.5">Four weeks, a coin flip for each pair of days, and your own logs for the answer. A result of "nothing clear" is allowed.</p>
      </div>
      <div className="divide-y divide-surface-border">
        {fair.map(o => <Offer key={o.key} offer={o} top={o.key === firstReady?.key} onOpen={openSheet} />)}
      </div>
      {unlikely.length > 0 && (
        <div className="pt-2">
          <p className="section-label mb-0.5">Try anyway</p>
          <p className="text-xs text-text-muted mb-1">Your own nights or days vary too much for four weeks to show much here. You can still learn your range.</p>
          <div className="divide-y divide-surface-border">
            {unlikely.map(o => <Offer key={o.key} offer={o} top={false} onOpen={openSheet} />)}
          </div>
        </div>
      )}
      <LabBook history={history} autoOpen={justStopped} />
      {sheetEl}
    </section>
  )
}
