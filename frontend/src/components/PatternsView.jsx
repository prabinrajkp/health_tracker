import { useEffect, useState } from 'react'
import { format, subDays } from 'date-fns'
import toast from 'react-hot-toast'
import db from '../services/db'
import { saveConfig } from '../api/client'
import { getMaintenanceCheck } from '../services/localStore'
import { weeklyRhythm, detectDrift, sleepPattern, dinnerPattern, successMeasures } from '../services/rhythms'
import { personalOn, fmtMin, toMin, asNight } from '../services/personalTargets'
import { fmtClock } from '../services/nudgeTime'
import { toSickSet } from '../services/sickDays'
import { believableHours } from '../services/sleepGuard'
import WeightForecast from './WeightForecast'
import ExperimentCard from './ExperimentCard'
import { FIXED } from '../services/scoringRules'
import { planOn } from '../services/bodyGoal'
import { isMinor } from '../services/dietetics'

const ymd = (d) => format(d, 'yyyy-MM-dd')
const clock12 = (hhmm) => fmtClock(toMin(hhmm))

function Block({ title, n, children }) {
  return (
    <section className="card space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="t-heading">{title}</h2>
        {n != null && <span className="text-xs text-text-muted shrink-0">{n} days</span>}
      </div>
      {children}
    </section>
  )
}

const Line = ({ children }) => <p className="text-sm text-text-secondary leading-relaxed">{children}</p>

