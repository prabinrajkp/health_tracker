import { useEffect, useState } from 'react'
import { forecastWeight, scenarioTable, describeWeeks, MIN_WEIGH_INS } from '../services/weightForecast'
import { getMaintenanceCheck } from '../services/localStore'

const kcal = (n) => (Math.round(n / 10) * 10).toLocaleString()

// Where the weight is likely to be in a few weeks, as a level and a range. Never a line
// pointing down, and never the goal's pace passed off as a prediction: in the backtest
// the goal pace was the worst forecast by far. See docs/real_data_insights_plan.md, section 3.
export default function WeightForecast({ entries, targetWeight, plan, hideCalories, minor = false }) {
  const [working, setWorking] = useState(null)
  const forecast = forecastWeight(entries)

  useEffect(() => {
    let live = true
    // When the logs imply less than a body uses at rest, the logs are incomplete: no intake is shown, only the deficit
    getMaintenanceCheck().then(c => { if (live && c?.reality?.ready) setWorking({ kcal: c.reality.belowResting ? null : c.reality.workingMaintenance }) }).catch(() => {})
    return () => { live = false }
  }, [entries.length])

  if (!entries.length) return null
  if (!forecast.ready) {
    return (
      <section className="tile space-y-1">
        <p className="t-caption">Where you are likely to be</p>
        <p className="text-sm text-text-secondary">
          Needs {MIN_WEIGH_INS} weigh-ins in four weeks to say anything honest. You have {forecast.have}.
        </p>
      </section>
    )
  }

  // Calorie figures are not shown to someone under 18, or to anyone who has hidden calorie numbers
  const losing = plan?.goal === 'lose' && targetWeight && targetWeight < forecast.level && !hideCalories && !minor
  const rows = losing ? scenarioTable({ startKg: forecast.level, targetKg: targetWeight, working: working?.kcal ?? null }) : []

  return (
    <section className="card space-y-3">
      <div>
        <p className="text-xs font-semibold text-brand-light">Where you are likely to be</p>
        <p className="text-base text-text-primary mt-1 leading-relaxed">
          Around <b>{forecast.level} kg</b> over the next two to four weeks, give or take {forecast.halfWidth} kg.
        </p>
        <p className="text-sm text-text-secondary mt-1">
          Based on {forecast.levelWeighIns} weigh-in{forecast.levelWeighIns === 1 ? '' : 's'} from the last 10 days, and {forecast.weighIns} in the last four weeks to judge the range.
        </p>
        {forecast.moving && (
          <p className="text-sm text-text-secondary mt-1">
            Your weight has been {forecast.moving.perWeek < 0 ? 'falling' : 'rising'} about {Math.abs(forecast.moving.perWeek)} kg a week lately, so the range is wider. A level is a safer guess than a line.
          </p>
        )}
      </div>

      {rows.length > 0 && (
        <details>
          <summary className="text-sm font-semibold text-brand-light py-1 cursor-pointer">How long to {targetWeight} kg</summary>
          <div className="pt-2 space-y-2">
            {rows.map(r => (
              <p key={r.deficit} className="text-sm text-text-secondary">
                {!r.offered
                  ? <>A deficit of {r.deficit} kcal would mean eating under 1,500 kcal a day, so it is not offered.</>
                  : r.intake != null
                    ? <>If you eat about <b className="text-text-primary">{kcal(r.intake)}</b> kcal ({r.deficit} below what your logs suggest you need): {describeWeeks(r)}.</>
                    : <>A steady deficit of {r.deficit} kcal a day: {describeWeeks(r)}.</>}
              </p>
            ))}
            <p className="text-xs text-text-muted leading-relaxed">
              This is a simple model, not a date. Losing weight slows as the body adapts, which is why the longer figures are higher, and a small deficit may level off before the target.
              {rows.some(r => r.intake != null) ? ' The intake figures are in what you log: if some food is not written down, the real numbers are higher.' : ''}
            </p>
          </div>
        </details>
      )}
    </section>
  )
}
