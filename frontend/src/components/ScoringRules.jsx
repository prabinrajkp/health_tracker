import { useEffect, useMemo, useState } from 'react'
import { format, subDays } from 'date-fns'
import { ChevronDown, RotateCcw } from 'lucide-react'
import db from '../services/db'
import { getConfig, getDayKind } from '../api/client'
import { getPersonal } from '../services/localStore'
import { planOn, fastingCounts } from '../services/bodyGoal'
import { isMinor } from '../services/dietetics'
import { isImplausibleNight } from '../services/sleepGuard'
import { toMin, dinnerStartOf, dinnerLimitOn } from '../services/personalTargets'
import { sleepCard, dinnerCard, fastingCard, caloriesCard, workoutCard } from '../services/ruleModel'
import { Toggle } from '../pages/log/shared'
import { fmtClock } from '../services/nudgeTime'

const ymd = (d) => format(d, 'yyyy-MM-dd')

// ── Small pieces ─────────────────────────────────────────────────────────────
const Tag = ({ kind }) => (
  <span className={`inline-block text-[11px] font-semibold px-2 py-0.5 rounded-full mr-1.5 align-[1px] ${kind === 'yours' ? 'bg-brand/15 text-brand-light' : 'bg-surface-elevated text-text-secondary'}`}>
    {kind === 'yours' ? 'Yours' : 'Fixed'}
  </span>
)

const Line = ({ kind, children }) => <p className="text-sm text-text-secondary leading-relaxed"><Tag kind={kind} />{children}</p>

function Last({ last }) {
  if (!last) return null
  const cls = last.applied === false || last.kind === 'full' ? 'badge-success' : last.kind === 'half' || last.kind === 'part' || last.applied ? 'badge-warning' : 'badge'
  return <span className={`${cls} mt-2 inline-flex`}>{last.text}</span>
}

function RuleHead({ title, pts, danger }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <p className="text-base font-semibold text-text-primary">{title}</p>
      {pts != null && <span className={`text-sm tabular-nums ${danger ? 'text-danger' : 'text-text-secondary'}`}>{pts}</span>}
    </div>
  )
}

function Card({ title, pts, children }) {
  return (
    <section className="card space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="t-heading">{title}</h2>
        {pts && <span className="text-sm text-text-secondary tabular-nums">{pts}</span>}
      </div>
      {children}
    </section>
  )
}

// ── The bedtime strip: your zones above, the fixed rule beneath, last night as a marker ──────
function BedStrip({ bed }) {
  const { zones, lastBedMin, usualMin } = bed
  const lo0 = usualMin != null ? Math.min(1260, usualMin - 105) : 1260
  const hi0 = usualMin != null ? Math.max(1620, usualMin + 105) : 1620
  const axisMin = Math.floor(lo0 / 60) * 60, axisMax = Math.ceil(hi0 / 60) * 60
  const W = 340, L = 20, span = W - 2 * L
  const x = (m) => L + ((Math.min(Math.max(m, axisMin), axisMax) - axisMin) / (axisMax - axisMin)) * span
  const rect = (a, b) => ({ x: x(a), width: Math.max(0, x(b) - x(a)) })
  const hours = []
  for (let m = axisMin; m <= axisMax; m += 60) hours.push(m)
  const label = (m) => fmtClock(m)
  const sleepInk = { fill: 'rgb(var(--c-cat-sleep))' }, mute = { fill: 'rgb(var(--c-text-muted))' }, ink = { fill: 'rgb(var(--c-text-primary))' }
  const yours = zones.yoursFull != null
  return (
    <svg viewBox={yours ? '0 0 340 116' : '0 64 340 52'} className="w-full" role="img"
      aria-label="Bedtime zones: where your own rule pays full and half, and where the fixed rule pays">
      {hours.map(m => (
        <g key={m}>
          <line x1={x(m)} x2={x(m)} y1="92" y2="97" style={{ stroke: 'rgb(var(--c-surface-border))' }} />
          <text x={x(m)} y="110" textAnchor="middle" fontSize="10" style={mute}>{label(m)}</text>
        </g>
      ))}
      {yours && (
        <g>
          <text x={L} y="14" fontSize="10.5" fontWeight="600" style={{ fill: 'rgb(var(--c-brand-light))' }}>Yours</text>
          {zones.yoursHalf.map((z, i) => <rect key={i} {...rect(z[0], z[1])} y="34" height="26" rx="9" style={sleepInk} opacity=".22" />)}
          <rect {...rect(zones.yoursFull[0], zones.yoursFull[1])} y="34" height="26" rx="9" style={sleepInk} />
          <text x={(x(zones.yoursFull[0]) + x(zones.yoursFull[1])) / 2} y="51" textAnchor="middle" fontSize="11" fontWeight="600" fill="#fff">full</text>
          <line x1={x(usualMin)} x2={x(usualMin)} y1="28" y2="66" strokeDasharray="2 2" strokeWidth="1.5" style={{ stroke: 'rgb(var(--c-text-primary))' }} />
          <text x={x(usualMin) - 4} y="24" textAnchor="end" fontSize="10" style={ink}>usual</text>
        </g>
      )}
      {lastBedMin != null && (
        <g>
          <path d={`M${x(lastBedMin)} 27 l-5 -8 h10 z`} style={ink} />
          <text x={x(lastBedMin) + 8} y="24" fontSize="10" style={ink}>last night</text>
        </g>
      )}
      <text x={L} y="76" fontSize="10.5" fontWeight="600" style={{ fill: 'rgb(var(--c-text-secondary))' }}>Fixed</text>
      <rect {...rect(zones.fixedFull[0], zones.fixedFull[1])} y="80" height="14" rx="5" style={{ fill: 'rgb(var(--c-text-secondary))' }} opacity=".85" />
      <rect {...rect(zones.fixedHalf[0], zones.fixedHalf[1])} y="80" height="14" rx="5" style={{ fill: 'rgb(var(--c-text-secondary))' }} opacity=".3" />
    </svg>
  )
}

