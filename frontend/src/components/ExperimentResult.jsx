import { useEffect, useState } from 'react'
import { KINDS, fmtValue, fmtSize, MIN_PAIRS } from '../services/experiments'
import { suggestNext } from '../services/experimentAi'

// ── Words ────────────────────────────────────────────────────────────────────
const WORDS = {
  early_dinner: { up: 'more sleep', down: 'less sleep' },
  dinner_walk: { up: 'later to bed', down: 'earlier to bed' },
  early_night: { up: 'more steps', down: 'fewer steps' },
}
// "18 min more sleep", for a signed difference in the outcome's own unit
export const phrase = (key, v) => `${fmtSize(KINDS[key].unit, v)} ${v >= 0 ? WORDS[key].up : WORDS[key].down}`
export const guessLabel = (key, g) => KINDS[key].guesses.find(([id]) => id === g)?.[1]?.toLowerCase()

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

// ── The result with what to do next ──────────────────────────────────────────
// One suggested next step from the allowed list (the model's pick if it passes its checks, else the rules'),
// then Keep or Drop. Used in the card on Patterns and in the sheet on Today.
export function ResultPanel({ exp, result, offers = [], onDecide, onTry }) {
  const [next, setNext] = useState(null)
  useEffect(() => {
    let live = true
    suggestNext(result, offers, { currentKey: exp.key }).then(n => { if (live) setNext(n) }).catch(() => {})
    return () => { live = false }
  }, [result?.ending, offers.length, exp.key])
  const tried = next?.choice?.startsWith('try:') ? next.choice.slice(4) : null
  const notTested = result?.ending === 'not_tested'
  return (
    <div className="space-y-3">
      <ResultBody exp={exp} result={result} />
      {next && (
        <div className="rounded-xl bg-surface-elevated px-3 py-2.5">
          <p className="text-xs font-semibold text-text-muted">Suggested next</p>
          <p className="text-sm font-semibold text-text-primary">{next.label}</p>
          {next.reason && <p className="text-sm text-text-secondary mt-0.5">{next.reason}</p>}
        </div>
      )}
      {notTested
        ? <button onClick={() => onDecide('drop')} className="btn-primary w-full">Done</button>
        : (
          <div className="flex gap-2">
            <button onClick={() => onDecide('keep')} className="btn-primary flex-1">Keep it</button>
            <button onClick={() => onDecide('drop')} className="btn-ghost flex-1">Drop it</button>
          </div>
        )}
      {tried && onTry && (
        <button onClick={() => onTry(tried)} className="btn-ghost w-full">Try {KINDS[tried].title.toLowerCase()} next</button>
      )}
    </div>
  )
}