// What the person's own logs say about their rhythm. Computed here from their own data:
// nothing is sent anywhere, and each block says how many days it rests on.
export default function PatternsView() {
  const [data, setData] = useState(null)
  const [stretch, setStretch] = useState(null)

  const load = async () => {
    const now = new Date()
    const today = ymd(now)
    const [rows, sleeps, diets, workouts, scores, sick, nudges, weights, check] = await Promise.all([
      db.tracker_config.toArray(),
      db.sleep_logs.where('date').between(ymd(subDays(now, 35)), today, true, false).toArray(),
      db.diet_logs.where('date').between(ymd(subDays(now, 42)), today, true, false).toArray(),
      db.workout_logs.where('date').between(ymd(subDays(now, 70)), today, true, false).toArray(),
      db.daily_scores.where('date').between(ymd(subDays(now, 70)), today, true, false).toArray(),
      db.sick_days.toArray(),
      db.nudge_log.where('status').equals('sent').toArray(),
      db.weight_logs.toArray(),
      getMaintenanceCheck().catch(() => null),
    ])
    const config = Object.fromEntries(rows.map(r => [r.key, r.value]))
    const aside = toSickSet(sick)
    const sleep = sleepPattern(sleeps, now)
    setData({
      now, config, plan: planOn(config, today), weights,
      sleep, dinner: dinnerPattern(diets, now), personal: personalOn(config, today, sleeps),
      rhythm: weeklyRhythm({ scores, workouts, aside, now }),
      drift: detectDrift({ workouts, diets, aside, now }),
      measures: successMeasures({ scores, aside, nudgeRows: nudges, reality: check?.reality, now }),
      stretchMet: stretchMet(sleeps, config, now),
    })
    setStretch(config.sleep_stretch_bed != null && config.sleep_stretch_bed !== '' ? Number(config.sleep_stretch_bed) : null)
  }
  useEffect(() => { load().catch(console.error) }, [])

  if (!data) return <p className="text-sm text-text-muted text-center py-10">Reading your logs…</p>
  const { sleep, dinner, rhythm, drift, measures, personal, config, plan } = data
  const nothing = !sleep && !dinner && !rhythm

  // The stretch goal: the old fixed bedtime idea, moved earlier 15 minutes at a time, never scored
  const stretchTarget = stretch ?? (sleep ? sleep.bedMin - 15 : null)
  const earlier = async () => {
    const next = (stretchTarget ?? sleep.bedMin) - 15
    await saveConfig({ key: 'sleep_stretch_bed', value: String(next) })
    toast.success(`Stretch goal: asleep by ${fmtClock(next)}`)
    load()
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-text-secondary leading-relaxed">
        Worked out on your phone from your own logs. Nothing is uploaded. Each block says how many days it rests on, and with a few weeks of data these are habits, not predictions.
      </p>
      {nothing && <Line>Log a few more weeks of sleep, dinner and activity and your patterns will appear here.</Line>}

      <ExperimentCard />

      {sleep && (
        <Block title="Your sleep" n={sleep.nights}>
          <Line>
            You usually go to bed around <b className="text-text-primary">{fmtClock(sleep.bedMin)}</b>
            {sleep.wake ? <> and wake around <b className="text-text-primary">{clock12(sleep.wake)}</b></> : null}
            {sleep.spreadMin != null ? `, give or take ${sleep.spreadMin} minutes` : ''}.
          </Line>
          {sleep.medianHours != null && <Line>A typical night is {sleep.medianHours} hours, and {sleep.sevenPlusShare}% of nights reach 7.</Line>}
          <Line>Being regular matters about as much as the hours. {personal?.window ? 'Points go to nights close to these times.' : 'Turn on “your own rhythm” in Settings → Scoring rules to score against them.'}</Line>
          {stretchTarget != null && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <p className="text-sm text-text-secondary">Stretch goal: asleep by <b className="text-text-primary">{fmtClock(stretchTarget)}</b>{data.stretchMet != null ? ` (met ${data.stretchMet} of the last 14 nights)` : ''}</p>
              <button onClick={earlier} className="btn-ghost shrink-0 px-3 text-sm">15 min earlier</button>
            </div>
          )}
        </Block>
      )}

      {dinner && (
        <Block title="Your dinner" n={dinner.days}>
          <Line>Dinner usually starts around <b className="text-text-primary">{fmtClock(dinner.usualMin)}</b>, and {dinner.lateShare}% of dinners start after {fmtClock(FIXED.DINNER_FROM)}.</Line>
          {personal?.dinnerTargetMin != null && (
            <Line>
              This week's dinner target is {fmtClock(personal.dinnerTargetMin)}, with a little grace. It steps 15 minutes earlier each week until it reaches {fmtClock(FIXED.DINNER_FROM)}.
              Observational research links eating earlier in the day with more weight loss (late lunch eaters lost less in one study of 420 people). It does not prove an earlier dinner works the same way.
            </Line>
          )}
        </Block>
      )}

      {rhythm && (
        <Block title="Your week" n={rhythm.days}>
          {rhythm.clear
            ? <Line>{rhythm.lowest.map(d => d.name).join(' and ')} are your lowest days{rhythm.lowest[0].avgScore != null ? ` (about ${Math.round(rhythm.lowest[0].avgScore)} points)` : ''}.</Line>
            : <Line>Your days look alike. No one day stands out.</Line>}
          {rhythm.topSteps && rhythm.weekend.steps != null && rhythm.weekday.steps != null && (
            <Line>You walk most on {rhythm.topSteps.name} (about {Math.round(rhythm.topSteps.avgSteps).toLocaleString()} steps). Weekends: about {Math.round(rhythm.weekend.steps).toLocaleString()} steps against {Math.round(rhythm.weekday.steps).toLocaleString()} on weekdays.</Line>
          )}
          {rhythm.plan && <Line>One plan for your weakest day: <i>{rhythm.plan}.</i></Line>}
        </Block>
      )}

      <WeightForecast entries={[...data.weights].sort((a, b) => a.date.localeCompare(b.date))}
        targetWeight={Number(config.target_weight) || null} plan={plan} hideCalories={config.hide_calories === 'true'} minor={isMinor(config)} />

      <Block title="How it is going">
        {measures.scaleGap != null && <Line>Gap between what your logs expect and what the scale did: {measures.scaleGap} kg a week.</Line>}
        {measures.poorDaysShare != null && (
          <Line>
            {measures.poorDaysShare}% of the last four weeks were D or F days
            {measures.poorDaysBefore != null ? `, against ${measures.poorDaysBefore}% in the four weeks before` : ''}.
          </Line>
        )}
        {measures.nudgeIgnoreShare != null && <Line>{measures.nudgeIgnoreShare}% of the last {measures.nudgesJudged} notifications that could be judged were not acted on.</Line>}
        {drift
          ? <Line>Over the last three weeks your {drift.kind === 'gym' ? 'training has' : drift.kind === 'steps' ? 'steps have' : 'logging has'} been falling. {drift.goal}.</Line>
          : <Line>No weekly drift in training, steps or logging.</Line>}
        {measures.scaleGap == null && measures.poorDaysShare == null && measures.nudgeIgnoreShare == null && !drift &&
          <Line>These appear once there are a few weeks of logs.</Line>}
      </Block>
    </div>
  )
}

// Nights, of the last 14, that met the stretch bedtime
function stretchMet(sleeps, config, now) {
  if (config.sleep_stretch_bed == null || config.sleep_stretch_bed === '') return null
  const target = Number(config.sleep_stretch_bed)
  const nights = sleeps.filter(s => s.date >= ymd(subDays(now, 14)) && s.sleep_time)
  if (nights.length < 5) return null
  return nights.filter(n => believableHours(n.sleep_hours) > 0 && asNight(toMin(n.sleep_time)) <= target).length
}
