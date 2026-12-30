import { useEffect, useRef, useState } from 'react'
import { format } from 'date-fns'
import { Play, Square, ChevronDown, Moon } from 'lucide-react'
import { getSleep, saveSleep, getConfig, getPersonal } from '../../api/client'
import { planNudges } from '../../services/nudgePlanner'
import { getSleepTimerStart, startSleepTimer, stopSleepTimer, hhmm, formatElapsed } from '../../services/sleepTimer'
import { calcSleepScore, sleepPenaltyFor } from '../../services/scoring'
import { isImplausibleNight } from '../../services/sleepGuard'
import { bedShare, wakeShare, isLateForPerson } from '../../services/personalTargets'
import { fixedBedTo } from '../../services/scoringRules'
import { weightsFromConfig, categoryMaxes, CATEGORY_COLORS } from '../../services/scoreMeta'
import { fmtHours } from '../../services/fasting'
import { useAutoSave, SectionScore, NoteField, todayStr, TEXT_SAVE_MS } from './shared'

const SLEEP_PRESETS = [
  { label: 'Perfect', sleep: '23:00', wake: '06:30' },
  { label: 'Target',  sleep: '23:30', wake: '07:00' },
  { label: 'Late',    sleep: '00:00', wake: '07:30' },
  { label: 'Weekend', sleep: '00:30', wake: '08:00' },
]
const QUALITY_LABELS = { 1: 'Terrible', 2: 'Poor', 3: 'Okay', 4: 'Good', 5: 'Excellent' }
const EMPTY_SLEEP = { sleep_time: '', wake_time: '', sleep_hours: 0, quality: 3, notes: '', screen_time_hours: 0 }

function calcHours(st, wt) {
  if (!st || !wt) return 0
  const [sh, sm] = st.split(':').map(Number), [wh, wm] = wt.split(':').map(Number)
  let s = sh * 60 + sm, w = wh * 60 + wm
  if (w <= s) w += 24 * 60
  return Math.round(((w - s) / 60) * 10) / 10
}
function TimeHint({ time, type, personal }) {
  if (!time) return null
  const [h, m] = time.split(':').map(Number)
  // Near the person's own usual time earns the points too, whatever the clock says
  const window = personal?.window
  if (type === 'sleep') {
    const share = bedShare(time, window, personal?.bedV2)
    if (window && share === 1 && !(h === 22 || (h === 23 && m <= 30))) return <p className="text-sm text-success mt-1.5">Near your usual time — full points</p>
    if (window && share === 0.5 && h !== 23) return <p className="text-sm text-warning mt-1.5">Near your usual time — half points</p>
    if (h <= 5) return window && !isLateForPerson(time, window)
      ? <p className="text-sm text-text-secondary mt-1.5">Close to your usual time — no late-night penalty</p>
      : <p className="text-sm text-danger mt-1.5">After midnight — penalty applies</p>
    if (h === 23 && m > 30) return <p className="text-sm text-warning mt-1.5">Just past {fixedBedTo()} — partial points</p>
    if (h >= 22)            return <p className="text-sm text-success mt-1.5">On time — full points</p>
    return null
  }
  if (window && wakeShare(time, window) === 1 && h >= 8 && !(h === 8 && m === 0)) return <p className="text-sm text-success mt-1.5">Near your usual time — full points</p>
  if (window && wakeShare(time, window) === 0.5 && h >= 8) return <p className="text-sm text-warning mt-1.5">Near your usual time — half points</p>
  if (h < 8 || (h === 8 && m === 0)) return <p className="text-sm text-success mt-1.5">Wake time on target</p>
  if (h === 8 || (h === 9 && m === 0)) return <p className="text-sm text-warning mt-1.5">A little late — partial points</p>
  return <p className="text-sm text-danger mt-1.5">Late wake-up — no points</p>
}

