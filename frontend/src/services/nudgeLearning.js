// What became of each notification, and what the app does about it. There are too few
// notifications for anything clever, so these are simple rules. See docs/ai_nudges_plan.md §7.
import { parseISO, addDays, format } from 'date-fns'
import { mealTimeOf } from './fasting'
import { toMinutes } from './nudgeTime'

export const ACTED_WINDOW_MS = 2 * 60 * 60 * 1000
const DAY_MS = 86400000
const RATING_OFF_COUNT = 2
const IGNORED_IN_A_ROW = 3
const REST_DAYS = 7
const EVIDENCE_REST_DAYS = 14
const THROTTLE_WINDOW_DAYS = 14
const THROTTLE_MIN_ROWS = 10
const THROTTLE_SHARE = 0.8

// These ask nothing, so not tapping them is not ignoring them
export const INFORMATIONAL = new Set(['evidence', 'noticed_progress', 'fresh_start', 'wrap_week', 'wrap_month', 'morning_review', 'near_win', 'if_then', 'sick_note'])

const inWindow = (minutes, row) => {
  if (minutes == null) return false
  const at = new Date(row.at)
  const start = at.getHours() * 60 + at.getMinutes()
  return minutes >= start && minutes <= start + ACTED_WINDOW_MS / 60000
}

// Triggers whose outcome cannot be read from the logs. Counting them as "acted" made the
// figure meaningless (the drinks check was always acted), so they are "seen" instead.
export const UNVERIFIABLE = new Set(['drinks_check'])
// Rows classified under the old rules are reclassified once. See docs/real_data_insights_plan.md, Phase 0.
export const RULE_VERSION = 2

// A meal whose time falls in the two hours after the notification
const loggedInWindow = (diet, row) =>
  (diet?.meal_items || []).some(i => inWindow(toMinutes(i.time), row))

/**
 * tapped, acted, ignored, or seen (informational and not tapped). null until the
 * two-hour window has passed. Acted is inferred, so it can be a coincidence.
 */
export function responseOf(row, logs, now = new Date()) {
  if (row.tapped_at) return 'tapped'
  if (now.getTime() - row.at < ACTED_WINDOW_MS) return null
  if (INFORMATIONAL.has(row.trigger) || UNVERIFIABLE.has(row.trigger)) return 'seen'

  const diet = logs.diets?.[row.date], workout = logs.workouts?.[row.date]
  const meal = (type) => (diet?.meal_items || []).some(i => i.mealType === type)
  let acted = false
  switch (row.trigger) {
    case 'dinner':
    case 'dinner_window': acted = inWindow(toMinutes(mealTimeOf(diet, 'dinner')), row); break
    case 'breakfast':     acted = meal('breakfast'); break
    case 'lunch_checkin': acted = meal('lunch'); break
    case 'steps':
    case 'walk':          acted = !!(workout?.post_dinner_walk || workout?.exercise_done); break
    case 'bedtime': {
      // Sleep rows are dated by wake-up day. A reminder after midnight belongs to a night that
      // ends the same calendar day it fires, and an evening one to the night that ends the next.
      const at = new Date(row.at)
      const afterMidnight = at.getHours() < 12
      const night = logs.sleeps?.[afterMidnight ? row.date : format(addDays(parseISO(row.date), 1), 'yyyy-MM-dd')]
      acted = inWindow(toMinutes(night?.sleep_time), row)
        || inWindow((toMinutes(night?.sleep_time) ?? -1441) + 1440, row)
      break
    }
    case 'wake_timer': {
      // The timer was still running; acted means it was stopped and the night saved soon after
      const night = logs.sleeps?.[row.date]
      acted = (night?.sleep_hours || 0) > 0 && inWindow(toMinutes(night?.wake_time), row)
      break
    }
    case 'log_day':
    case 'comeback':
    case 'streak_guard':  acted = loggedInWindow(diet, row); break   // a meal written down after it, not any meal that day
    default:              return 'seen'                              // nothing reliable to check
  }
  return acted ? 'acted' : 'ignored'
}