function Ladder({ steps }) {
  return (
    <div className="flex gap-1.5" role="img" aria-label="The latest dinner that costs nothing, week by week">
      {steps.map((s, i) => (
        <div key={i} className={`flex-1 rounded-xl py-1.5 text-center ${i === 0 ? 'bg-brand/15 ring-2 ring-brand' : s.floor ? 'bg-surface-card ring-1 ring-surface-border' : 'bg-surface-elevated'}`}>
          <p className="text-sm font-semibold tabular-nums text-text-primary">{fmtClock(s.min)}</p>
          <p className="text-[11px] text-text-muted">{s.when}</p>
        </div>
      ))}
    </div>
  )
}

// ── The screen ───────────────────────────────────────────────────────────────
export default function ScoringRules({ weights, switchOn, onSwitch, restOn, onRest, onReset, children }) {
  // Read here, not borrowed from the store: this screen can be the first thing opened
  const [config, setConfig] = useState({})
  const [dayKind, setDayKind] = useState(null)     // 'sick', 'rest' or null: today is set aside
  const [personal, setPersonal] = useState(null)
  const [last, setLast] = useState({ sleep: null, dinnerMin: null, dinnerLimit: null, nights: 0 })
  const [adjustOpen, setAdjustOpen] = useState(false)

  useEffect(() => {
    let live = true
    ;(async () => {
      const now = new Date(), today = ymd(now), yesterday = ymd(subDays(now, 1))
      const [p, sleep, dietToday, dietYesterday, nights, rows, kind] = await Promise.all([
        getPersonal(today).catch(() => null),
        db.sleep_logs.get({ date: today }).catch(() => null),
        db.diet_logs.get({ date: today }).catch(() => null),
        db.diet_logs.get({ date: yesterday }).catch(() => null),
        db.sleep_logs.where('date').between(ymd(subDays(now, 28)), today, true, false).toArray().catch(() => []),
        getConfig().catch(() => []),
        getDayKind(today).catch(() => null),
      ])
      if (!live) return
      const map = Object.fromEntries(rows.map(r => [r.key, r.value]))
      // The most recent dinner, read the way the score reads it, against the limit of the day it was eaten
      const dToday = toMin(dinnerStartOf(dietToday)), dYesterday = toMin(dinnerStartOf(dietYesterday))
      const dinnerDate = dToday != null ? today : dYesterday != null ? yesterday : null
      setConfig(map); setDayKind(kind); setPersonal(p)
      setLast({
        sleep: sleep || null, dinnerMin: dToday ?? dYesterday, dinnerLimit: dinnerDate ? dinnerLimitOn(map, dinnerDate) : null,
        nights: nights.filter(n => n.sleep_time && !isImplausibleNight(n)).length,
      })
    })()
    return () => { live = false }
  }, [switchOn])

  const plan = planOn(config, ymd(new Date()))
  const adult = !isMinor(config)
  const bodyData = !!(config.height_cm && config.birth_year && config.gender)
  const showCalories = adult && bodyData && config.hide_calories !== 'true'
  // A sick or rest day is not scored, so there is nothing to show for last night
  const sleep = useMemo(() => sleepCard({ weights, personal, nights: last.nights, last: dayKind ? null : last.sleep, switchOn }), [weights, personal, last, switchOn, dayKind])
  const dinner = useMemo(() => dinnerCard({ weights, personal, lastDinnerMin: dayKind ? null : last.dinnerMin, lastDinnerLimit: last.dinnerLimit }), [weights, personal, last, dayKind])
  const fasting = fastingCard({ weights })
  const calories = caloriesCard({ weights })
  const workout = workoutCard({ weights })

  return (
    <div className="space-y-4">
      <p className="text-xs text-text-muted px-1">
        What each rule pays today. Sleep and dinner follow your own rhythm once it is on; the fixed rule keeps counting when it pays more.
      </p>

      <section className="card">
        <div className="group-list">
          <Toggle label="Score sleep and dinner against my own times"
            sublabel="The better of the fixed rule and yours. Points can only go up. Applies from today"
            checked={switchOn} onChange={onSwitch} />
          <Toggle label="Rest day option on Today"
            sublabel="A planned day off: no score, your streak is safe, and the drinks goal stays"
            checked={restOn} onChange={onRest} />
        </div>
        {dayKind && (
          <p className="text-xs text-text-muted mt-2">Today is set aside as a {dayKind === 'rest' ? 'rest' : 'sick'} day, so nothing is scored today and the lines below show no points.</p>
        )}
        {switchOn && (
          <p className="text-xs text-text-muted mt-2">
            {sleep.building
              ? `Your sleep times need ${sleep.building.need} nights: ${sleep.building.have} of ${sleep.building.need} so far. Until then the fixed rule scores alone.`
              : 'Sleep uses your last 14 nights. Dinner starts at your usual and steps earlier each week.'}
          </p>
        )}
      </section>

      <Card title="Sleep" pts={`up to ${sleep.max} pts`}>
        {sleep.mode === 'personal'
          ? <div className="flex items-center gap-2 text-xs text-text-muted"><Tag kind="yours" /><Tag kind="fixed" />Both count. The better one pays.</div>
          : <p className="text-xs text-text-muted">{sleep.mode === 'building' ? 'The fixed rule scores alone until your own times are ready.' : 'The fixed rule scores alone. Turn on your own rhythm above to add a second way to earn the same points.'}</p>}

        <div className="space-y-2">
          <RuleHead title="Bedtime" pts={`${sleep.bed.max} pts`} />
          <BedStrip bed={sleep.bed} />
          {sleep.bed.yours && <Line kind="yours">{sleep.bed.yours}</Line>}
          <Line kind="fixed">{sleep.bed.fixed}</Line>
          <Last last={sleep.bed.last} />
        </div>

        <div className="space-y-1.5 border-t border-surface-border pt-3">
          <RuleHead title="Wake-up" pts={`${sleep.wake.max} pts`} />
          {sleep.wake.yours && <Line kind="yours">{sleep.wake.yours}</Line>}
          <Line kind="fixed">{sleep.wake.fixed}</Line>
          <Last last={sleep.wake.last} />
        </div>

        <div className="space-y-1.5 border-t border-surface-border pt-3">
          <RuleHead title="Hours asleep" pts={`${sleep.hours.max} pts`} />
          <p className="text-sm text-text-secondary">{sleep.hours.text}</p>
          <Last last={sleep.hours.last} />
        </div>

        <div className="space-y-1.5 border-t border-surface-border pt-3">
          <RuleHead title="Very late night" pts={`−${sleep.late.cost} pts`} danger />
          {sleep.late.yours && <Line kind="yours">{sleep.late.yours}</Line>}
          <Line kind="fixed">{sleep.late.fixed}</Line>
          <Last last={sleep.late.last && { ...sleep.late.last, kind: sleep.late.last.applied ? 'part' : 'none' }} />
        </div>
      </Card>

      <Card title="Diet" pts={`up to ${weights.diet_max || 35} pts`}>
        <div className="space-y-1.5">
          <RuleHead title="Food" />
          <p className="text-sm text-text-secondary">Each food carries its own points, set under Custom foods. A portion over the ideal costs half.</p>
        </div>
        {showCalories && (
          <div className="space-y-1.5 border-t border-surface-border pt-3">
            <RuleHead title="Calories" pts={`up to ${calories.max} pts extra`} />
            <p className="text-sm text-text-secondary">{calories.text}</p>
          </div>
        )}
        <div className="space-y-2 border-t border-surface-border pt-3">
          <RuleHead title="Late dinner" pts={`−${dinner.cost} pts`} danger />
          <p className="text-sm text-text-primary">{dinner.summary}</p>
          {dinner.stepping && <Ladder steps={dinner.steps} />}
          <p className="text-sm text-text-secondary">{dinner.detail}</p>
          {dinner.last && <span className={`${dinner.last.late ? 'badge-warning' : 'badge-success'} inline-flex`}>{dinner.last.text}</span>}
        </div>
      </Card>

      {fastingCounts(plan) && (
        <Card title="Fasting" pts={`up to ${fasting.max} pts`}>
          <p className="text-sm text-text-secondary">{fasting.text}</p>
        </Card>
      )}

      <Card title="Workout" pts={`up to ${workout.max} pts`}>
        <p className="text-sm text-text-secondary">{workout.text}</p>
      </Card>

      <section className="card">
        <button onClick={() => setAdjustOpen(o => !o)} className="w-full flex items-center gap-3 text-left" aria-expanded={adjustOpen}>
          <span className="flex-1 min-w-0">
            <span className="block text-base font-semibold text-text-primary">Adjust points and targets</span>
            <span className="block text-sm text-text-secondary">Category maximums, step targets, penalty sizes</span>
          </span>
          <ChevronDown size={20} className={`text-text-muted transition-transform ${adjustOpen ? 'rotate-180' : ''}`} />
        </button>
        {adjustOpen && <div className="mt-4 space-y-5">{children}</div>}
      </section>

      <button onClick={onReset} className="btn-ghost w-full"><RotateCcw size={13} />Reset to defaults</button>
      <p className="text-xs text-text-muted px-1 pb-4">
        Changes save as you make them. They apply from today, and to any earlier day you edit afterwards.
      </p>
    </div>
  )
}