export default function SleepSection({ afterSave }) {
  const [personal, setPersonal] = useState(null)
  useEffect(() => { getPersonal().then(setPersonal).catch(() => {}) }, [])
  const today = todayStr()

  const [form, setForm]       = useState({ ...EMPTY_SLEEP, date: today })
  const [weights, setWeights] = useState(weightsFromConfig(null))
  const [timerStart, setTimerStart] = useState(getSleepTimerStart)
  const [elapsed, setElapsed]         = useState(0)
  const [detailsOpen, setDetailsOpen] = useState(false)
  const formRef = useRef(form)

  useEffect(() => {
    getConfig().then(rows => setWeights(weightsFromConfig(rows))).catch(() => {})
    getSleep(today).then(data => {
      if (!data) return
      const loaded = { ...EMPTY_SLEEP, ...data, date: today }
      formRef.current = loaded
      setForm(loaded)
    }).catch(console.error)
  }, [])

  useEffect(() => {
    if (!timerStart) { setElapsed(0); return }
    const tick = () => setElapsed(Math.floor((Date.now() - timerStart) / 1000))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [timerStart])

  const { save } = useAutoSave(async (next) => {
    await saveSleep({ ...next, date: today })
    await afterSave()
  })

  // Nothing is written until there is a real night to record — otherwise
  // touching the quality buttons alone would create an empty sleep log.
  const update = (patch, delay = 0) => {
    const next = { ...formRef.current, ...patch }
    if ('sleep_time' in patch || 'wake_time' in patch) next.sleep_hours = calcHours(next.sleep_time, next.wake_time)
    formRef.current = next
    setForm(next)
    if (next.sleep_time && next.wake_time) save(next, delay)
  }

  const startTimer = () => { setTimerStart(startSleepTimer()); planNudges().catch(() => {}) }

  const stopTimer = async () => {
    setTimerStart(null)
    const record = await stopSleepTimer()
    if (!record) return
    const next = { ...EMPTY_SLEEP, ...record, date: today }
    formRef.current = next
    setForm(next)
    await afterSave()
  }

  const max      = categoryMaxes(weights)
  const logged   = !timerStart && !!form.sleep_time && form.sleep_hours > 0
  const screenH  = form.screen_time_hours || 0
  const effHours = Math.max(0, (form.sleep_hours || 0) - screenH)
  const dispH    = effHours > 0 ? effHours : (form.sleep_hours || 0)
  const pts = Math.max(0, calcSleepScore(form, weights, personal) + sleepPenaltyFor(form, weights, personal))
  const implausible = isImplausibleNight(form)

  return (
    <div className="space-y-6">
      <SectionScore label="Sleep" pts={pts} max={max.sleep} color={CATEGORY_COLORS.sleep} />

      {/* ── Status ── */}
      {timerStart ? (
        <section className="text-center py-6">
          <p className="t-display">{formatElapsed(elapsed)}</p>
          <p className="text-sm text-text-secondary mt-3">Asleep since {hhmm(timerStart)} · {format(new Date(timerStart), 'MMM d')}</p>
          <p className="text-sm text-text-muted mt-1">Screen time is deducted automatically when you wake up</p>
        </section>
      ) : logged ? (
        <section className="card space-y-4">
          <div>
            <p className="t-display">{fmtHours(form.sleep_hours)}</p>
            <p className="text-sm text-text-secondary mt-1.5">
              last night ·{' '}
              <span className={dispH >= 7 ? 'text-success font-semibold' : 'text-warning font-semibold'}>
                {dispH >= 7 ? '7-hour target met' : `${fmtHours(Math.max(0, 7 - dispH))} short of 7 hours`}
              </span>
            </p>
          </div>
          {implausible && (
            <p className="text-sm text-warning">
              That is longer than a night, so it earns no sleep points and is left out of your averages. Check the times below.
            </p>
          )}
          <div className="grid grid-cols-2 gap-2">
            {[
              ['Fell asleep', form.sleep_time],
              ['Woke up', form.wake_time || '—'],
              ...(screenH > 0 ? [['Screen time', fmtHours(screenH)], ['Effective sleep', fmtHours(effHours)]] : []),
            ].map(([label, value]) => (
              <div key={label} className="tile">
                <p className="t-caption">{label}</p>
                <p className="text-base font-semibold text-text-primary tabular-nums">{value}</p>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <section className="text-center py-10">
          <span className="w-14 h-14 rounded-full bg-surface-elevated inline-flex items-center justify-center mb-4">
            <Moon size={24} className="text-text-secondary" />
          </span>
          <p className="t-heading">No sleep logged for today</p>
          <p className="text-sm text-text-secondary mt-1 max-w-[17rem] mx-auto">
            Start the timer when you go to bed and stop it when you wake. Or enter last night's times below.
          </p>
        </section>
      )}

      {/* ── One primary action ── */}
      {timerStart ? (
        <button onClick={stopTimer} className="btn-primary w-full py-4">
          <Square size={16} /> Wake up — stop timer
        </button>
      ) : (
        <button onClick={startTimer} className={`${logged ? 'btn-ghost' : 'btn-primary'} w-full py-4`}>
          <Play size={16} /> {logged ? 'Start a new sleep timer' : 'Going to sleep — start timer'}
        </button>
      )}

      {/* ── Everything else ── */}
      {!timerStart && (
        <section>
          <button onClick={() => setDetailsOpen(o => !o)} className="w-full flex items-center gap-2 text-left h-11">
            <span className="t-heading flex-1">{logged ? 'Edit details' : 'Enter times by hand'}</span>
            <ChevronDown size={18} className={`text-text-muted transition-transform ${detailsOpen ? 'rotate-180' : ''}`} />
          </button>

          {detailsOpen && (
            <div className="space-y-6 pt-2">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="section-label block mb-2">Fell asleep</label>
                  <input type="time" className="input" value={form.sleep_time || ''} onChange={e => update({ sleep_time: e.target.value })} />
                  <TimeHint time={form.sleep_time} type="sleep" personal={personal} />
                </div>
                <div>
                  <label className="section-label block mb-2">Woke up</label>
                  <input type="time" className="input" value={form.wake_time || ''} onChange={e => update({ wake_time: e.target.value })} />
                  <TimeHint time={form.wake_time} type="wake" personal={personal} />
                </div>
              </div>

              <div>
                <p className="section-label mb-2">Quick fill</p>
                <div className="flex gap-2">
                  {SLEEP_PRESETS.map(p => (
                    <button key={p.label} onClick={() => update({ sleep_time: p.sleep, wake_time: p.wake })}
                      className="pill-option">{p.label}</button>
                  ))}
                </div>
              </div>

              <div>
                <p className="section-label">Screen time during the night</p>
                <p className="text-sm text-text-secondary mb-3">Taken off your sleep to give effective hours</p>
                <div className="flex items-center gap-3">
                  <button onClick={() => update({ screen_time_hours: Math.max(0, screenH - 0.5) })} aria-label="Less screen time"
                    className="icon-btn text-xl">−</button>
                  <p className="flex-1 text-center text-xl font-semibold tabular-nums text-text-primary">{fmtHours(screenH)}</p>
                  <button onClick={() => update({ screen_time_hours: Math.min(12, screenH + 0.5) })} aria-label="More screen time"
                    className="icon-btn text-xl">+</button>
                </div>
              </div>

              <div>
                <p className="section-label mb-2">Sleep quality{QUALITY_LABELS[form.quality] ? ` · ${QUALITY_LABELS[form.quality]}` : ''}</p>
                <div className="flex gap-2">
                  {[1, 2, 3, 4, 5].map(q => (
                    <button key={q} onClick={() => update({ quality: q })}
                      className={form.quality === q ? 'pill-option-active' : 'pill-option'}>{q}</button>
                  ))}
                </div>
              </div>

              {!(form.sleep_time && form.wake_time) && (
                <p className="text-sm text-text-secondary">Enter both times to save this night.</p>
              )}
            </div>
          )}
        </section>
      )}

      {logged && (
        <NoteField value={form.notes} placeholder="How did you sleep?"
          onChange={notes => update({ notes }, TEXT_SAVE_MS)} />
      )}
    </div>
  )
}