// Rows classified before the rules were fixed: put them right once. A row too old for the
// logs we hold cannot be checked, so it becomes "seen" rather than guessed.
export const TO_RECLASSIFY = new Set(['drinks_check', 'log_day', 'comeback', 'streak_guard', 'wake_timer'])
export const needsReclassify = (row) => row.status === 'sent' && row.rule_v !== RULE_VERSION && TO_RECLASSIFY.has(row.trigger)

// Ignored share of the reminders a person was sent over the last `days` days
// `changedAt` ({ trigger: ms }) holds when a reminder was last moved or answered: only what was sent after
// that counts, so a question is not asked again on the strength of the time it just replaced.
export function ignoreRates(rows, now = new Date(), days = 14, triggers = ['bedtime', 'dinner'], changedAt = {}) {
  const out = {}
  for (const t of triggers) {
    const since = Math.max(now.getTime() - days * DAY_MS, changedAt[t] || 0)
    const answered = rows.filter(r => r.trigger === t && r.status === 'sent' && r.at >= since && ['tapped', 'acted', 'ignored'].includes(r.response))
    const ignored = answered.filter(r => r.response === 'ignored').length
    out[t] = { sent: answered.length, ignored, share: answered.length ? ignored / answered.length : 0 }
  }
  return out
}

const sent = (rows) => rows.filter(r => r.status === 'sent').sort((a, b) => a.at - b.at)

export function computeRest(rows, now = new Date(), off = []) {
  const nowMs = now.getTime()
  const list = sent(rows)
  const rested = new Set()
  const byTrigger = {}
  list.filter(r => r.response && r.response !== 'seen').forEach(r => { (byTrigger[r.trigger] ||= []).push(r) })
  for (const [trigger, items] of Object.entries(byTrigger)) {
    const last = items.slice(-IGNORED_IN_A_ROW)
    if (last.length === IGNORED_IN_A_ROW && last.every(r => r.response === 'ignored')
      && nowMs - last[last.length - 1].at < REST_DAYS * DAY_MS) rested.add(trigger)
  }
  // Bedtime and dinner are what the mode promises, so they are not rested for being ignored
  rested.delete('bedtime'); rested.delete('dinner')

  const restedEvidence = new Set(list
    .filter(r => r.trigger === 'evidence' && r.detail && nowMs - r.at < EVIDENCE_REST_DAYS * DAY_MS)
    .map(r => r.detail))

  // The throttle slows the nudges, so it is judged on nudges: bedtime and dinner are promises the mode makes
  // and are not slowed, so an ignored reminder says nothing about whether the nudges are wanted
  const recent = list.filter(r => !['bedtime', 'dinner'].includes(r.trigger) && nowMs - r.at < THROTTLE_WINDOW_DAYS * DAY_MS && ['tapped', 'acted', 'ignored'].includes(r.response))
  const ignored = recent.filter(r => r.response === 'ignored').length
  const throttled = recent.length >= THROTTLE_MIN_ROWS && ignored / recent.length > THROTTLE_SHARE

  return { off: new Set(off), rested, restedEvidence, throttled }
}

export function shouldTurnOff(rows, trigger) {
  return rows.filter(r => r.trigger === trigger && r.rating === 'not_helpful').length >= RATING_OFF_COUNT
}

// About one day in four keeps the rule-written text, so the two can be compared. One in
// five left too few comparison days to say anything.
export function isHoldoutDay(date) {
  let h = 0
  for (const ch of date) h = (h * 31 + ch.charCodeAt(0)) % 9973
  return h % 4 === 0
}

// Rule-written here means the comparison days only: slots the AI could have written
// and deliberately did not. Reminders it never rewords would skew the result.
export function compareSources(rows) {
  const out = {}
  for (const source of ['ai', 'rule']) {
    const items = sent(rows).filter(r => (source === 'ai' ? r.source === 'ai' : r.holdout))
    const answered = items.filter(r => ['tapped', 'acted', 'ignored'].includes(r.response))
    out[source] = {
      sent: items.length,
      tapped: items.filter(r => r.tapped_at).length,
      acted: answered.filter(r => r.response === 'acted').length,
      ignored: answered.filter(r => r.response === 'ignored').length,
    }
  }
  return out
}
