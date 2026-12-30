import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { format, parseISO } from 'date-fns'
import toast from 'react-hot-toast'
import { Moon, Utensils, Scale, Bell, Droplets, Target, Sparkles, FlaskConical } from 'lucide-react'
import { saveConfig } from '../api/client'
import db from '../services/db'
import {
  applyRecalculation, undoRecalculation, confirmCompleteDay, enablePersonalTargets,
} from '../services/localStore'
import { resolveParkedSleep } from '../services/sleepTimer'
import { setNudgeOff, planNudges } from '../services/nudgePlanner'
import { snooze } from '../services/prompts'
import { fmtClock } from '../services/nudgeTime'
import { fmtHours } from '../services/fasting'
import { KINDS } from '../services/experiments'

const ICONS = {
  parked_sleep: Moon, partial_day: Utensils, experiment_result: FlaskConical, recalc: Scale, personal: Moon,
  correction: Scale, reminder: Bell, rest_offer: Sparkles, water: Droplets, drift: Target, experiment_offer: FlaskConical,
}

const hhmm = (min) => `${String(Math.floor(min / 60) % 24).padStart(2, '0')}:${String(Math.round(min) % 60).padStart(2, '0')}`

// What each question says and does. `done` reloads the screen; the card is gone once it answers.
function describe(prompt, { today, done, navigate }) {
  const answer = (fn, message) => async () => {
    try { await fn(); if (message) toast.success(message) } catch (e) { console.warn('[Prompt]', e); toast.error('Could not save that') }
    await done()
  }
  const later = (id) => () => { snooze(id, today); return done() }

  switch (prompt.id) {
    case 'parked_sleep': {
      const hours = Math.round(((prompt.endAt - prompt.startedAt) / 3600000) * 10) / 10
      return {
        title: `A sleep timer ran ${fmtHours(hours)}`,
        body: 'That is longer than a night. Save it as your sleep, or let it go?',
        yes: 'Save it', no: 'Let it go',
        onYes: answer(() => resolveParkedSleep(true)), onNo: answer(() => resolveParkedSleep(false)),
      }
    }
    case 'partial_day': {
      const when = format(parseISO(prompt.date), 'EEEE')
      return {
        title: `${when}: about ${Math.round(prompt.eaten / 10) * 10} kcal logged`,
        body: 'Is anything missing? A day that looks light is left out of your calorie checks until you say.',
        yes: 'That was everything', no: 'Not now',
        onYes: answer(() => confirmCompleteDay(prompt.date), 'Counted as a whole day'), onNo: later('partial_day'),
      }
    }
    case 'experiment_result':
      return {
        title: 'Your experiment has finished',
        body: `${KINDS[prompt.key]?.title || 'Your experiment'}: four weeks of coin-flip days. See what your own days said.`,
        yes: 'See the result', no: 'Later',
        onYes: async () => { snooze('experiment_result', today); navigate('/?experiment=1') },
        onNo: later('experiment_result'),
      }
    case 'experiment_offer':
      return {
        title: 'Want to test one habit against your own logs?',
        body: 'Four weeks of coin-flip days. You see what it could show you before you start, and "nothing clear" is a fine answer.',
        yes: 'See the suggestion', no: 'Not now',
        onYes: async () => { snooze('experiment_offer', today); navigate(`/?experiment=plan&key=${prompt.key || ''}`) },
        onNo: later('experiment_offer'),
      }
    case 'recalc': {
      const p = prompt.check.preview
      const formulaOffer = !prompt.check.formulaIsMifflin
      const activity = p.activityLabel ? `your steps and workouts look like “${p.activityLabel}”` : null
      return {
        title: formulaOffer ? 'Recalculate your calorie targets?' : 'Update your activity level?',
        body: formulaOffer
          ? `A better-tested formula (Mifflin–St Jeor) is available${activity ? `, and ${activity}` : ''}. Your target would go from about ${p.fromEnergy.toLocaleString()} to ${p.toEnergy.toLocaleString()} kcal. It starts today; earlier days stay as they were, and you can undo it.`
          : `${activity ? activity[0].toUpperCase() + activity.slice(1) : 'Your activity looks different'}, and the setting says otherwise. Your target would go from about ${p.fromEnergy.toLocaleString()} to ${p.toEnergy.toLocaleString()} kcal. Your calorie correction is measured again afterwards, because it was based on the old setting. It starts today and you can undo it.`,
        yes: formulaOffer ? 'Recalculate' : 'Update it', no: 'Not now',
        onYes: async () => {
          try {
            await applyRecalculation({ activity: p.activity })
            toast((t) => (
              <span className="flex items-center gap-3">
                <span>{formulaOffer ? 'Targets recalculated' : 'Activity level updated'}</span>
                <button className="font-semibold text-brand-light shrink-0" onClick={async () => { toast.dismiss(t.id); await undoRecalculation(); await done() }}>Undo</button>
              </span>
            ), { duration: 8000 })
          } catch { toast.error('Could not recalculate') }
          await done()
        },
        onNo: later('recalc'),
      }
    }
    case 'correction':
      return {
        title: 'Your logs and your weight still disagree',
        body: `Over the last six weeks your logs predict ${prompt.expected > 0 ? '+' : ''}${prompt.expected} kg a week, and your weight changed ${prompt.actual > 0 ? '+' : ''}${prompt.actual}. A correction would bring your target to about ${prompt.targetAfter.toLocaleString()} kcal${prompt.now ? ` (now ${prompt.now.toLocaleString()})` : ''}. It rests on what you log, so check it first in Progress → Month.`,
        yes: 'Review it', no: 'Not now',
        onYes: async () => { snooze('correction', today); navigate('/progress?tab=month') },
        onNo: later('correction'),
      }
    case 'personal':
      return {
        title: 'Score sleep and dinner against your own rhythm?',
        body: 'Each day keeps the better of the fixed rule and a rule built from your own usual times, so points can only go up. It starts today, and earlier days are unchanged.',
        yes: 'Turn it on', no: 'Not now',
        onYes: answer(() => enablePersonalTargets(), 'Scoring against your own rhythm'), onNo: later('personal'),
      }
    case 'reminder': {
      const away = prompt.suggestMin != null
      const key = prompt.trigger === 'bedtime' ? 'bed_time' : 'dinner_reminder_time'
      // Whatever the answer, the question waits, and only what is sent afterwards is judged
      const settle = () => async () => { snooze(`reminder:${prompt.trigger}`, today); await saveConfig({ key: `reminder_changed_${prompt.trigger}`, value: String(Date.now()) }) }
      return {
        title: `${prompt.name} reminder: ${prompt.ignored} of ${prompt.sent} went unanswered`,
        body: away
          ? `You usually ${prompt.trigger === 'bedtime' ? 'go to bed' : 'eat'} around ${fmtClock(prompt.suggestMin + 30)}. Let the reminder follow that, half an hour ahead, at ${fmtClock(prompt.suggestMin)}?`
          : 'It is already at your usual time. Keep it, or turn it off?',
        yes: away ? 'Follow my usual' : 'Keep it', no: 'Turn it off',
        // Following the usual means no saved time at all: the reminder moves with the person
        onYes: away
          ? answer(async () => { await db.tracker_config.delete(key); await settle()(); await planNudges({ skipAi: true }) }, 'The reminder follows your usual time')
          : answer(settle()),
        onNo: answer(async () => { await setNudgeOff(prompt.trigger, true); await settle()() }, 'Reminder turned off'),
      }
    }
    case 'rest_offer':
      return {
        title: 'Want a rest-day option?',
        body: 'Most of the days you set aside as sick were weekends. A planned rest day works the same way (no score, streak safe) without saying you were ill.',
        yes: 'Yes, add it', no: 'No thanks',
        onYes: answer(() => saveConfig({ key: 'rest_day_offer', value: 'yes' }), 'Rest days added. Find it under “Not feeling well?”'),
        onNo: answer(() => saveConfig({ key: 'rest_day_offer', value: 'no' })),
      }
    case 'water':
      return {
        title: 'Do you track water somewhere else?',
        body: 'You log little here, so the drinks goal is mostly unmet. If you use another app or a bottle, the goal can be turned off.',
        yes: 'Yes, turn the goal off', no: 'No, keep it',
        onYes: answer(async () => { await saveConfig({ key: 'water_goal_mode', value: 'off' }); await saveConfig({ key: 'water_asked', value: 'true' }) }, 'Drinks goal off. You can change it in Settings.'),
        onNo: answer(() => saveConfig({ key: 'water_asked', value: 'true' })),
      }
    case 'drift':
      return {
        title: 'Things have slowed a little',
        body: `${prompt.kind === 'gym' ? `Training has gone from ${prompt.from} to ${prompt.to} sessions a week` : prompt.kind === 'steps' ? `Your daily steps have fallen over three weeks` : `Logging has fallen over three weeks`}. This is only for you. ${prompt.goal}.`,
        yes: 'I’ll try that', no: 'Not now',
        onYes: later('drift'), onNo: later('drift'),
      }
    default:
      return null
  }
}

// One question in the Next card's place, with two answers
export default function TodayPrompt({ prompt, today, onDone }) {
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const d = describe(prompt, { today, done: onDone, navigate })
  if (!d) return null
  const Icon = ICONS[prompt.id] || Sparkles
  const run = (fn) => async () => { if (busy) return; setBusy(true); try { await fn() } finally { setBusy(false) } }
  return (
    <section className="card space-y-3">
      <div className="flex items-start gap-3">
        <span className="w-10 h-10 rounded-full bg-surface-elevated flex items-center justify-center shrink-0">
          <Icon size={19} className="text-text-secondary" />
        </span>
        <div className="min-w-0">
          <p className="text-base font-semibold text-text-primary leading-snug">{d.title}</p>
          <p className="text-sm text-text-secondary mt-1 leading-relaxed">{d.body}</p>
        </div>
      </div>
      <div className="flex gap-2">
        <button onClick={run(d.onYes)} disabled={busy} className="btn-primary flex-1">{d.yes}</button>
        <button onClick={run(d.onNo)} disabled={busy} className="btn-ghost flex-1">{d.no}</button>
      </div>
    </section>
  )
}
