import { format, startOfWeek, endOfWeek, eachWeekOfInterval } from 'date-fns'
import { believableHours } from './sleepGuard'
import { gradeFor } from './scoreMeta'
import { FIXED } from './scoringRules'

function buildNarrative({ avgScore, trend, daysLogged, monthName, avgSleep, workoutSessions, junkFoodDays, lateDinnerDays, fastingOn }) {
  const parts = []
  if (trend !== null && trend > 5)
    parts.push(`Strong growth in ${monthName} — avg score up ${trend} pts vs last month.`)
  else if (trend !== null && trend < -5)
    parts.push(`${monthName} was challenging, with avg score down ${Math.abs(trend)} pts.`)
  else
    parts.push(`You stayed consistent in ${monthName} across ${daysLogged} logged days.`)

  if (avgSleep >= 7.2 && workoutSessions >= 4)
    parts.push('Sleep quality and workout consistency were your twin pillars.')
  else if (avgSleep >= 7.2)
    parts.push('Sleep quality was your biggest advantage this month.')
  else if (workoutSessions >= 4)
    parts.push(`${workoutSessions} workout sessions powered your activity score.`)
  else if (lateDinnerDays === 0 && daysLogged >= 10)
    parts.push(fastingOn ? 'Zero late dinners protected your fasting window all month.' : 'Zero late dinners all month.')

  if (junkFoodDays >= 8)
    parts.push(`Junk food on ${junkFoodDays} days was the main score drag.`)
  else if (lateDinnerDays >= 8)
    parts.push(`Late dinners on ${lateDinnerDays} days pulled diet score down.`)

  return parts.slice(0, 2).join(' ')
}

function buildStoryArc({ pastScores, workoutMap, sleepMap, year, month }) {
  const monthStart   = new Date(year, month - 1, 1)
  const monthEnd     = new Date(year, month, 0)
  const today        = new Date()
  const effectiveEnd = monthEnd < today ? monthEnd : today
  const weekStarts   = eachWeekOfInterval({ start: monthStart, end: effectiveEnd }, { weekStartsOn: 1 })

  return weekStarts.map((ws, i) => {
    const we     = endOfWeek(ws, { weekStartsOn: 1 })
    const wsStr  = format(ws < monthStart ? monthStart : ws, 'yyyy-MM-dd')
    const weStr  = format(we > effectiveEnd ? effectiveEnd : we, 'yyyy-MM-dd')
    const wScores = pastScores.filter(s => s.date >= wsStr && s.date <= weStr)
    if (wScores.length === 0) return null

    const avg = Math.round(wScores.reduce((a, s) => a + s.total_score, 0) / wScores.length)
    const wDates = wScores.map(s => s.date)
    const workouts = wDates.filter(d => workoutMap[d]?.exercise_done).length
    const shours   = wDates.map(d => believableHours(sleepMap[d]?.sleep_hours)).filter(h => h > 0)
    const avgSleepH = shours.length ? Math.round(shours.reduce((a, b) => a + b, 0) / shours.length * 10) / 10 : 0

    const [theme, emoji] =
      avg >= 80 ? ['Peak Performance', '🔥'] :
      avg >= 70 ? ['Strong Week', '💪'] :
      workouts >= 3 ? ['Active Week', '⚡'] :
      avgSleepH >= 7.5 ? ['Recovery Focus', '🌙'] :
      avg >= 55 ? ['Steady Progress', '📈'] :
      ['Building Phase', '🛠️']

    const note = workouts >= 3 ? `${workouts} workouts · ${wScores.length}d`
      : avgSleepH >= 7 ? `${avgSleepH}h avg sleep · ${wScores.length}d`
      : `${wScores.length} days logged`

    return { week: i + 1, wsStr, weStr, avg, theme, emoji, note, days: wScores.length }
  }).filter(Boolean)
}

function buildTrajectory({ pastScores, prevAvgScore }) {
  if (pastScores.length < 8) return null
  const sorted    = [...pastScores].sort((a, b) => a.date.localeCompare(b.date))
  const mid       = Math.floor(sorted.length / 2)
  const firstAvg  = Math.round(sorted.slice(0, mid).reduce((a, s) => a + s.total_score, 0) / mid)
  const secondAvg = Math.round(sorted.slice(mid).reduce((a, s) => a + s.total_score, 0) / (sorted.length - mid))
  const halfTrend = secondAvg - firstAvg
  const currentAvg = Math.round(sorted.reduce((a, s) => a + s.total_score, 0) / sorted.length)
  const projected  = Math.min(100, Math.max(0, Math.round(currentAvg + halfTrend * 0.65)))
  return { currentAvg, firstAvg, secondAvg, halfTrend, projected, prevAvgScore }
}

export function computeMonthlyInsights({ scores, prevScores, dietLogs, workoutLogs, sleepLogs, year, month, fastingOn = true, dinnerLimitOn = () => null }) {
  const today      = format(new Date(), 'yyyy-MM-dd')
  const pastScores = scores.filter(s => s.date <= today)
  if (pastScores.length === 0) return null

  const dietMap    = Object.fromEntries(dietLogs.map(d => [d.date, d]))
  const workoutMap = Object.fromEntries(workoutLogs.map(d => [d.date, d]))
  const sleepMap   = Object.fromEntries(sleepLogs.map(d => [d.date, d]))

  const dates      = pastScores.map(s => s.date)
  const daysLogged = dates.length
  const monthName  = format(new Date(year, month - 1, 1), 'MMMM')

  const avgScore     = Math.round(pastScores.reduce((a, s) => a + s.total_score, 0) / daysLogged)
  const prevAvgScore = prevScores?.length ? Math.round(prevScores.reduce((a, s) => a + s.total_score, 0) / prevScores.length) : null
  const trend        = prevAvgScore !== null ? avgScore - prevAvgScore : null

  const avgSteps    = Math.round(dates.reduce((a, d) => a + (workoutMap[d]?.steps || 0), 0) / daysLogged)
  const sleepHours  = dates.map(d => believableHours(sleepMap[d]?.sleep_hours)).filter(h => h > 0)
  const avgSleep    = sleepHours.length ? Math.round(sleepHours.reduce((a, b) => a + b, 0) / sleepHours.length * 10) / 10 : 0
  const workoutSessions = dates.filter(d => workoutMap[d]?.exercise_done).length
  const lateDinnerDays  = dates.filter(d => {
    const diet = dietMap[d]; if (!diet) return false
    // From 21:00 and also past that day's own limit (the stepping dinner target, when it is on)
    const limit = dinnerLimitOn(d)
    const late = (t) => { const [h, m] = String(t).split(':').map(Number); const min = h * 60 + (m || 0); return min >= FIXED.DINNER_FROM && (limit == null || min > limit) }
    const mt = diet.meal_times?.dinner || diet.dinner_time
    if (mt && late(mt)) return true
    return (diet.meal_items || []).filter(i => i.mealType === 'dinner' && i.time).some(i => late(i.time))
  }).length
  const junkFoodDays  = dates.filter(d => (dietMap[d]?.meal_items || []).some(i => i.category === 'bad')).length
  const breakfastDays = dates.filter(d => (dietMap[d]?.meal_items || []).some(i => i.mealType === 'breakfast')).length

  const grade    = gradeFor(avgScore)
  const narrative = buildNarrative({ avgScore, trend, daysLogged, monthName, avgSleep, workoutSessions, junkFoodDays, lateDinnerDays, fastingOn })
  const storyArc  = buildStoryArc({ pastScores, workoutMap, sleepMap, year, month })
  const trajectory = buildTrajectory({ pastScores, prevAvgScore })

  const positives = []
  if (workoutSessions >= 4) positives.push({ icon: '💪', text: `${workoutSessions} workout sessions`, sub: 'Exercise bonus stacked consistently' })
  if (avgSleep >= 7.2) positives.push({ icon: '🌙', text: `${avgSleep}h avg sleep`, sub: 'Recovery scores above baseline' })
  if (lateDinnerDays === 0 && daysLogged >= 10) positives.push({ icon: '🍽️', text: 'Zero late dinners', sub: fastingOn ? 'Full fasting window protected' : 'No late-dinner cost all month' })
  if (breakfastDays >= daysLogged * 0.8 && daysLogged >= 8) positives.push({ icon: '🌅', text: `Breakfast ${breakfastDays}/${daysLogged} days`, sub: 'Morning consistency is strong' })
  if (trend !== null && trend >= 5) positives.push({ icon: '📈', text: `+${trend} pts vs last month`, sub: 'Clear upward momentum' })

  const risks = []
  if (junkFoodDays >= 8) risks.push({ icon: '🚨', text: `Junk food ${junkFoodDays} days`, sub: 'The biggest cost to your diet score' })
  if (lateDinnerDays >= 6) risks.push({ icon: '⚠️', text: `${lateDinnerDays} late dinners`, sub: fastingOn ? 'Each one costs points and shortens the fasting window' : 'Each one costs points' })
  if (avgSleep < 6.5 && sleepHours.length >= 5) risks.push({ icon: '😴', text: `Avg sleep ${avgSleep}h`, sub: '7+ hours earns the full sleep-duration points' })
  if (workoutSessions === 0 && daysLogged >= 10) risks.push({ icon: '🏃', text: 'No workout sessions', sub: 'Exercise points left unclaimed' })

  const nearMiss = []
  if (grade.letter !== 'S' && grade.letter !== 'A') {
    const targets = { F: 40, D: 60, C: 70, B: 80 }
    const target = targets[grade.letter]
    const gap = target - avgScore
    if (gap > 0 && gap <= 10) nearMiss.push(`${gap} more avg pts → ${grade.letter === 'D' ? 'C' : grade.letter === 'C' ? 'B' : 'A'}-tier month`)
  }
  if (workoutSessions < 4 && workoutSessions > 0) nearMiss.push(`${4 - workoutSessions} more workout${4 - workoutSessions > 1 ? 's' : ''} → Cardio Ignition badge`)

  const bestDate = pastScores.reduce((best, s) => s.total_score > (best?.total_score || 0) ? s : best, null)?.date

  return {
    avgScore, grade, trend, prevAvgScore, daysLogged,
    narrative, storyArc, trajectory,
    positives: positives.slice(0, 3), risks: risks.slice(0, 3), nearMiss: nearMiss.slice(0, 2),
    stats: { avgSteps, avgSleep, workoutSessions, lateDinnerDays, junkFoodDays, breakfastDays },
    workoutMap, sleepMap, bestDate,
  }
}
