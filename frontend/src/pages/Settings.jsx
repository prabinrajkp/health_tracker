import { useEffect, useRef, useState } from 'react'
import { useSearchParams, useNavigate } from 'react-router-dom'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import {
  Save, RotateCcw, Minus, Plus, Trash2, Sparkles, Sun, Moon, Download, Upload, Bell,
  ChevronRight, User, Scale, Sliders, Utensils, Dumbbell, Clock, Timer,
  AlertTriangle, ArrowLeft, Smartphone, GlassWater, Archive, ArchiveRestore, BarChart2, Footprints, BookOpen, RefreshCw, Pencil, Check, X,
  Copy, ChevronDown, Lock, HeartPulse, Flame, KeyRound, Eye, EyeOff, LayoutGrid,
} from 'lucide-react'
import { TutorialSlides } from './Onboarding'
import * as XLSX from 'xlsx'
import { Capacitor } from '@capacitor/core'
import { Filesystem, Directory } from '@capacitor/filesystem'
import { getConfig, saveConfig, getScoreForDate, getLatestWeight, saveGoalEntry } from '../api/client'
import { estimateWaterGoal, resolveWaterGoal, formatLitres, waterTotals, goalMet, mealDrinks, GLASS_SIZES, GOAL_LIMITS, DEFAULT_GLASS_ML, DEFAULT_GOAL_ML } from '../services/hydration'
import { splitFoods, ARCHIVE_AFTER_DAYS } from '../services/foodArchive'
import { ruleTag, applyDrinkTag, isDrinkFood, clampMl, ML_LIMITS } from '../services/drinkTagging'
import { stampTodayDrinkItems } from '../api/client'
import { getFoodUsage, reviveFood, getEnergyDays, syncEnergyBasis, applyRecalculation, undoRecalculation, revertToOriginalFormula, enablePersonalTargets, disablePersonalTargets, runLaunchRules } from '../services/localStore'
import { basisOn } from '../services/energyBasis'
import { NOTIFICATION_MODES, DEFAULT_NOTIFICATION_MODE } from '../services/reminders'
import { planNudges } from '../services/nudgePlanner'
import NudgeSettings, { NudgeDeveloperStats } from '../components/NudgeSettings'
import WidgetSettings from '../components/WidgetSettings'
import ExerciseSettings from '../components/ExerciseSettings'
import AiUsage from '../components/AiUsage'
import { describeItem } from '../services/workoutItems'
import { useGoBack, useBackClose } from '../hooks/useNavigation'
import { version as APP_VERSION } from '../../package.json'
import useStore from '../store/useStore'
import db, { DEFAULT_WEIGHTS } from '../services/db'
import { ACTIVITY_PAC, LOSS_RATES, computeDietetics, computeBmi, ageFromBirthYear } from '../services/dietetics'
import { BODY_GOALS, GAIN_PACES, UNDERWEIGHT_BMI, ADULT_AGE, planOn, checkGoal, defaultPace, defaultFasting } from '../services/bodyGoal'
import { round10 } from '../services/energy'
import { backupConfigRows, planRestore, DATE_TABLES } from '../services/backupSafety'
import { isActive } from '../services/personalTargets'
import { Toggle } from './log/shared'
import ScoringRules from '../components/ScoringRules'
import { DEFAULT_TIMES } from '../services/reminderDefaults'
import { weightsFromConfig } from '../services/scoreMeta'
import { fixedBedFullText, fixedBedTo, fixedWakeBy, fixedDinnerFrom } from '../services/scoringRules'
import { sleepWindowBefore, usualDinner } from '../services/personalTargets'
import { HealthConnect } from 'capacitor-health-connect'
import { hasLlmKey, analyzeFoodWithAI, bulkAnalyzeFoodsWithAI, bulkTagDrinksWithAI } from '../services/llmApi'

// ids match Onboarding's ACTIVITY_LEVELS so onboarding_activity can prefill this
const ACTIVITY_OPTIONS = [
  { id: 'sedentary',         label: 'Sedentary',         desc: 'Mostly sitting / desk job' },
  { id: 'lightly_active',    label: 'Lightly active',    desc: 'Light walks, not structured' },
  { id: 'moderately_active', label: 'Moderately active', desc: 'Exercise 3–4× per week' },
  { id: 'very_active',       label: 'Very active',       desc: 'Daily training or physical work' },
  { id: 'athlete',           label: 'Athlete',           desc: 'Twice-daily training or physical job' },
]

// Old per-topic scoring screens now live on one Scoring screen; links that
// still name them open it.
const SCORING_ALIASES = ['weights', 'diet', 'workout', 'sleep', 'fasting', 'penalties']
const resolveSection = (key) => (SCORING_ALIASES.includes(key) ? 'scoring' : key)
const DEV_TAPS = 7   // taps on the version number that reveal Developer Tools

// ── Small reusable pieces ─────────────────────────────────────────────────────
function Stepper({ label, sublabel, value, onChange, min = 0, max = 20 }) {
  return (
    <div className="list-row">
      <div className="flex-1 min-w-0">
        <p className="text-base text-text-primary">{label}</p>
        {sublabel && <p className="text-sm text-text-secondary">{sublabel}</p>}
      </div>
      <div className="flex items-center shrink-0 bg-surface-elevated rounded-full">
        <button onClick={() => onChange(Math.max(min, value - 1))} aria-label={`Less: ${label}`}
          className="w-9 h-9 flex items-center justify-center text-text-secondary"><Minus size={14} /></button>
        <span className="w-8 text-center text-base font-semibold text-text-primary tabular-nums">{value}</span>
        <button onClick={() => onChange(Math.min(max, value + 1))} aria-label={`More: ${label}`}
          className="w-9 h-9 flex items-center justify-center text-text-secondary"><Plus size={14} /></button>
      </div>
    </div>
  )
}

// A reminder time that follows the person's usual unless they set one
function UsualTime({ label, value, onChange, usual, fallback, note }) {
  return (
    <div>
      <label className="text-xs font-semibold text-text-secondary block mb-1.5">{label}</label>
      {value ? (
        <>
          <input type="time" className="input" value={value} onChange={e => onChange(e.target.value)} />
          <button type="button" onClick={() => onChange('')} className="text-xs text-brand-light mt-1.5 underline">Follow my usual</button>
        </>
      ) : (
        <button type="button" onClick={() => onChange(usual || fallback)} className="input w-full text-left text-text-secondary leading-tight">
          <span className="block text-sm">Follows your usual</span>
          <span className="block text-xs text-text-muted">{usual ? `${usual}${note ? `, ${note}` : ''}` : `${fallback} until your logs show it`}</span>
        </button>
      )}
    </div>
  )
}

// "This is a drink" switch with its mL per portion, used when adding and editing a food.
function DrinkFields({ isDrink, ml, onToggle, onMl }) {
  return (
    <div className="space-y-2">
      <button type="button" role="switch" aria-checked={isDrink} onClick={() => onToggle(!isDrink)}
        className="w-full flex items-center gap-3 text-left">
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold text-text-primary">This is a drink</span>
          <span className="block text-xs text-text-muted">Logging it also counts toward your daily drinks</span>
        </span>
        <span className={`relative w-11 h-6 rounded-full shrink-0 transition-colors ${isDrink ? 'bg-brand' : 'bg-surface-border'}`}>
          <span className="absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all" style={{ left: isDrink ? 22 : 2 }} />
        </span>
      </button>
      {isDrink && (
        <div className="flex items-center gap-3">
          <label className="text-xs text-text-muted flex-1">mL in one portion</label>
          <input type="number" inputMode="numeric" min={ML_LIMITS.min} max={ML_LIMITS.max} step="10" aria-label="mL in one portion"
            className="input text-center tabular-nums w-28 py-2" placeholder="200"
            value={ml ?? ''} onChange={e => onMl(e.target.value === '' ? null : Number(e.target.value))} />
        </div>
      )}
    </div>
  )
}

function DetailHeader({ title, onBack }) {
  return (
    <div className="flex items-center gap-3 px-4 pt-5 pb-3 shrink-0">
      <button onClick={onBack} aria-label="Back" className="icon-btn"><ArrowLeft size={18} /></button>
      <h2 className="t-title flex-1">{title}</h2>
    </div>
  )
}

const EMPTY_OPTION = {
  label: '', category: 'good', points: 3, idealPortions: 1,
  kcal: null, protein: null, carbs: null, fat: null,   // per portion; null = unknown
}

const hasNutrition = (o) => o?.kcal != null

const NUTRITION_FIELDS = [
  { key: 'kcal',    label: 'kcal' },
  { key: 'protein', label: 'P (g)' },
  { key: 'carbs',   label: 'C (g)' },
  { key: 'fat',     label: 'F (g)' },
]

export default function Settings() {
  const { fetchConfig, fetchTodayScore, theme, setTheme } = useStore()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const goBack = useGoBack()
  const [weights, setWeights]         = useState(DEFAULT_WEIGHTS)
  const [playerName, setPlayerName]   = useState('')
  const [targetWeight, setTargetWeight] = useState('')
  const [currentWeight, setCurrentWeight] = useState('')
  const [heightCm, setHeightCm]       = useState('')
  const [birthYear, setBirthYear]     = useState('')
  const [gender, setGender]           = useState('')
  const [activityLevel, setActivityLevel] = useState('lightly_active')
  const [formula, setFormula] = useState('harris')
  const [personalOn, setPersonalOn] = useState(false)
  const [restOn, setRestOn] = useState(false)
  const [lossRate, setLossRate]       = useState('standard')
  const [bodyGoal, setBodyGoal]       = useState('auto')   // 'auto' until the user chooses
  const [gainPace, setGainPace]       = useState('slow')
  const [buildMuscle, setBuildMuscle] = useState(false)
  const [gainFasting, setGainFasting] = useState(false)
  const [savedPlan, setSavedPlan]     = useState(null)
  const [hideCalories, setHideCalories] = useState(false)
  const [useDeviceCalories, setUseDeviceCalories] = useState(false)
  const [bulkMode, setBulkMode]       = useState(null)   // null | 'prompt' | 'paste'
  const [bulkText, setBulkText]       = useState('')
  const [saving, setSaving]           = useState(false)
  const [exporting, setExporting]     = useState(false)
  const [importing, setImporting]     = useState(false)
  const importFileRef                 = useRef(null)
  const [editingId, setEditingId]     = useState(null)
  const [editDraft, setEditDraft]     = useState(null)
  const [aiMode, setAiMode]           = useState(null)   // null | 'prompt' | 'paste' | 'loading' | 'result'
  const [aiResult, setAiResult]       = useState(null)
  const [aiPasteText, setAiPasteText] = useState('')
  const [aiShowHowTo, setAiShowHowTo] = useState(false)
  const [aiCopied, setAiCopied]       = useState(false)
  const [openrouterKey, setOpenrouterKey] = useState('')
  const [groqKey, setGroqKey]             = useState('')
  const [showKeys, setShowKeys]           = useState(false)
  const [savingKeys, setSavingKeys]       = useState(false)
  const [bulkAiLoading, setBulkAiLoading] = useState(false)
  const [bulkAiProgress, setBulkAiProgress] = useState(null)
  const [drinkTagging, setDrinkTagging]     = useState(null)   // null | { done, total } while the AI checks foods
  const [customOptions, setCustomOptions] = useState([])
  const [foodUsage, setFoodUsage]         = useState(null)   // last-logged dates; null while loading
  const [archiveOpen, setArchiveOpen]     = useState(false)
  const [newOption, setNewOption]     = useState({ ...EMPTY_OPTION })
  // An empty time follows the person's usual. Only a time they chose is ever saved.
  const [bedTime, setBedTime]         = useState('')
  const [wakeTime, setWakeTime]       = useState('')
  const [stepTimes, setStepTimes]     = useState(['10:00', '14:00', '18:00'])
  const [lunchReminderTime, setLunchReminderTime] = useState('12:30')
  const [dinnerReminderTime, setDinnerReminderTime] = useState('')
  const [eveningLogTime, setEveningLogTime] = useState('22:00')
  const [notificationMode, setNotificationMode] = useState(DEFAULT_NOTIFICATION_MODE)
  const [waterGoalMode, setWaterGoalMode]     = useState('auto')   // 'auto' | 'custom' | 'off'
  const [waterGoalCustom, setWaterGoalCustom] = useState('')
  const [waterGlassMl, setWaterGlassMl]       = useState(String(DEFAULT_GLASS_ML))
  // The open section lives in the address, so back returns to the Settings menu and a
  // link to a section works even when Settings is already open
  const activeSection = resolveSection(searchParams.get('section')) || null
  const setActiveSection = (key) => navigate(`/settings?section=${key}`)
  const versionTaps = useRef(0)
  const loadedRef = useRef({})            // the saved settings as last read, to save only what changed
  const savedWeightsRef = useRef(null)    // the saved points as JSON, to auto-save only real changes
  const [usualTimes, setUsualTimes] = useState({ bed: null, wake: null, dinner: null })

  // Developer tools
  const [devUnlocked, setDevUnlocked] = useState(false)
  const [devPin, setDevPin]           = useState('')
  const [devPinErr, setDevPinErr]     = useState(false)
  const [devDate, setDevDate]         = useState(format(new Date(), 'yyyy-MM-dd'))
  const [devLoaded, setDevLoaded]     = useState(false)
  const [devSleep, setDevSleep]       = useState(null)
  const [devWorkout, setDevWorkout]   = useState(null)
  const [devScore, setDevScore]       = useState(null)
  const [devSaving, setDevSaving]     = useState(false)

  useEffect(() => {
    getConfig().then(items => {
      const map = {}
      items.forEach(i => { map[i.key] = i.value })
      loadedRef.current = map
      // Read the way the score engine and every other screen read them: merged with the defaults
      { const w = weightsFromConfig(map); setWeights(w); savedWeightsRef.current = JSON.stringify(w); latestWeightsRef.current = savedWeightsRef.current }
      if (map.player_name)         setPlayerName(map.player_name)
      if (map.target_weight)       setTargetWeight(map.target_weight)
      if (map.height_cm)           setHeightCm(map.height_cm)
      if (map.birth_year)          setBirthYear(map.birth_year)
      if (map.gender)              setGender(map.gender)
      // Fall back to the activity level onboarding already captured
      if (map.activity_level)      setActivityLevel(map.activity_level)
      else if (map.onboarding_activity) setActivityLevel(map.onboarding_activity)
      if (map.loss_rate)           setLossRate(map.loss_rate)
      setFormula(basisOn(map)?.formula || 'harris')
      setPersonalOn(isActive(map, format(new Date(), 'yyyy-MM-dd')))
      setRestOn(map.rest_day_offer === 'yes')
      const plan = planOn(map)
      if (plan) {
        setBodyGoal(plan.goal)
        if (plan.goal === 'lose' && plan.pace) setLossRate(plan.pace)
        if (plan.goal === 'gain' && plan.pace) setGainPace(plan.pace)
        if (plan.goal === 'gain') setGainFasting(plan.fasting)
        setBuildMuscle(plan.muscle)
        setSavedPlan(plan)
      }
      setHideCalories(map.hide_calories === 'true')
      setUseDeviceCalories(map.use_device_calories === 'true')
      if (map.custom_meal_options) { try { setCustomOptions(JSON.parse(map.custom_meal_options)) } catch {} }
      if (map.openrouter_api_key)  setOpenrouterKey(map.openrouter_api_key)
      if (map.groq_api_key)        setGroqKey(map.groq_api_key)
      if (map.bed_time)              setBedTime(map.bed_time)
      if (map.wake_time)             setWakeTime(map.wake_time)
      if (map.step_reminder_times)   { try { setStepTimes(JSON.parse(map.step_reminder_times)) } catch {} }
      if (map.lunch_reminder_time)   setLunchReminderTime(map.lunch_reminder_time)
      if (map.dinner_reminder_time)  setDinnerReminderTime(map.dinner_reminder_time)
      if (map.evening_log_time)      setEveningLogTime(map.evening_log_time)
      if (map.notification_mode)     setNotificationMode(map.notification_mode)
      if (map.water_goal_mode)       setWaterGoalMode(map.water_goal_mode)
      if (map.water_goal_custom_ml)  setWaterGoalCustom(map.water_goal_custom_ml)
      if (map.water_glass_ml)        setWaterGlassMl(map.water_glass_ml)
    })
    getFoodUsage().then(setFoodUsage).catch(() => setFoodUsage({ byId: {}, byLabel: {} }))
    // Weight has one source: the weight log
    getLatestWeight().then(w => { if (w) setCurrentWeight(String(w.weight_kg)) }).catch(() => {})
  }, [])

  const setW = (cat, key, val) => setWeights(w => ({ ...w, [cat]: { ...w[cat], [key]: Number(val) } }))
  const addCustomOption = () => {
    if (!newOption.label.trim()) return toast.error('Enter a meal name')
    const base = { ...newOption, label: newOption.label.trim(), id: Math.random().toString(36).slice(2, 10), createdAt: new Date().toISOString() }
    // Keep a drink tag set here by hand or by the AI; otherwise let the built-in rules decide
    const food = base.drinkTagBy
      ? applyDrinkTag({ ...base, drinkTagBy: undefined }, base, base.drinkTagBy)
      : applyDrinkTag(base, ruleTag(base.label), 'rule')
    setCustomOptions(prev => [...prev, food])
    setNewOption({ ...EMPTY_OPTION })
  }
  const removeCustomOption = (id) => setCustomOptions(prev => prev.filter(o => o.id !== id))

  // ── AI provider keys ──────────────────────────────────────────────────────
  const aiConfig = { openrouter_api_key: openrouterKey.trim(), groq_api_key: groqKey.trim() }

  const saveApiKeys = async () => {
    setSavingKeys(true)
    try {
      await Promise.all([
        saveConfig({ key: 'openrouter_api_key', value: openrouterKey.trim() }),
        saveConfig({ key: 'groq_api_key',       value: groqKey.trim() }),
      ])
      toast.success('AI keys saved')
    } catch {
      toast.error('Failed to save keys')
    } finally {
      setSavingKeys(false)
    }
  }

  // Auto-analyzes with the saved API key; falls back to the manual copy/paste
  // flow when no key is configured yet or the call fails.
  const startAskAI = async () => {
    if (!hasLlmKey(aiConfig)) { setAiMode('prompt'); return }
    setAiMode('loading')
    try {
      const result = await analyzeFoodWithAI(newOption.label, aiConfig)
      setAiResult(result)
      setAiMode('result')
    } catch (e) {
      toast.error(e.message || 'AI analysis failed')
      setAiMode('prompt')
    }
  }

  const startBulkAI = async () => {
    if (!hasLlmKey(aiConfig)) { setBulkMode('prompt'); return }
    setBulkAiLoading(true)
    setBulkAiProgress({ done: 0, total: missingNutrition.length })
    try {
      const results = await bulkAnalyzeFoodsWithAI(
        missingNutrition.map(o => o.label),
        aiConfig,
        (done, total) => setBulkAiProgress({ done, total }),
      )
      let count = 0
      const updated = customOptions.map(o => {
        const hit = results.get(o.label.toLowerCase().trim())
        if (!hit) return o
        count++
        return { ...o, ...hit }
      })
      setCustomOptions(updated)
      toast.success(`Nutrition added to ${count} food${count !== 1 ? 's' : ''} — remember to save`)
    } catch (e) {
      toast.error(e.message || 'AI bulk fill failed')
    } finally {
      setBulkAiLoading(false)
      setBulkAiProgress(null)
    }
  }

  // ── Ask AI helpers ────────────────────────────────────────────────────────
  const generatePrompt = (foodName) =>
    `You are helping a health tracking app analyse food for scoring.\n\nReply ONLY in this exact format, no other text:\n\nFood: ${foodName}\nPoints: [1, 2, or 3]\nIdeal: [number]\nCategory: [good or bad]\nCalories: [kcal in ONE typical Indian household portion]\nProtein: [grams]\nCarbs: [grams]\nFat: [grams]\nReason: [10 words max]\n\nScoring guide:\nPoints 3 = Protein-rich, very healthy (chicken, fish, eggs, dal, lentils, salad)\nPoints 2 = Moderately healthy (rice, chapati, milk, yogurt, fruits, paneer)\nPoints 1 = Low-nutrition (light fried items, white bread, packaged snacks)\nCategory bad = Junk food (deep fried, fast food, sugary drinks, sweets, chips)\nCategory good = Everything else\n\nNutrition must be for ONE portion as normally served in an Indian home\n(1 chapati, 1 katori dal, 1 cup rice, 1 egg). Numbers only, no units.\n\nAnalyze: ${foodName}`

  const num = (raw) => {
    if (raw == null) return null
    const v = parseFloat(String(raw).replace(/[^0-9.\-]/g, ''))
    return isNaN(v) || v < 0 ? null : v
  }

  const parseAIResponse = (text) => {
    const lines = text.split('\n').map(l => l.trim()).filter(Boolean)
    const get = (prefix) => {
      const line = lines.find(l => l.toLowerCase().startsWith(prefix.toLowerCase()))
      return line ? line.slice(prefix.length).trim() : null
    }
    const name = get('Food:')
    const points = parseFloat(get('Points:') || '')
    const idealPortions = parseFloat(get('Ideal:') || '') || 1
    const categoryRaw = (get('Category:') || '').toLowerCase()
    const reason = get('Reason:') || ''
    const category = categoryRaw === 'bad' ? 'bad' : 'good'
    if (isNaN(points) || points < 0.5 || points > 10) return null
    return {
      name: name || null, points, idealPortions, category, reason,
      kcal:    num(get('Calories:')),
      protein: num(get('Protein:')),
      carbs:   num(get('Carbs:')),
      fat:     num(get('Fat:')),
    }
  }

  // ── Bulk nutrition fill ───────────────────────────────────────────────────
  // Nothing ships with nutrition data, so filling ~50 foods one at a time is
  // unworkable — this does the whole backlog in a single prompt/paste round trip.
  // Foods not logged, added or restored for more than a week are archived: out
  // of this list and out of the nutrition count, but never deleted. Until the
  // usage dates have loaded, everything is shown as active.
  const foodSplit = foodUsage
    ? splitFoods(customOptions, foodUsage, format(new Date(), 'yyyy-MM-dd'))
    : { active: customOptions.map(food => ({ food, status: {} })), archived: [] }
  const activeFoods   = foodSplit.active.map(a => a.food)
  const archivedFoods = foodSplit.archived

  // Restoring is saved straight away — it must not depend on pressing Save.
  const restoreFood = async (id) => {
    const at = new Date().toISOString()
    setCustomOptions(prev => prev.map(o => (o.id === id ? { ...o, revivedAt: at } : o)))
    try {
      await reviveFood(id, at)
      toast.success('Back in your food list')
    } catch {
      toast.error('Could not restore that food')
    }
  }

  const missingNutrition = activeFoods.filter(o => !hasNutrition(o))

  // ── Drinks among the foods ────────────────────────────────────────────────
  // What the Add form will tag the new food as: the user's or AI's choice if
  // one was made, otherwise what the built-in rules say about the name typed.
  const newDrink = newOption.drinkTagBy
    ? { isDrink: !!newOption.isDrink, mlPerPortion: newOption.mlPerPortion }
    : ruleTag(newOption.label)
  const setNewDrink = (isDrink, ml) => setNewOption(o => ({
    ...o, isDrink, mlPerPortion: isDrink ? (ml ?? o.mlPerPortion ?? ruleTag(o.label).mlPerPortion ?? 200) : null, drinkTagBy: 'user',
  }))

  const drinkFoods    = customOptions.filter(isDrinkFood)
  const untaggedByYou = customOptions.filter(o => o.drinkTagBy !== 'user' && o.drinkTagBy !== 'ai')

  // Asks the AI about every food that only the rules have looked at. Runs on a
  // button, never by itself: it uses the user's own key and needs a connection.
  const tagDrinksWithAI = async () => {
    if (!hasLlmKey(aiConfig)) return toast.error('Add an API key under AI assistant first')
    setDrinkTagging({ done: 0, total: untaggedByYou.length })
    try {
      const results = await bulkTagDrinksWithAI(
        untaggedByYou.map(o => o.label), aiConfig,
        (done, total) => setDrinkTagging({ done, total }),
      )
      let checked = 0
      setCustomOptions(prev => prev.map(o => {
        const hit = results.get(o.label.toLowerCase().trim())
        if (!hit) return o
        checked++
        return applyDrinkTag(o, hit, 'ai')
      }))
      toast.success(`Checked ${checked} food${checked !== 1 ? 's' : ''} — remember to save`)
    } catch (e) {
      toast.error(e.message || 'AI check failed')
    } finally {
      setDrinkTagging(null)
    }
  }

  const generateBulkPrompt = () => {
    const list = missingNutrition.map(o => `- ${o.label}`).join('\n')
    return `You are helping a health tracking app add nutrition data to its food list.\n\nFor EACH food below, give the nutrition of ONE typical Indian household portion\n(1 chapati, 1 katori dal, 1 cup rice, 1 egg, 1 glass, 1 piece).\n\nReply ONLY with one line per food, in this exact format, no other text:\n\nFoodName | calories | protein_g | carbs_g | fat_g\n\nExample:\nChapati | 120 | 3 | 18 | 3.7\nDal | 180 | 9 | 27 | 3\n\nKeep the food names EXACTLY as written below.\n\nFoods:\n${list}`
  }

  const applyBulkNutrition = () => {
    const byLabel = new Map(customOptions.map(o => [o.label.toLowerCase(), o]))
    const updates = new Map()

    for (const line of bulkText.split('\n')) {
      const parts = line.split('|').map(p => p.trim())
      if (parts.length < 5) continue
      const [label, kcal, protein, carbs, fat] = parts
      const target = byLabel.get(label.toLowerCase().replace(/^[-*\d.\s]+/, ''))
      if (!target) continue
      const kcalVal = num(kcal)
      if (kcalVal == null) continue
      updates.set(target.id, { kcal: kcalVal, protein: num(protein), carbs: num(carbs), fat: num(fat) })
    }

    if (updates.size === 0) {
      return toast.error("Couldn't match any foods — check the response format")
    }
    setCustomOptions(prev => prev.map(o => (updates.has(o.id) ? { ...o, ...updates.get(o.id) } : o)))
    setBulkMode(null)
    setBulkText('')
    toast.success(`Nutrition added to ${updates.size} food${updates.size !== 1 ? 's' : ''} — remember to save`)
  }

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatePrompt(newOption.label || 'this food'))
      setAiCopied(true)
      setTimeout(() => setAiCopied(false), 2500)
    } catch { toast.error('Could not copy automatically — select and copy the text above') }
  }

  const handleAnalyse = async () => {
    if (!aiPasteText.trim()) return toast.error('Paste the AI response first')
    setAiMode('loading')
    await new Promise(r => setTimeout(r, 950))
    const result = parseAIResponse(aiPasteText)
    if (!result) { setAiMode('paste'); return toast.error("That didn't look right. Try copying the full response again.") }
    setAiResult(result)
    setAiMode('result')
  }

  const handleUseResult = () => {
    setNewOption(o => ({
      ...o,
      label: aiResult.name || o.label,
      points: aiResult.points,
      idealPortions: aiResult.idealPortions,
      category: aiResult.category,
      kcal:    aiResult.kcal,
      protein: aiResult.protein,
      carbs:   aiResult.carbs,
      fat:     aiResult.fat,
      // Present only when the answer came from the API; a pasted reply has no drink line
      ...(typeof aiResult.isDrink === 'boolean'
        ? { isDrink: aiResult.isDrink, mlPerPortion: aiResult.isDrink ? aiResult.mlPerPortion : null, drinkTagBy: 'ai' }
        : {}),
    }))
    setAiMode(null); setAiResult(null); setAiPasteText(''); setAiShowHowTo(false); setAiCopied(false)
  }

  const resetAI = () => {
    setAiMode(null); setAiResult(null); setAiPasteText(''); setAiShowHowTo(false); setAiCopied(false)
  }
  // Back closes the AI sheets first
  useBackClose(!!aiMode, resetAI)
  useBackClose(!!bulkMode, () => setBulkMode(null))

  // Leaving a section, by the arrow or by back, drops any half-done food edit
  useEffect(() => { setEditingId(null); setEditDraft(null) }, [activeSection])

  // Only a real change adds a history entry, so saving other settings leaves it alone
  const saveGoalIfChanged = async () => {
    if (!formPlan) return
    const sameGoal = savedPlan && savedPlan.goal === formPlan.goal && savedPlan.pace === formPlan.pace
      && savedPlan.muscle === formPlan.muscle && savedPlan.fasting === formPlan.fasting
    if (sameGoal) return
    await saveGoalEntry(formPlan)
    setSavedPlan(formPlan)
    await fetchTodayScore()
  }

  const toggleDeviceCalories = async (on) => {
    if (!on) { setUseDeviceCalories(false); return }
    if (!Capacitor.isNativePlatform()) { toast.error('Health Connect only works on the Android app'); return }
    try {
      const perm = await HealthConnect.requestHealthPermissions({ read: ['ActiveCaloriesBurned'], write: [] })
      if (perm.hasAllPermissions) setUseDeviceCalories(true)
      else toast.error('Active calories permission not granted')
    } catch { toast.error('Could not open Health Connect') }
  }

  // The Scoring screen has no Save button: a change to the points is saved a moment after it is made
  const latestWeightsRef = useRef(null)
  const persistWeights = async () => {
    const json = latestWeightsRef.current
    if (json == null || savedWeightsRef.current == null || json === savedWeightsRef.current) return
    savedWeightsRef.current = json
    try { await saveConfig({ key: 'score_weights', value: json }); await fetchTodayScore() }
    catch { savedWeightsRef.current = null; toast.error('Could not save the points') }
  }
  // Not tied to the section being open: leaving the screen, or tapping Undo afterwards, still saves
  useEffect(() => {
    latestWeightsRef.current = JSON.stringify(weights)
    const t = setTimeout(persistWeights, 600)
    return () => clearTimeout(t)
  }, [weights])
  useEffect(() => () => { persistWeights() }, [])

  const resetWeights = () => {
    const before = weights
    setWeights(DEFAULT_WEIGHTS)
    toast((t) => (
      <span className="flex items-center gap-3">
        <span>Points reset to the defaults</span>
        <button className="font-semibold text-brand-light shrink-0" onClick={() => { toast.dismiss(t.id); setWeights(before) }}>Undo</button>
      </span>
    ), { duration: 8000 })
  }

  // What "follows my usual" would be, for the Reminders screen
  useEffect(() => {
    if (activeSection !== 'reminders') return
    const now = new Date(), today = format(now, 'yyyy-MM-dd'), back = (n) => format(new Date(now.getTime() - n * 86400000), 'yyyy-MM-dd')
    Promise.all([
      db.sleep_logs.where('date').between(back(28), today, true, false).toArray(),
      db.diet_logs.where('date').between(back(14), today, true, false).toArray(),
    ]).then(([sleeps, diets]) => {
      const w = sleepWindowBefore(today, sleeps), d = usualDinner(diets, today, 14)
      const hh = (m) => (m == null ? null : `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(Math.round(m) % 60).padStart(2, '0')}`)
      setUsualTimes({ bed: hh(w?.bedMin), wake: hh(w?.wakeMin), dinner: d != null ? hh(Math.max(d - 30, 17 * 60)) : null })
    }).catch(() => {})
  }, [activeSection])

  const handleSave = async () => {
    if (goalCheck.blocks.length) {
      toast.error(goalCheck.blocks[0])
      return
    }
    setSaving(true)
    try {
      await Promise.all([
        saveConfig({ key: 'score_weights',       value: JSON.stringify(weights) }),
        saveConfig({ key: 'player_name',          value: playerName }),
        saveConfig({ key: 'target_weight',        value: targetWeight }),
        saveConfig({ key: 'height_cm',            value: heightCm }),
        saveConfig({ key: 'birth_year',           value: birthYear }),
        saveConfig({ key: 'gender',               value: gender }),
        saveConfig({ key: 'activity_level',       value: activityLevel }),
        saveConfig({ key: 'loss_rate',            value: lossRate }),
        saveConfig({ key: 'hide_calories',        value: String(hideCalories) }),
        saveConfig({ key: 'use_device_calories',  value: String(useDeviceCalories) }),
        saveConfig({ key: 'custom_meal_options',  value: JSON.stringify(customOptions) }),
        saveConfig({ key: 'openrouter_api_key',   value: openrouterKey.trim() }),
        saveConfig({ key: 'groq_api_key',         value: groqKey.trim() }),
        saveConfig({ key: 'water_goal_mode',       value: waterGoalMode }),
        saveConfig({ key: 'water_goal_custom_ml',  value: waterGoalCustom }),
        saveConfig({ key: 'water_glass_ml',        value: waterGlassMl }),
      ])
      // Reminder times. A time nobody chose is never written: Save used to store every default it held,
      // which then won over the times learned from the person's own logs. An empty time follows the usual.
      const was = loadedRef.current || {}
      const onReminders = activeSection === 'reminders'
      const changed = (key, value, fallback) => String(value) !== String(was[key] ?? fallback)
      const writes = []
      for (const [key, value] of [['bed_time', bedTime], ['wake_time', wakeTime], ['dinner_reminder_time', dinnerReminderTime]]) {
        if (value) { if (value !== (was[key] ?? '')) writes.push(saveConfig({ key, value })) }
        else if (was[key]) writes.push(db.tracker_config.delete(key))
      }
      if (changed('lunch_reminder_time', lunchReminderTime, DEFAULT_TIMES.lunch)) writes.push(saveConfig({ key: 'lunch_reminder_time', value: lunchReminderTime }))
      if (changed('evening_log_time', eveningLogTime, DEFAULT_TIMES.eveningLog)) writes.push(saveConfig({ key: 'evening_log_time', value: eveningLogTime }))
      if (changed('step_reminder_times', JSON.stringify(stepTimes), JSON.stringify(['10:00', '14:00', '18:00']))) writes.push(saveConfig({ key: 'step_reminder_times', value: JSON.stringify(stepTimes) }))
      // Choosing how much to be reminded, on the Reminders screen, is what turns reminders on
      if (onReminders) { writes.push(saveConfig({ key: 'notification_mode', value: notificationMode })); writes.push(saveConfig({ key: 'reminders_on', value: 'true' })) }
      else if (changed('notification_mode', notificationMode, DEFAULT_NOTIFICATION_MODE)) writes.push(saveConfig({ key: 'notification_mode', value: notificationMode }))
      await Promise.all(writes)
      await syncEnergyBasis(activityLevel)
      await saveGoalIfChanged()
      await fetchConfig()
      loadedRef.current = Object.fromEntries((await getConfig()).map(r => [r.key, r.value]))
      // Anything already logged today picks up the drink tags just saved
      await stampTodayDrinkItems().catch(() => {})
      await planNudges({ requestPermission: onReminders })
      toast.success('Settings saved')
    } catch { toast.error('Failed to save') }
    finally { setSaving(false) }
  }

  // After a dated switch the saved plan, activity level and formula are read again, so the form
  // never writes an old correction back on the next save
  const refreshSaved = async () => {
    const items = await getConfig()
    const map = {}
    items.forEach(i => { map[i.key] = i.value })
    setSavedPlan(planOn(map))
    if (map.activity_level) setActivityLevel(map.activity_level)
    setFormula(basisOn(map)?.formula || 'harris')
    setPersonalOn(isActive(map, format(new Date(), 'yyyy-MM-dd')))
    await fetchConfig(); await fetchTodayScore()
  }

  // The formula and the personal rules are dated switches: they act at once, from today, and are not part of Save
  const switchToMifflin = async () => {
    try {
      await applyRecalculation({ activity: activityLevel })
      await refreshSaved()
      toast((t) => (
        <span className="flex items-center gap-3">
          <span>Recalculated from today</span>
          <button className="font-semibold text-brand-light shrink-0" onClick={async () => {
            toast.dismiss(t.id); await undoRecalculation(); await refreshSaved()
          }}>Undo</button>
        </span>
      ), { duration: 8000 })
    } catch { toast.error('Could not recalculate') }
  }
  const switchToOriginal = async () => {
    try { await revertToOriginalFormula(); await refreshSaved(); toast.success('Back to the original formula from today') }
    catch { toast.error('Could not switch') }
  }
  const togglePersonal = async (on) => {
    try {
      if (on) await enablePersonalTargets(); else await disablePersonalTargets()
      await refreshSaved()
      toast.success(on ? 'Scoring against your own rhythm from today' : 'Back to the fixed rules from today')
    } catch { toast.error('Could not change that') }
  }
  const toggleRest = async (on) => {
    try { await saveConfig({ key: 'rest_day_offer', value: on ? 'yes' : 'no' }); setRestOn(on); await fetchConfig() }
    catch { toast.error('Could not change that') }
  }

  const handleExport = async () => {
    setExporting(true)
    try {
      const [scores, dietLogs, workoutLogs, sleepLogs, weightLogs, waterLogs] = await Promise.all([
        db.daily_scores.orderBy('date').toArray(),
        db.diet_logs.orderBy('date').toArray(),
        db.workout_logs.orderBy('date').toArray(),
        db.sleep_logs.orderBy('date').toArray(),
        db.weight_logs.orderBy('date').toArray(),
        db.water_logs.orderBy('date').toArray(),
      ])
      const energyDays = scores.length ? await getEnergyDays(scores[0].date, scores[scores.length - 1].date) : []
      const energyByDate = Object.fromEntries(energyDays.map(d => [d.date, d]))
      const wb = XLSX.utils.book_new()
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(scores.map(r => ({
        Date: r.date, 'Total Score': Math.round(r.total_score), 'Diet Score': Math.round(r.diet_score),
        'Workout Score': Math.round(r.workout_score), 'Sleep Score': Math.round(r.sleep_score),
        'Calorie Score': r.calorie_score == null ? '' : r.calorie_score,
        'Bonus Points': Math.round(r.bonus_points || 0), 'Streak Days': r.streak_days || 0,
        'Eaten (kcal)': energyByDate[r.date]?.eaten ?? '',
        'Burned (est. kcal)': energyByDate[r.date] ? round10(energyByDate[r.date].burned) : '',
        'Net (est. kcal)': energyByDate[r.date] ? round10(energyByDate[r.date].net) : '',
        'Complete Day': energyByDate[r.date]?.counts ? 'Yes' : 'No',
      }))), 'Scores')
      if (weightLogs.length) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(weightLogs.map(r => ({
          Date: r.date, 'Weight (kg)': r.weight_kg, Notes: r.notes || '',
        }))), 'Weight')
      }
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dietLogs.map(r => ({
        Date: r.date, Notes: r.notes || '',
        'Meal Items': (r.meal_items || []).map(i => `${i.label}×${i.portions}`).join(', '),
      }))), 'Diet')
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(workoutLogs.map(r => ({
        Date: r.date, Steps: r.steps || 0, 'Post-Dinner Walk': r.post_dinner_walk ? 'Yes' : 'No',
        'Walk Minutes': r.post_dinner_walk_minutes || 0, 'Exercise Done': r.exercise_done ? 'Yes' : 'No',
        'Exercise Type': r.exercise_type || '', 'Exercise Duration (min)': r.exercise_duration_minutes || 0,
        Exercises: (r.workout_items || []).map(i => [i.name, describeItem(i)].filter(Boolean).join(' ')).join(', '),
      }))), 'Workout')
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sleepLogs.map(r => ({
        Date: r.date, 'Sleep Time': r.sleep_time || '', 'Wake Time': r.wake_time || '',
        'Sleep Hours': r.sleep_hours || 0, 'Screen Time (hrs)': r.screen_time_hours || 0,
        'Effective Sleep (hrs)': Math.max(0, (r.sleep_hours || 0) - (r.screen_time_hours || 0)),
        Quality: r.quality || '',
      }))), 'Sleep')
      if (waterLogs.length) {
        const dietByDate = Object.fromEntries(dietLogs.map(d => [d.date, d]))
        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(waterLogs.map(r => {
          const diet = dietByDate[r.date]
          const t = waterTotals(r.entries, diet)
          return {
            Date: r.date, 'Total (mL)': t.totalMl, 'Water (mL)': t.waterMl, 'Other drinks (mL)': t.otherMl,
            'From meals (mL)': t.mealMl, 'Drinks in meals': mealDrinks(diet).map(d => `${d.label} ${d.ml}`).join(', '),
            'Goal (mL)': r.goal_ml || '', 'Goal met': r.goal_ml ? (goalMet(r, diet) ? 'Yes' : 'No') : '',
          }
        })), 'Drinks')
      }
      const foodRows = []
      for (const d of dietLogs) {
        for (const item of (d.meal_items || [])) {
          foodRows.push({ Date: d.date, 'Meal Type': item.mealType || '', Food: item.label || '',
            Portions: item.portions || 1, 'Pts/Portion': item.pointsPerPortion || 0,
            'Total Pts': (item.pointsPerPortion || 0) * (item.portions || 1) })
        }
      }
      if (foodRows.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(foodRows), 'Food Items')
      const filename = `health-data-${format(new Date(), 'yyyy-MM-dd')}.xlsx`
      if (Capacitor.isNativePlatform()) {
        const base64 = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' })
        await Filesystem.writeFile({ path: filename, data: base64, directory: Directory.Documents })
        toast.success(`Saved to Documents/${filename}`, { duration: 6000 })
      } else {
        XLSX.writeFile(wb, filename)
        toast.success('Downloaded as Excel')
      }
    } catch { toast.error('Export failed') }
    finally { setExporting(false) }
  }

  const handleJsonExport = async () => {
    setExporting(true)
    try {
      const [config, dietLogs, workoutLogs, sleepLogs, scores, weightLogs, waterLogs, sickDays, nudgeLog] = await Promise.all([
        db.tracker_config.toArray(),
        db.diet_logs.orderBy('date').toArray(),
        db.workout_logs.orderBy('date').toArray(),
        db.sleep_logs.orderBy('date').toArray(),
        db.daily_scores.orderBy('date').toArray(),
        db.weight_logs.orderBy('date').toArray(),
        db.water_logs.orderBy('date').toArray(),
        db.sick_days.toArray(),
        db.nudge_log.where('status').equals('sent').toArray(),
      ])
      const backup = {
        // Stays at 1 — the import check is `!== 1`, so bumping would reject old backups.
        version: 1,
        exportedAt: format(new Date(), 'yyyy-MM-dd'),
        data: { config: backupConfigRows(config), diet_logs: dietLogs, workout_logs: workoutLogs, sleep_logs: sleepLogs, daily_scores: scores, weight_logs: weightLogs, water_logs: waterLogs, sick_days: sickDays, nudge_log: nudgeLog },
      }
      const json = JSON.stringify(backup, null, 2)
      const filename = `health-backup-${format(new Date(), 'yyyy-MM-dd')}.json`
      if (Capacitor.isNativePlatform()) {
        const data = btoa(unescape(encodeURIComponent(json)))
        await Filesystem.writeFile({ path: filename, data, directory: Directory.Documents })
        toast.success(`Saved to Documents/${filename}`, { duration: 6000 })
      } else {
        const blob = new Blob([json], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const a = document.createElement('a'); a.href = url; a.download = filename; a.click()
        URL.revokeObjectURL(url)
        toast.success('Downloaded JSON backup')
      }
    } catch { toast.error('Export failed') }
    finally { setExporting(false) }
  }

  const handleJsonImport = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    e.target.value = ''
    setImporting(true)
    try {
      const text = await file.text()
      const backup = JSON.parse(text)
      if (!backup?.data || backup?.version !== 1) return toast.error('Invalid backup file')
      const { diet_logs, workout_logs, sleep_logs } = backup.data
      // Keys already on this phone are never overwritten, and a backup is never the way keys travel.
      // Everything is written in one transaction: a file that fails halfway leaves the phone as it was.
      const phoneConfig = await db.tracker_config.toArray()
      const plan = planRestore(backup.data, phoneConfig)
      await db.transaction('rw', [db.tracker_config, db.sick_days, db.nudge_log, ...DATE_TABLES.map(t => db[t])], async () => {
        // Dated rules belong with the history they were made against: the backup's, or none
        if (plan.staleKeys.length) await db.tracker_config.bulkDelete(plan.staleKeys)
        if (plan.configRows.length) await db.tracker_config.bulkPut(plan.configRows)
        // One row a day: the phone's own row for a day the backup has is replaced, never clashed with
        for (const table of DATE_TABLES) {
          const rows = plan.dated[table]
          if (!rows.length) continue
          await db[table].where('date').anyOf(rows.map(r => r.date)).delete()
          await db[table].bulkPut(rows)    // no ids: each is added as a new row
        }
        if (plan.sick.length) await db.sick_days.bulkPut(plan.sick)           // absent in pre-v4.35 backups
        if (plan.nudges.length) await db.nudge_log.bulkPut(plan.nudges)       // absent in pre-v4.37 backups
        // A sick day never has a score, whatever else the backup held for that date
        if (plan.sickDates.length) await db.daily_scores.where('date').anyOf(plan.sickDates).delete()
      })
      await runLaunchRules().catch(() => {})     // the dated bedtime rule and unpinned default times, for an older backup
      await fetchConfig()
      // A running experiment points at logs the backup does not have, so it ends with the restore
      const endedExperiment = plan.staleKeys.includes('experiment') && phoneConfig.some(r => r.key === 'experiment')
      toast.success(`Imported — ${diet_logs?.length ?? 0} diet · ${workout_logs?.length ?? 0} workout · ${sleep_logs?.length ?? 0} sleep logs${endedExperiment ? '. Your running experiment was ended.' : ''}`)
    } catch (err) { console.error('[Import]', err); toast.error('Import failed — check the file format') }
    finally { setImporting(false) }
  }

  // ── Menu item definition ──────────────────────────────────────────────────
  const totalMax = (weights.diet_max || 35) + (weights.workout_max || 35) + (weights.sleep_max || 30)
  const bodyComplete = !!(heightCm && birthYear && gender)
  const enteredAge = ageFromBirthYear(birthYear)
  const enteredBmi = heightCm && currentWeight ? computeBmi(Number(heightCm), Number(currentWeight)) : null
  const formPlan = bodyGoal === 'auto' ? null : {
    goal: bodyGoal,
    pace: bodyGoal === 'lose' ? lossRate : bodyGoal === 'gain' ? gainPace : null,
    muscle: buildMuscle,
    fasting: bodyGoal === 'gain' ? gainFasting : defaultFasting(bodyGoal),
    maintenanceOffset: savedPlan?.maintenanceOffset || 0,
    burnOffset: savedPlan?.burnOffset || 0,
  }
  const goalCheck = checkGoal({
    goal: bodyGoal, bmi: enteredBmi, age: enteredAge, heightCm: Number(heightCm) || null,
    target: Number(targetWeight) || null, current: Number(currentWeight) || null,
  })
  const pickBodyGoal = (goal) => {
    setBodyGoal(goal)
    if (goal === 'gain') {
      setGainPace(savedPlan?.goal === 'gain' && savedPlan.pace ? savedPlan.pace : defaultPace('gain', { bmi: enteredBmi, muscle: buildMuscle }))
      setGainFasting(savedPlan?.goal === 'gain' ? savedPlan.fasting : defaultFasting('gain'))
    }
  }
  // Live preview of what the entered metrics produce
  const previewTargets = bodyComplete && currentWeight && !(enteredAge != null && enteredAge < ADULT_AGE)
    ? computeDietetics({
        age: ageFromBirthYear(birthYear),
        gender,
        heightCm: Number(heightCm),
        weightKg: Number(currentWeight),
        pac: ACTIVITY_PAC[activityLevel] ?? ACTIVITY_PAC.lightly_active,
        deficitKcal: LOSS_RATES.find(r => r.id === lossRate)?.deficit,
        plan: formPlan,
        formula,
      })
    : null
  const modeLabel = NOTIFICATION_MODES.find(m => m.id === notificationMode)?.label ?? 'Standard'
  const waterGoal = resolveWaterGoal(
    { water_goal_mode: waterGoalMode, water_goal_custom_ml: waterGoalCustom },
    currentWeight ? Number(currentWeight) : null,
  )
  const waterEstimate = estimateWaterGoal(currentWeight ? Number(currentWeight) : null, Number(heightCm) || null)
  const MENU_GROUPS = [
    { title: 'You', items: [
      { key: 'profile',    Icon: User,       label: 'Name',        desc: playerName || 'Not set' },
      { key: 'body',       Icon: HeartPulse, label: 'Body & goal', desc: bodyGoal !== 'auto' ? BODY_GOALS.find(g => g.id === bodyGoal)?.label : bodyComplete ? `${heightCm} cm · ${targetWeight || '—'} kg goal · ${LOSS_RATES.find(r => r.id === lossRate)?.label ?? 'Standard'}` : 'Set up calorie & macro targets' },
      { key: 'water',      Icon: GlassWater, label: 'Water goal',  desc: waterGoal.targetMl ? `${formatLitres(waterGoal.targetMl)} a day · ${waterGlassMl} mL glass` : `No goal · ${waterGlassMl} mL glass` },
      { key: 'appearance', Icon: Sun,        label: 'Theme',       desc: theme === 'system' ? 'Follows your phone' : theme === 'dark' ? 'Dark' : 'Light' },
    ] },
    { title: 'Scoring', items: [
      { key: 'scoring', Icon: Sliders, label: 'Scoring rules', desc: `What each rule pays · Diet ${weights.diet_max} · Workout ${weights.workout_max} · Sleep ${weights.sleep_max}` },
    ] },
    { title: 'Food & AI', items: [
      { key: 'foods',       Icon: Sparkles, label: 'Custom foods', desc: `${activeFoods.length} food${activeFoods.length !== 1 ? 's' : ''}${archivedFoods.length ? ` · ${archivedFoods.length} archived` : ''}` },
      { key: 'ai_provider', Icon: KeyRound, label: 'AI assistant', desc: hasLlmKey(aiConfig) ? 'Connected' : 'Not set up' },
      { key: 'exercises',   Icon: Dumbbell, label: 'Your exercises', desc: 'Learned names and saved routines' },
    ] },
    { title: 'Reminders & data', items: [
      { key: 'reminders', Icon: Bell,     label: 'Reminders',        desc: `${modeLabel} · ${bedTime ? `bed ${bedTime}` : 'follows your usual'}` },
      { key: 'widgets',   Icon: LayoutGrid, label: 'Widgets',        desc: 'See and log from your home screen' },
      { key: 'export',    Icon: Download, label: 'Export & backup',  desc: 'Excel · JSON backup · restore' },
      { key: 'tutorial',  Icon: BookOpen, label: 'How scoring works', desc: 'A three-step tour' },
    ] },
  ]

  const tapVersion = () => {
    versionTaps.current += 1
    if (versionTaps.current >= DEV_TAPS) { versionTaps.current = 0; setActiveSection('dev_tools') }
  }

  // ── Detail screens ────────────────────────────────────────────────────────
  const renderDetail = () => {
    const back = goBack
    const SaveBtn = () => (
      <div className="px-4 pt-3 pb-24 shrink-0">
        <button onClick={handleSave} disabled={saving} className="btn-primary w-full py-4">
          {saving ? 'Saving…' : 'Save'}
        </button>
      </div>
    )

    if (activeSection === 'profile') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Name" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
          <div>
            <label className="section-label block mb-1.5">Display name</label>
            <input className="input" placeholder="Your name" value={playerName} onChange={e => setPlayerName(e.target.value)} />
          </div>
        </div>
        <SaveBtn />
      </div>
    )

    if (activeSection === 'body') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Body & goal" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
          <div>
            <label className="section-label block mb-1.5">Body goal</label>
            <div className="space-y-2">
              {BODY_GOALS.map(g => {
                const blocked = g.id === 'lose' && enteredBmi != null && enteredBmi < UNDERWEIGHT_BMI
                return (
                  <button key={g.id} disabled={blocked} onClick={() => pickBodyGoal(g.id)}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl border-2 transition-all disabled:opacity-40 ${
                      bodyGoal === g.id ? 'border-brand bg-brand/10' : 'border-surface-border bg-surface-elevated'
                    }`}>
                    <p className="text-sm font-semibold text-text-primary">{g.label}</p>
                    <p className="text-xs text-text-muted mt-0.5">
                      {blocked ? `Not offered below BMI ${UNDERWEIGHT_BMI}` : g.desc}
                    </p>
                  </button>
                )
              })}
            </div>
            {bodyGoal === 'auto' && (
              <p className="text-xs text-text-muted mt-1.5">Not chosen yet, so your calorie target follows your BMI.</p>
            )}
          </div>

          {(bodyGoal === 'auto' || bodyGoal === 'lose') && (
            <div>
              <label className="section-label block mb-1.5">Rate of loss</label>
              <div className="space-y-2">
                {LOSS_RATES.map(r => (
                  <button key={r.id} onClick={() => setLossRate(r.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl border-2 transition-all ${
                      lossRate === r.id
                        ? 'border-brand bg-brand/10'
                        : 'border-surface-border bg-surface-elevated'
                    }`}>
                    <div className="flex-1 text-left">
                      <p className="text-sm font-semibold text-text-primary">{r.label}</p>
                      <p className="text-xs text-text-muted mt-0.5">{r.kgPerWeek} kg per week</p>
                    </div>
                    <span className="text-xs font-semibold tabular-nums text-text-secondary">−{r.deficit}</span>
                  </button>
                ))}
              </div>
              <p className="text-xs text-text-muted mt-1.5">
                {bodyGoal === 'auto' ? 'The deficit only applies above BMI 23, and your target' : 'Your target'} never drops below
                {gender === 'female' ? ' 1200' : ' 1500'} kcal.
              </p>
            </div>
          )}

          {bodyGoal === 'gain' && (
            <div>
              <label className="section-label block mb-1.5">Pace</label>
              <div className="space-y-2">
                {GAIN_PACES.map(r => (
                  <button key={r.id} onClick={() => setGainPace(r.id)}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl border-2 transition-all ${
                      gainPace === r.id ? 'border-brand bg-brand/10' : 'border-surface-border bg-surface-elevated'
                    }`}>
                    <div className="flex-1 text-left">
                      <p className="text-sm font-semibold text-text-primary">{r.label}</p>
                      <p className="text-xs text-text-muted mt-0.5">About {r.kgPerWeek} kg per week · {r.desc}</p>
                    </div>
                    <span className="text-xs font-semibold tabular-nums text-text-secondary">+{r.surplus}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {bodyGoal !== 'auto' && (
            <div className="group-list">
              <Toggle label="Build muscle" sublabel="Raises your protein target" checked={buildMuscle}
                onChange={on => {
                  setBuildMuscle(on)
                  if (on && bodyGoal === 'gain') setGainPace('slow')
                }} />
              {bodyGoal === 'gain' && (
                <Toggle label="Keep fasting points" sublabel="Long gaps between meals make eating more harder, so this starts off"
                  checked={gainFasting} onChange={setGainFasting} />
              )}
            </div>
          )}

          {[...goalCheck.blocks, ...goalCheck.notes].map(text => (
            <p key={text} className={`text-sm ${goalCheck.blocks.includes(text) ? 'text-danger' : 'text-text-secondary'}`}>{text}</p>
          ))}

          <p className="text-xs text-text-muted">
            Used to work out your daily calorie and macro targets. Weight comes from your
            weight log — everything else is set here.
          </p>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="section-label block mb-1.5">Height (cm)</label>
              <input type="number" className="input" placeholder="e.g. 175" value={heightCm}
                onChange={e => setHeightCm(e.target.value)} />
            </div>
            <div>
              <label className="section-label block mb-1.5">Year of birth</label>
              <input type="number" className="input" placeholder="e.g. 1991" value={birthYear}
                onChange={e => setBirthYear(e.target.value)} />
            </div>
          </div>

          <div>
            <label className="section-label block mb-1.5">Sex (for the BMR formula)</label>
            <div className="flex gap-2">
              {[{ id: 'male', label: 'Male' }, { id: 'female', label: 'Female' }].map(g => (
                <button key={g.id} onClick={() => setGender(g.id)}
                  className={`flex-1 py-2.5 rounded-xl text-sm font-semibold border-2 transition-all ${
                    gender === g.id
                      ? 'bg-brand text-onbrand border-transparent'
                      : 'border-surface-border text-text-muted bg-surface-elevated'
                  }`}>
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="section-label block mb-1.5">Activity level</label>
            <div className="space-y-2">
              {ACTIVITY_OPTIONS.map(a => (
                <button key={a.id} onClick={() => setActivityLevel(a.id)}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl border-2 transition-all ${
                    activityLevel === a.id
                      ? 'border-brand bg-brand/10'
                      : 'border-surface-border bg-surface-elevated'
                  }`}>
                  <p className="text-sm font-semibold text-text-primary">{a.label}</p>
                  <p className="text-xs text-text-muted mt-0.5">{a.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="card space-y-2">
            <p className="section-label">Calorie formula</p>
            <p className="text-sm text-text-secondary leading-relaxed">
              {formula === 'mifflin'
                ? 'Mifflin–St Jeor, the formula best supported for adults of all sizes. Days before you switched keep the formula they were lived under.'
                : 'The original formula (revised Harris–Benedict), which runs about 10% higher than Mifflin–St Jeor for many heavier adults.'}
            </p>
            {formula === 'mifflin'
              ? <button onClick={switchToOriginal} className="btn-ghost w-full">Go back to the original formula</button>
              : <button onClick={switchToMifflin} className="btn-ghost w-full">Switch to Mifflin–St Jeor</button>}
            {formula !== 'mifflin' && <p className="text-xs text-text-muted">Starts today and resets any calorie correction, which was measured against the old formula. You can undo it.</p>}
          </div>

          {bodyGoal !== 'keep' && (
            <div>
              <label className="section-label block mb-1.5">Target weight (kg)</label>
              <input type="number" className="input" placeholder="e.g. 70" value={targetWeight}
                onChange={e => setTargetWeight(e.target.value)} />
            </div>
          )}

          {previewTargets && (
            <div className="card space-y-2.5">
              <p className="section-label">Your targets</p>
              {[
                ['BMR', `${previewTargets.bmr} kcal/day`],
                ['Activity', previewTargets.activity_level],
                ['Maintenance', `${previewTargets.maintenance} kcal`],
                ['Daily target', `${previewTargets.energy} kcal`],
                ['BMI', `${previewTargets.bmi}`],
                ['Healthy range', `${previewTargets.healthy_range.min}–${previewTargets.healthy_range.max} kg`],
                ['Protein', `${previewTargets.proteins.min}–${previewTargets.proteins.max} g`],
                ['Carbs', `${previewTargets.carbs.min}–${previewTargets.carbs.max} g`],
                ['Fat', `${previewTargets.fat.min}–${previewTargets.fat.max} g`],
                ['Fibre', `${previewTargets.fibre.min}–${previewTargets.fibre.max} g`],
              ].map(([label, value]) => (
                <div key={label} className="flex items-center justify-between">
                  <span className="text-xs text-text-muted">{label}</span>
                  <span className="text-sm font-semibold text-text-primary tabular-nums">{value}</span>
                </div>
              ))}
            </div>
          )}

          {bodyComplete && !currentWeight && (
            <p className="text-xs text-warning">
              Log a weight on the Weight page to see your targets.
            </p>
          )}

          <div className="group-list">
            <Toggle label="Hide calorie numbers" sublabel="Your score still works as usual" checked={hideCalories} onChange={setHideCalories} />
            <Toggle label="Use active calories from Health Connect" sublabel="Replaces the steps and exercise estimates. Accuracy varies by device"
              checked={useDeviceCalories} onChange={toggleDeviceCalories} />
          </div>

          <p className="text-xs text-text-muted leading-relaxed">
            These targets are general estimates for healthy adults. They are not meant for pregnancy,
            breastfeeding, eating disorders or medical conditions: please ask a doctor or dietitian.
          </p>
        </div>
        <SaveBtn />
      </div>
    )

    if (activeSection === 'water') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Water goal" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-6">
          <div>
            <p className="section-label">Daily goal</p>
            <div className="group-list" role="radiogroup" aria-label="Daily goal">
              {[
                { key: 'auto', label: 'Estimate it for me',
                  desc: waterEstimate
                    ? `${formatLitres(waterEstimate.targetMl)} a day, from your weight of ${currentWeight} kg`
                    : `${formatLitres(DEFAULT_GOAL_ML)} a day, the general guideline. Log a weight for an estimate based on yours` },
                { key: 'custom', label: 'Set my own', desc: 'For example, an amount your doctor has given you' },
                { key: 'off', label: 'No goal', desc: 'Log drinks without a target. Water badges are paused' },
              ].map(({ key, label, desc }) => (
                <button key={key} onClick={() => setWaterGoalMode(key)} className="list-row w-full text-left" role="radio" aria-checked={waterGoalMode === key}>
                  <span className="flex-1 min-w-0">
                    <span className="block text-base text-text-primary">{label}</span>
                    <span className="block text-sm text-text-secondary">{desc}</span>
                  </span>
                  {waterGoalMode === key && <Check size={20} className="text-brand-light shrink-0" />}
                </button>
              ))}
            </div>
            {waterGoalMode === 'custom' && (
              <div className="mt-3">
                <label className="section-label block mb-2">Your goal (mL a day)</label>
                <input type="number" inputMode="numeric" step="50" min={GOAL_LIMITS.min} max={GOAL_LIMITS.max} className="input tabular-nums"
                  placeholder="e.g. 2500" value={waterGoalCustom} onChange={e => setWaterGoalCustom(e.target.value)} />
                {waterGoalCustom && waterGoal.basis !== 'custom' && (
                  <p className="text-sm text-warning mt-1.5">Enter between {GOAL_LIMITS.min} and {GOAL_LIMITS.max} mL. Until then the estimate is used.</p>
                )}
              </div>
            )}
          </div>

          <div>
            <p className="section-label mb-2">Your glass</p>
            <div className="flex gap-2 flex-wrap">
              {GLASS_SIZES.map(ml => (
                <button key={ml} onClick={() => setWaterGlassMl(String(ml))}
                  className={Number(waterGlassMl) === ml ? 'pill-option-active' : 'pill-option'} style={{ flex: '0 0 auto' }}>
                  {ml} mL
                </button>
              ))}
            </div>
            <p className="text-sm text-text-secondary mt-2">One tap on "Glass" adds this much.</p>
          </div>

          <div className="tile space-y-2">
            <p className="text-sm font-semibold text-text-primary">About the estimate</p>
            <p className="text-sm text-text-secondary leading-relaxed">
              It is a starting point for a healthy adult: 30 mL for each kg of body weight
              {waterEstimate ? `, within a reference range of ${formatLitres(waterEstimate.lowMl)} to ${formatLitres(waterEstimate.highMl)} for your weight` : ''}.
              It covers all drinks, not plain water alone, and it is not an exact requirement.
            </p>
            <p className="text-sm text-text-secondary leading-relaxed">
              Drinks you log in a meal, such as coffee or juice, are counted automatically. Which foods count,
              and how many mL a portion is, can be changed under Custom foods.
            </p>
            <p className="text-sm text-text-secondary leading-relaxed">
              Needs change with activity, hot weather, food and illness. Do not force fluids beyond thirst.
            </p>
            <p className="text-sm text-text-secondary leading-relaxed">
              Use "Set my own" or "No goal" if you have a fluid limit from a doctor, a kidney, heart or liver
              condition, or are pregnant or breastfeeding. The estimate is not meant for children.
            </p>
          </div>
        </div>
        <SaveBtn />
      </div>
    )

    if (activeSection === 'appearance') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Theme" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4">
          <div className="group-list">
            {[
              { key: 'system', Icon: Smartphone, label: 'Follow my phone', desc: 'Light or dark, matching the system setting' },
              { key: 'light',  Icon: Sun,        label: 'Light' },
              { key: 'dark',   Icon: Moon,       label: 'Dark' },
            ].map(({ key, Icon, label, desc }) => (
              <button key={key} onClick={() => setTheme(key)} className="list-row w-full text-left" role="radio" aria-checked={theme === key}>
                <Icon size={20} strokeWidth={1.75} className="text-text-secondary shrink-0" />
                <span className="flex-1 min-w-0">
                  <span className="block text-base text-text-primary">{label}</span>
                  {desc && <span className="block text-sm text-text-secondary">{desc}</span>}
                </span>
                {theme === key && <Check size={20} className="text-brand-light shrink-0" />}
              </button>
            ))}
          </div>
        </div>
      </div>
    )

    if (activeSection === 'scoring') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Scoring rules" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4 pb-24">
          <ScoringRules weights={weights} switchOn={personalOn} onSwitch={togglePersonal} restOn={restOn} onRest={toggleRest} onReset={resetWeights}>
            <div>
              <p className="section-label">Category maximums</p>
              <div className="group-list">
                <Stepper label="Diet max points"    value={weights.diet_max}    onChange={v => setWeights(w => ({ ...w, diet_max: v }))}    max={50} />
                <Stepper label="Workout max points" value={weights.workout_max} onChange={v => setWeights(w => ({ ...w, workout_max: v }))} max={50} />
                <Stepper label="Sleep max points"   value={weights.sleep_max}   onChange={v => setWeights(w => ({ ...w, sleep_max: v }))}   max={50} />
              </div>
              <div className="flex items-center justify-between mt-2 px-1">
                <span className="text-xs text-text-muted">The three add up to</span>
                <span className={`badge ${totalMax === 100 ? 'badge-success' : 'badge-warning'}`}>{totalMax} pts</span>
              </div>
              <p className="text-xs text-text-muted mt-1 px-1">Fasting and calories add on top. A day never scores above 100.</p>
            </div>

            <div>
              <p className="section-label">Workout</p>
              <div className="group-list">
                <Stepper label="Steps at the full-credit target" sublabel="Half earned at the partial target" value={weights.workout?.steps_8000 ?? 15} onChange={v => setW('workout', 'steps_8000', v)} max={20} />
                <Stepper label="Extra at the bonus start"         sublabel="Then up to +10 more by the bonus end" value={weights.workout?.steps_10000_bonus ?? 3} onChange={v => setW('workout', 'steps_10000_bonus', v)} />
                <Stepper label="Post-dinner walk"                 value={weights.workout?.post_dinner_walk ?? 10} onChange={v => setW('workout', 'post_dinner_walk', v)} />
                <Stepper label="Exercise session"                 value={weights.workout?.exercise_session ?? 10} onChange={v => setW('workout', 'exercise_session', v)} />
              </div>
              <div className="card mt-3">
                <p className="section-label mb-3">Step targets</p>
                <div className="grid grid-cols-2 gap-3">
                  {[
                    { label: 'Partial credit from', key: 'steps_half_threshold', def: 5000,  hint: 'Half the step points' },
                    { label: 'Full credit from',    key: 'steps_full_threshold', def: 8000,  hint: 'All the step points' },
                    { label: 'Bonus starts at',     key: 'steps_bonus_start',    def: 10000, hint: 'Extra points begin' },
                    { label: 'Bonus ends at',       key: 'steps_bonus_end',      def: 18000, hint: 'Maximum bonus' },
                  ].map(({ label, key, def, hint }) => (
                    <div key={key}>
                      <label className="text-xs font-semibold text-text-secondary block mb-1">{label}</label>
                      <input type="number" step="500" min="0" max="50000" className="input text-center tabular-nums"
                        value={weights.workout?.[key] ?? def} onChange={e => setW('workout', key, Number(e.target.value))} />
                      <p className="text-xs text-text-muted mt-0.5">{hint}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div>
              <p className="section-label">Sleep points</p>
              <div className="group-list">
                <Stepper label="Bedtime"   sublabel={`Full ${fixedBedFullText()}, or near your usual`} value={weights.sleep?.sleep_before_1130 ?? 10} onChange={v => setW('sleep', 'sleep_before_1130', v)} />
                <Stepper label="7+ hours of sleep" sublabel="Effective hours, after screen time"      value={weights.sleep?.seven_plus_hours   ?? 12} onChange={v => setW('sleep', 'seven_plus_hours', v)} />
                <Stepper label="Wake-up"   sublabel={`Full by ${fixedWakeBy()}, or near your usual`}  value={weights.sleep?.wake_by_7          ?? 8}  onChange={v => setW('sleep', 'wake_by_7', v)} />
              </div>
            </div>

            <div>
              <p className="section-label">Fasting</p>
              <div className="group-list">
                <Stepper label="Target hours"   sublabel="About 95% at this length, full 2 hours later" value={weights.fasting?.target_hours ?? 16} onChange={v => setWeights(w => ({ ...w, fasting: { ...(w.fasting||{}), target_hours: v } }))} min={8} max={24} />
                <Stepper label="Minimum hours"  sublabel="No points below this"       value={weights.fasting?.min_hours    ?? 12} onChange={v => setWeights(w => ({ ...w, fasting: { ...(w.fasting||{}), min_hours: v } }))}    min={4} max={20} />
                <Stepper label="Max fasting points"                                   value={weights.fasting?.max_points   ?? 10} onChange={v => setWeights(w => ({ ...w, fasting: { ...(w.fasting||{}), max_points: v } }))}   max={20} />
              </div>
              <p className="text-xs text-text-muted mt-2 px-1">Measured from yesterday's dinner to today's breakfast.</p>
            </div>

            <div>
              <p className="section-label">Penalty sizes</p>
              <div className="group-list">
                <Stepper label="Late dinner"      sublabel={`From ${fixedDinnerFrom()}, or past your limit`} value={Math.abs(weights.penalties?.dinner_after_9pm   ?? 5)} onChange={v => setWeights(w => ({ ...w, penalties: { ...w.penalties, dinner_after_9pm: -v } }))} />
                <Stepper label="Very late night"  sublabel="After midnight, or well past your usual" value={Math.abs(weights.penalties?.sleep_after_midnight ?? 8)} onChange={v => setWeights(w => ({ ...w, penalties: { ...w.penalties, sleep_after_midnight: -v } }))} />
              </div>
              <p className="text-xs text-text-muted mt-2 px-1">Taken off the diet and sleep scores. Food points are set per food under Custom foods.</p>
            </div>
          </ScoringRules>
        </div>
      </div>
    )

    if (activeSection === 'ai_provider') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="AI Assistant" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-3">
          <div className="card space-y-3">
            <div className="flex items-center gap-2">
              <KeyRound size={18} className="text-text-secondary" />
              <p className="t-heading flex-1">AI provider (free tier)</p>
              {hasLlmKey(aiConfig) && <span className="badge-success">Connected</span>}
            </div>
            <p className="text-xs text-text-muted leading-relaxed">
              Paste a free API key once and Ask AI fills in a food's points and nutrition, names your
              exercises, writes the health summary and, if you turn it on, your nudges. With both keys,
              Groq is tried first because it answers in about a second; OpenRouter steps in if Groq
              has no key or is unavailable. Get a free key from{' '}
              <a className="underline" href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">OpenRouter</a>
              {' '}or{' '}
              <a className="underline" href="https://console.groq.com/keys" target="_blank" rel="noreferrer">Groq</a>.
            </p>
            <div className="space-y-2">
              <div>
                <div className="flex items-center gap-1.5 mb-1">
                  <p className="text-sm text-text-secondary">OpenRouter API key · backup</p>
                </div>
                <input type={showKeys ? 'text' : 'password'} className="input text-xs font-mono" placeholder="sk-or-v1-…"
                  value={openrouterKey} onChange={e => setOpenrouterKey(e.target.value)} autoComplete="off" />
              </div>
              <div>
                <div className="flex items-center gap-1.5 mb-1">
                  <p className="text-sm text-text-secondary">Groq API key · used first</p>
                </div>
                <input type={showKeys ? 'text' : 'password'} className="input text-xs font-mono" placeholder="gsk_…"
                  value={groqKey} onChange={e => setGroqKey(e.target.value)} autoComplete="off" />
              </div>
            </div>
            <div className="flex gap-2">
              <button onClick={() => setShowKeys(s => !s)}
                className="btn-ghost px-3 py-2 text-xs shrink-0" type="button">
                {showKeys ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
              <button onClick={saveApiKeys} disabled={savingKeys} className="btn-primary flex-1 py-2 text-xs">
                {savingKeys ? 'Saving…' : 'Save Keys'}
              </button>
            </div>
          </div>
          <AiUsage config={aiConfig} />
        </div>
      </div>
    )

    if (activeSection === 'foods') {
      const startEdit = (opt) => {
        setEditingId(opt.id)
        setEditDraft({
          points: opt.points, idealPortions: opt.idealPortions ?? 1,
          kcal: opt.kcal ?? null, protein: opt.protein ?? null,
          carbs: opt.carbs ?? null, fat: opt.fat ?? null,
          isDrink: isDrinkFood(opt), mlPerPortion: opt.mlPerPortion ?? null,
        })
      }
      const cancelEdit = () => { setEditingId(null); setEditDraft(null) }
      const commitEdit = (id) => {
        setCustomOptions(prev => prev.map(o => {
          if (o.id !== id) return o
          const { isDrink, mlPerPortion, ...rest } = editDraft
          const next = { ...o, ...rest }
          // Only a real change to the drink fields makes this the user's own tag
          const changed = isDrink !== isDrinkFood(o) || (isDrink && clampMl(mlPerPortion) !== (o.mlPerPortion ?? null))
          return changed ? applyDrinkTag(next, { isDrink, mlPerPortion }, 'user') : next
        }))
        setEditingId(null); setEditDraft(null)
      }

      return (
        <div className="flex flex-col h-full">
          <DetailHeader title="Custom foods" onBack={back} />
          <div className="overflow-y-auto flex-1 px-4 py-4 space-y-3">
            {/* Add new */}
            <div className="card space-y-3">
              <p className="section-label">Add new food</p>
              <input className="input" placeholder="Food name (e.g. Boiled eggs, Fried snack…)"
                value={newOption.label} onChange={e => setNewOption(o => ({ ...o, label: e.target.value }))}
                onKeyDown={e => e.key === 'Enter' && addCustomOption()} />
              {newOption.label.trim() && (
                <button onClick={startAskAI}
                  className="btn-ghost w-full text-brand-light">
                  <Sparkles size={14} />
                  Ask AI to fill details
                </button>
              )}
              <div className="flex gap-2">
                {[['good', 'Good', 'bg-success'], ['bad', 'Bad', 'bg-danger']].map(([cat, lbl, bg]) => (
                  <button key={cat} onClick={() => setNewOption(o => ({ ...o, category: cat }))}
                    className={`flex-1 py-2 rounded-xl text-sm font-semibold border-2 transition-all ${newOption.category === cat ? `${bg} text-onbrand border-transparent` : 'border-surface-border text-text-muted bg-surface-elevated'}`}>
                    {lbl}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="section-label mb-1">Pts per portion</p>
                  <div className="flex items-center gap-1">
                    <button onClick={() => setNewOption(o => ({ ...o, points: Math.max(1, o.points - 1) }))} className="w-8 h-8 rounded-xl border border-surface-border bg-surface-elevated flex items-center justify-center"><Minus size={12} /></button>
                    <span className="flex-1 text-center text-sm font-semibold tabular-nums text-text-primary">{newOption.points}</span>
                    <button onClick={() => setNewOption(o => ({ ...o, points: Math.min(20, o.points + 1) }))} className="w-8 h-8 rounded-xl border border-surface-border bg-surface-elevated flex items-center justify-center"><Plus size={12} /></button>
                  </div>
                </div>
                {newOption.category === 'good' && (
                  <div>
                    <p className="section-label mb-1">Ideal portions</p>
                    <div className="flex items-center gap-1">
                      <button onClick={() => setNewOption(o => ({ ...o, idealPortions: Math.max(0.5, Math.round((o.idealPortions - 0.5)*2)/2) }))} className="w-8 h-8 rounded-xl border border-surface-border bg-surface-elevated flex items-center justify-center"><Minus size={12} /></button>
                      <span className="flex-1 text-center text-sm font-semibold tabular-nums text-text-primary">{newOption.idealPortions ?? 1}</span>
                      <button onClick={() => setNewOption(o => ({ ...o, idealPortions: Math.min(10, Math.round((o.idealPortions + 0.5)*2)/2) }))} className="w-8 h-8 rounded-xl border border-surface-border bg-surface-elevated flex items-center justify-center"><Plus size={12} /></button>
                    </div>
                  </div>
                )}
              </div>
              <div>
                <p className="section-label mb-1.5">Nutrition per portion (optional)</p>
                <div className="grid grid-cols-4 gap-2">
                  {NUTRITION_FIELDS.map(({ key, label }) => (
                    <div key={key}>
                      <input type="number" min="0" className="input text-center tabular-nums px-1"
                        placeholder="—"
                        value={newOption[key] ?? ''}
                        onChange={e => setNewOption(o => ({ ...o, [key]: e.target.value === '' ? null : Number(e.target.value) }))} />
                      <p className="text-xs text-text-muted text-center mt-0.5">{label}</p>
                    </div>
                  ))}
                </div>
              </div>
              <DrinkFields isDrink={newDrink.isDrink} ml={newDrink.mlPerPortion}
                onToggle={on => setNewDrink(on)}
                onMl={ml => setNewOption(o => ({ ...o, isDrink: true, mlPerPortion: ml, drinkTagBy: 'user' }))} />
              <button onClick={addCustomOption} className="btn-primary w-full"><Plus size={14} />Add Food</button>
            </div>

            {/* Nutrition coverage + bulk fill */}
            {activeFoods.length > 0 && (
              <div className="card space-y-3">
                <div className="flex items-center gap-2">
                  <Flame size={18} className="text-text-secondary" />
                  <p className="t-heading flex-1">Nutrition data</p>
                  <span className="text-xs font-semibold tabular-nums text-text-primary">
                    {activeFoods.length - missingNutrition.length} / {activeFoods.length}
                  </span>
                </div>
                <div className="progress-track">
                  <div className="progress-fill bg-brand" style={{
                    width: `${((activeFoods.length - missingNutrition.length) / activeFoods.length) * 100}%`,
                  }} />
                </div>
                <p className="text-xs text-text-muted">
                  {missingNutrition.length === 0
                    ? 'Every food has calorie data — calorie scoring is active.'
                    : `${missingNutrition.length} food${missingNutrition.length !== 1 ? 's' : ''} still need calories. Days scored only once most of what you log has data.`}
                </p>
                {missingNutrition.length > 0 && (
                  <button onClick={startBulkAI} disabled={bulkAiLoading}
                    className="btn-ghost w-full text-brand-light">
                    {bulkAiLoading
                      ? <><RefreshCw size={14} className="animate-spin" /> Analyzing {bulkAiProgress?.done ?? 0}/{bulkAiProgress?.total ?? missingNutrition.length}…</>
                      : <><Sparkles size={14} /> Fill all {missingNutrition.length} with AI</>}
                  </button>
                )}
              </div>
            )}

            {/* Drinks among the foods */}
            {customOptions.length > 0 && (
              <div className="card space-y-2">
                <div className="flex items-center gap-2">
                  <GlassWater size={18} className="text-text-secondary" />
                  <p className="t-heading flex-1">Drinks</p>
                  <span className="text-xs font-semibold tabular-nums text-text-primary">{drinkFoods.length} tagged</span>
                </div>
                <p className="text-xs text-text-muted leading-relaxed">
                  A food tagged as a drink counts toward your daily drinks when you log it in a meal, so you never log it twice.
                  {drinkFoods.length > 0 && ` Tagged now: ${drinkFoods.slice(0, 6).map(f => f.label).join(', ')}${drinkFoods.length > 6 ? ` and ${drinkFoods.length - 6} more` : ''}.`}
                  {' '}Edit a food to change its tag or its mL per portion.
                </p>
                {hasLlmKey(aiConfig) && untaggedByYou.length > 0 && (
                  <button onClick={tagDrinksWithAI} disabled={!!drinkTagging} className="btn-ghost w-full text-brand-light">
                    {drinkTagging
                      ? <><RefreshCw size={14} className="animate-spin" /> Checking {drinkTagging.done}/{drinkTagging.total}…</>
                      : <><Sparkles size={14} /> Check {untaggedByYou.length} food{untaggedByYou.length !== 1 ? 's' : ''} with AI</>}
                  </button>
                )}
              </div>
            )}

            {/* Active foods */}
            <div className="flex items-baseline justify-between pt-2">
              <h2 className="t-heading">Your foods</h2>
              <span className="text-sm text-text-muted">{activeFoods.length}</span>
            </div>
            {activeFoods.length === 0 ? (
              <p className="text-sm text-text-secondary py-2">
                {customOptions.length === 0 ? 'No foods added yet.' : 'Nothing logged in the last week. Your foods are in the archive below.'}
              </p>
            ) : (
              <div className="card space-y-0 divide-y divide-surface-border">
                {activeFoods.map(opt => {
                  const isEditing = editingId === opt.id
                  return (
                    <div key={opt.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                      <div className="flex items-center gap-2">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${opt.category === 'good' ? 'bg-success' : 'bg-danger'}`} />
                        <span className="text-sm text-text-primary flex-1 min-w-0 truncate">{opt.label}</span>
                        <span className={`text-xs font-semibold shrink-0 ${opt.category === 'good' ? 'text-success' : 'text-danger'}`}>
                          {opt.category === 'good' ? '+' : '-'}{isEditing ? editDraft.points : opt.points} pts
                        </span>
                        {!isEditing && (
                          <button onClick={() => startEdit(opt)}
                            className="w-7 h-7 rounded-lg border border-surface-border bg-surface-elevated text-text-muted flex items-center justify-center shrink-0">
                            <Pencil size={11} />
                          </button>
                        )}
                        {isEditing && (
                          <button onClick={() => commitEdit(opt.id)}
                            className="w-7 h-7 rounded-lg bg-success/20 border border-success/40 text-success flex items-center justify-center shrink-0">
                            <Check size={11} />
                          </button>
                        )}
                        <button onClick={() => isEditing ? cancelEdit() : removeCustomOption(opt.id)}
                          className="w-7 h-7 rounded-lg border border-surface-border bg-surface-elevated text-text-muted flex items-center justify-center shrink-0">
                          {isEditing ? <X size={11} /> : <Trash2 size={11} />}
                        </button>
                      </div>
                      {isEditing && (
                        <div className="grid grid-cols-2 gap-3 pl-5">
                          <div>
                            <p className="section-label mb-1">Pts per portion</p>
                            <div className="flex items-center gap-1">
                              <button onClick={() => setEditDraft(d => ({ ...d, points: Math.max(0, Math.round((d.points - 0.5)*2)/2) }))}
                                className="w-7 h-7 rounded-lg border border-surface-border bg-surface-elevated flex items-center justify-center"><Minus size={11} /></button>
                              <span className="flex-1 text-center text-sm font-semibold tabular-nums text-text-primary">{editDraft.points}</span>
                              <button onClick={() => setEditDraft(d => ({ ...d, points: Math.min(20, Math.round((d.points + 0.5)*2)/2) }))}
                                className="w-7 h-7 rounded-lg border border-surface-border bg-surface-elevated flex items-center justify-center"><Plus size={11} /></button>
                            </div>
                          </div>
                          <div>
                            <p className="section-label mb-1">Ideal portions</p>
                            <div className="flex items-center gap-1">
                              <button onClick={() => setEditDraft(d => ({ ...d, idealPortions: Math.max(0.5, Math.round((d.idealPortions - 0.5)*2)/2) }))}
                                className="w-7 h-7 rounded-lg border border-surface-border bg-surface-elevated flex items-center justify-center"><Minus size={11} /></button>
                              <span className="flex-1 text-center text-sm font-semibold tabular-nums text-text-primary">{editDraft.idealPortions}</span>
                              <button onClick={() => setEditDraft(d => ({ ...d, idealPortions: Math.min(10, Math.round((d.idealPortions + 0.5)*2)/2) }))}
                                className="w-7 h-7 rounded-lg border border-surface-border bg-surface-elevated flex items-center justify-center"><Plus size={11} /></button>
                            </div>
                          </div>
                        </div>
                      )}
                      {isEditing && (
                        <div className="pl-5">
                          <p className="section-label mb-1">Nutrition per portion</p>
                          <div className="grid grid-cols-4 gap-2">
                            {NUTRITION_FIELDS.map(({ key, label }) => (
                              <div key={key}>
                                <input type="number" min="0" className="input text-center tabular-nums px-1 py-1.5"
                                  placeholder="—"
                                  value={editDraft[key] ?? ''}
                                  onChange={e => setEditDraft(d => ({ ...d, [key]: e.target.value === '' ? null : Number(e.target.value) }))} />
                                <p className="text-xs text-text-muted text-center mt-0.5">{label}</p>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                      {isEditing && (
                        <div className="pl-5">
                          <DrinkFields isDrink={!!editDraft.isDrink} ml={editDraft.mlPerPortion}
                            onToggle={on => setEditDraft(d => ({ ...d, isDrink: on, mlPerPortion: on ? (d.mlPerPortion ?? ruleTag(opt.label).mlPerPortion ?? 200) : null }))}
                            onMl={ml => setEditDraft(d => ({ ...d, mlPerPortion: ml }))} />
                        </div>
                      )}
                      {!isEditing && (
                        <p className="text-xs text-text-muted pl-5">
                          {opt.idealPortions ? `ideal: ${opt.idealPortions} portion${opt.idealPortions !== 1 ? 's' : ''}` : ''}
                          {opt.idealPortions ? ' · ' : ''}
                          {hasNutrition(opt)
                            ? `${opt.kcal} kcal · P${opt.protein ?? 0} C${opt.carbs ?? 0} F${opt.fat ?? 0}`
                            : <span className="text-warning">no calorie data</span>}
                          {isDrinkFood(opt) && <span className="text-text-secondary"> · <GlassWater size={12} className="inline -mt-0.5" /> {opt.mlPerPortion} mL</span>}
                        </p>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Archive — foods idle for more than a week. Restore brings one back. */}
            {archivedFoods.length > 0 && (
              <section className="pt-2">
                <button onClick={() => setArchiveOpen(o => !o)} className="w-full flex items-center gap-2.5 h-11 text-left" aria-expanded={archiveOpen}>
                  <Archive size={18} className="text-text-secondary shrink-0" />
                  <h2 className="t-heading flex-1">Archive</h2>
                  <span className="text-sm text-text-muted">{archivedFoods.length}</span>
                  <ChevronDown size={18} className={`text-text-muted transition-transform ${archiveOpen ? 'rotate-180' : ''}`} />
                </button>
                <p className="text-sm text-text-secondary">
                  Foods you have not logged for more than {ARCHIVE_AFTER_DAYS} days move here to keep the list short.
                  Nothing is deleted: they still appear when you search in Add Meal, and logging one brings it back.
                </p>
                {archiveOpen && (
                  <div className="group-list mt-2">
                    {archivedFoods.map(({ food, status }) => (
                      <div key={food.id} className="flex items-center gap-3 py-2.5">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${food.category === 'good' ? 'bg-success' : 'bg-danger'}`} />
                        <div className="flex-1 min-w-0">
                          <p className="text-base text-text-primary truncate">{food.label}</p>
                          <p className="text-sm text-text-secondary">
                            {status.lastUsed ? `Last logged ${format(new Date(status.lastUsed + 'T00:00:00'), 'd MMM yyyy')}` : 'Never logged'}
                          </p>
                        </div>
                        <button onClick={() => restoreFood(food.id)} aria-label={`Restore ${food.label}`}
                          className="flex items-center gap-1.5 text-sm font-semibold text-brand-light py-2 pl-2 shrink-0 active:opacity-70">
                          <ArchiveRestore size={16} />Restore
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

          </div>
          <SaveBtn />
        </div>
      )
    }

    if (activeSection === 'reminders') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Reminders" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
          {!Capacitor.isNativePlatform() && (
            <p className="text-xs text-warning bg-warning/10 rounded-xl px-3 py-2">Notifications only work on the Android app.</p>
          )}

          <div>
            <p className="section-label">How much should the app remind you?</p>
            <div className="space-y-2">
              {NOTIFICATION_MODES.map(m => (
                <button key={m.id} onClick={() => setNotificationMode(m.id)}
                  className={`w-full text-left px-3.5 py-3 rounded-xl border-2 transition-all ${
                    notificationMode === m.id ? 'border-brand bg-brand/10' : 'border-surface-border bg-surface-elevated'
                  }`}>
                  <p className="text-sm font-semibold text-text-primary">{m.label}</p>
                  <p className="text-xs text-text-muted mt-0.5">{m.desc}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="card space-y-4">
            <p className="section-label">Times</p>
            <div className="grid grid-cols-2 gap-3">
              <UsualTime label="Bedtime" value={bedTime} onChange={setBedTime} usual={usualTimes.bed} fallback={DEFAULT_TIMES.bed} note="30 min ahead" />
              {notificationMode !== 'quiet' && (
                <UsualTime label="Dinner" value={dinnerReminderTime} onChange={setDinnerReminderTime} usual={usualTimes.dinner} fallback={DEFAULT_TIMES.dinner} />
              )}
              {notificationMode === 'coach' && (
                <>
                  <UsualTime label="Wake up" value={wakeTime} onChange={setWakeTime} usual={usualTimes.wake} fallback={DEFAULT_TIMES.wake} />
                  <div><label className="text-xs font-semibold text-text-secondary block mb-1.5">Lunch</label><input type="time" className="input" value={lunchReminderTime} onChange={e => setLunchReminderTime(e.target.value)} /></div>
                  <div><label className="text-xs font-semibold text-text-secondary block mb-1.5">Log your day</label><input type="time" className="input" value={eveningLogTime} onChange={e => setEveningLogTime(e.target.value)} /></div>
                </>
              )}
            </div>
            <p className="text-xs text-text-muted">A time that follows your usual moves with you. Set one only if you want it fixed.</p>
          </div>

          <p className="text-xs text-text-muted">
            Nothing is sent once the job is done. Nudges keep at least two hours apart and stay quiet between your bedtime and wake-up time.
          </p>

          <NudgeSettings hasKey={hasLlmKey(aiConfig)} onOpenAi={() => setActiveSection('ai_provider')} />
        </div>
        <SaveBtn />
      </div>
    )

    if (activeSection === 'exercises') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Your exercises" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4">
          <ExerciseSettings />
        </div>
      </div>
    )

    if (activeSection === 'widgets') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Widgets" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-4">
          <WidgetSettings />
        </div>
      </div>
    )

    if (activeSection === 'export') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Export & backup" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-6 space-y-4">
          <div className="card space-y-3">
            <p className="section-label">Export data</p>
            <p className="text-xs text-text-muted">Save all your health logs — scores, diet, workout, and sleep.</p>
            <p className="text-xs text-text-muted leading-relaxed">The JSON backup is how to keep your data safe or move it to a new phone. Android's automatic cloud backup does not include this app's data, so nothing is copied to your Google account behind your back.</p>
            <button onClick={handleExport} disabled={exporting} className="btn-ghost w-full py-4 rounded-2xl">
              <Download size={15} />{exporting ? 'Exporting…' : 'Export as Excel (.xlsx)'}
            </button>
            <button onClick={handleJsonExport} disabled={exporting} className="btn-ghost w-full py-4 rounded-2xl">
              <Download size={15} />{exporting ? 'Exporting…' : 'Export full JSON backup'}
            </button>
          </div>
          <div className="card space-y-3">
            <p className="section-label">Import data</p>
            <p className="text-xs text-text-muted leading-relaxed">Restore a JSON backup to transfer all data to this device. Existing entries for the same date will be overwritten.</p>
            <p className="text-xs text-text-muted leading-relaxed">Backups do not contain your AI keys, so the file is safe to keep. Keys already on this phone are kept when you restore; enter them again on a new phone.</p>
            <button onClick={() => importFileRef.current?.click()} disabled={importing} className="btn-ghost w-full py-4 rounded-2xl">
              <Upload size={15} />{importing ? 'Importing…' : 'Import JSON backup'}
            </button>
            <input ref={importFileRef} type="file" accept=".json" className="hidden" onChange={handleJsonImport} />
          </div>
        </div>
      </div>
    )

    if (activeSection === 'tutorial') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="How scoring works" onBack={back} />
        <div className="flex-1 flex flex-col min-h-0">
          <TutorialSlides onDone={back} doneLabel="Back to Settings" />
        </div>
      </div>
    )

    if (activeSection === 'reset_onboarding') return (
      <div className="flex flex-col h-full">
        <DetailHeader title="Replay setup" onBack={back} />
        <div className="overflow-y-auto flex-1 px-4 py-6 space-y-4">
          <p className="text-sm text-text-muted leading-relaxed">
            This will clear your onboarding data and show the setup flow on next app launch — letting you re-select your goals, activity level, and primary struggle.
          </p>
          <p className="text-xs text-warning bg-warning/10 rounded-xl px-3 py-2">
            Your existing logs and scores are not affected — only the scoring personalisation weights will be recalculated when you complete setup again.
          </p>
          <button
            onClick={async () => {
              try {
                await saveConfig({ key: 'onboarding_complete', value: 'false' })
                toast.success('Onboarding reset — reopen the app to run setup')
              } catch { toast.error('Failed to reset') }
            }}
            className="btn-ghost w-full py-4 rounded-2xl border-danger/40 text-danger">
            <RefreshCw size={15} />Reset onboarding
          </button>
        </div>
      </div>
    )

    if (activeSection === 'dev_tools') {
      const devBack = () => { setDevUnlocked(false); setDevLoaded(false); setDevPin(''); setDevPinErr(false); back() }

      const checkPin = () => {
        if (devPin === String.fromCharCode(55,51,53,54,48,54,54,54,55,56)) {
          setDevUnlocked(true); setDevPin(''); setDevPinErr(false)
        } else { setDevPinErr(true); setDevPin('') }
      }

      if (!devUnlocked) return (
        <div className="flex flex-col h-full">
          <DetailHeader title="Developer Tools" onBack={devBack} />
          <div className="flex-1 flex flex-col items-center justify-center px-8 space-y-5">
            <div className="w-16 h-16 rounded-full flex items-center justify-center bg-surface-elevated">
              <Lock size={26} className="text-text-muted" />
            </div>
            <div className="text-center space-y-1">
              <p className="text-base font-semibold text-text-primary">Restricted Access</p>
              <p className="text-xs text-text-muted">Enter the developer password to continue</p>
            </div>
            <input
              type="password"
              className={`input text-center text-xl tracking-[0.4em] w-full ${devPinErr ? 'border-danger/60' : ''}`}
              placeholder="••••••••••"
              value={devPin}
              onChange={e => { setDevPin(e.target.value); setDevPinErr(false) }}
              onKeyDown={e => e.key === 'Enter' && checkPin()}
              autoFocus
            />
            {devPinErr && <p className="text-xs text-danger">Incorrect password</p>}
            <button onClick={checkPin} className="btn-primary w-full py-4 rounded-2xl">
              <Lock size={14} /> Unlock
            </button>
          </div>
        </div>
      )

      const loadData = async () => {
        const [sl, wo, sc] = await Promise.all([
          db.sleep_logs.get({ date: devDate }),
          db.workout_logs.get({ date: devDate }),
          db.daily_scores.get({ date: devDate }),
        ])
        setDevSleep(sl ? { ...sl } : null)
        setDevWorkout(wo ? { ...wo } : null)
        setDevScore(sc ? { ...sc } : null)
        setDevLoaded(true)
      }

      const saveAndRecompute = async () => {
        setDevSaving(true)
        try {
          if (devSleep) {
            const ex = await db.sleep_logs.get({ date: devDate })
            const now = new Date().toISOString()
            if (ex) await db.sleep_logs.update(ex.id, { ...devSleep, updated_at: now })
            else    await db.sleep_logs.add({ ...devSleep, date: devDate, created_at: now })
          }
          if (devWorkout) {
            const ex = await db.workout_logs.get({ date: devDate })
            const now = new Date().toISOString()
            if (ex) await db.workout_logs.update(ex.id, { ...devWorkout, updated_at: now })
            else    await db.workout_logs.add({ ...devWorkout, date: devDate, created_at: now })
          }
          const fresh = await getScoreForDate(devDate)
          setDevScore(fresh)
          toast.success('Saved & recomputed')
        } catch (e) { toast.error('Failed: ' + (e.message || 'unknown')) }
        finally { setDevSaving(false) }
      }

      const overrideScore = async () => {
        if (!devScore) return
        setDevSaving(true)
        try {
          const total = Math.round((devScore.diet_score || 0) + (devScore.workout_score || 0) + (devScore.sleep_score || 0) + (devScore.bonus_points || 0))
          const payload = { ...devScore, date: devDate, total_score: total, computed_at: new Date().toISOString() }
          const ex = await db.daily_scores.get({ date: devDate })
          if (ex) await db.daily_scores.update(ex.id, payload)
          else    await db.daily_scores.add(payload)
          setDevScore({ ...payload })
          toast.success('Score overridden directly')
        } catch (e) { toast.error('Failed: ' + (e.message || 'unknown')) }
        finally { setDevSaving(false) }
      }

      return (
        <div className="flex flex-col h-full">
          <DetailHeader title="Developer Tools" onBack={devBack} />
          <div className="overflow-y-auto flex-1 px-4 py-4 space-y-4">
            <NudgeDeveloperStats />

            {/* Date picker */}
            <div className="card space-y-3">
              <p className="section-label">Select date to inspect</p>
              <div className="flex gap-2">
                <input type="date" className="input flex-1" value={devDate}
                  max={format(new Date(), 'yyyy-MM-dd')}
                  onChange={e => { setDevDate(e.target.value); setDevLoaded(false) }} />
                <button onClick={loadData} className="btn-primary px-5 shrink-0">Load</button>
              </div>
            </div>

            {devLoaded && (<>

              {/* Sleep editor */}
              <div className="card space-y-3">
                <div className="flex items-center justify-between">
                  <p className="section-label">Sleep log</p>
                  {!devSleep && <span className="text-xs text-danger">no record</span>}
                  {devSleep && <span className="text-xs text-success">loaded</span>}
                </div>
                {!devSleep ? (
                  <button onClick={() => setDevSleep({ date: devDate, sleep_time: '23:00', wake_time: '07:00', sleep_hours: 8, screen_time_hours: 0 })}
                    className="btn-ghost w-full text-sm"><Plus size={13} />Create sleep record</button>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="section-label block mb-1.5">Sleep time</label>
                        <input type="time" className="input" value={devSleep.sleep_time || ''}
                          onChange={e => setDevSleep(s => ({ ...s, sleep_time: e.target.value }))} />
                      </div>
                      <div>
                        <label className="section-label block mb-1.5">Wake time</label>
                        <input type="time" className="input" value={devSleep.wake_time || ''}
                          onChange={e => setDevSleep(s => ({ ...s, wake_time: e.target.value }))} />
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="section-label block mb-1.5">Hours slept</label>
                        <input type="number" step="0.5" min="0" max="16" className="input text-center tabular-nums"
                          value={devSleep.sleep_hours ?? 0}
                          onChange={e => setDevSleep(s => ({ ...s, sleep_hours: Number(e.target.value) }))} />
                      </div>
                      <div>
                        <label className="section-label block mb-1.5">Screen hrs</label>
                        <input type="number" step="0.5" min="0" max="8" className="input text-center tabular-nums"
                          value={devSleep.screen_time_hours ?? 0}
                          onChange={e => setDevSleep(s => ({ ...s, screen_time_hours: Number(e.target.value) }))} />
                      </div>
                    </div>
                    <button onClick={() => setDevSleep(null)}
                      className="flex items-center gap-1 text-xs text-danger opacity-60">
                      <Trash2 size={11} />Remove record
                    </button>
                  </div>
                )}
              </div>

              {/* Workout editor */}
              <div className="card space-y-3">
                <div className="flex items-center justify-between">
                  <p className="section-label">Workout log</p>
                  {!devWorkout && <span className="text-xs text-danger">no record</span>}
                  {devWorkout && <span className="text-xs text-success">loaded</span>}
                </div>
                {!devWorkout ? (
                  <button onClick={() => setDevWorkout({ date: devDate, steps: 0, post_dinner_walk: false, post_dinner_walk_minutes: 0, exercise_done: false, exercise_type: '', exercise_duration_minutes: 0 })}
                    className="btn-ghost w-full text-sm"><Plus size={13} />Create workout record</button>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label className="section-label block mb-1.5">Steps</label>
                      <input type="number" step="100" min="0" max="100000" className="input text-center tabular-nums"
                        value={devWorkout.steps ?? 0}
                        onChange={e => setDevWorkout(w => ({ ...w, steps: Number(e.target.value) }))} />
                    </div>
                    <div className="flex gap-2">
                      <button onClick={() => setDevWorkout(w => ({ ...w, post_dinner_walk: !w.post_dinner_walk }))}
                        className={`flex-1 py-2.5 rounded-xl text-xs font-semibold border-2 transition-all ${devWorkout.post_dinner_walk ? 'bg-success/15 border-success/40 text-success' : 'border-surface-border text-text-muted'}`}>
                        Post-walk: {devWorkout.post_dinner_walk ? 'Yes' : 'No'}
                      </button>
                      <button onClick={() => setDevWorkout(w => ({ ...w, exercise_done: !w.exercise_done }))}
                        className={`flex-1 py-2.5 rounded-xl text-xs font-semibold border-2 transition-all ${devWorkout.exercise_done ? 'bg-success/15 border-success/40 text-success' : 'border-surface-border text-text-muted'}`}>
                        Exercise: {devWorkout.exercise_done ? 'Done' : 'No'}
                      </button>
                    </div>
                    <button onClick={() => setDevWorkout(null)}
                      className="flex items-center gap-1 text-xs text-danger opacity-60">
                      <Trash2 size={11} />Remove record
                    </button>
                  </div>
                )}
              </div>

              {/* Save & recompute */}
              <button onClick={saveAndRecompute} disabled={devSaving}
                className="btn-primary w-full py-4 rounded-2xl text-sm font-semibold">
                <RefreshCw size={14} />{devSaving ? 'Processing…' : 'Save data & recompute score'}
              </button>

              {/* Score override */}
              <div className="card space-y-3">
                <div className="flex items-center justify-between">
                  <p className="section-label">Score override</p>
                  {devScore && (
                    <span className="text-xs font-bold text-text-primary tabular-nums">
                      total: {Math.round((devScore.diet_score||0)+(devScore.workout_score||0)+(devScore.sleep_score||0)+(devScore.bonus_points||0))}
                    </span>
                  )}
                  {!devScore && <span className="text-xs text-danger">no record</span>}
                </div>
                {!devScore ? (
                  <button onClick={() => setDevScore({ date: devDate, diet_score: 0, workout_score: 0, sleep_score: 0, bonus_points: 0, total_score: 0 })}
                    className="btn-ghost w-full text-sm"><Plus size={13} />Create score record</button>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      {[
                        { key: 'diet_score',    label: 'Diet',    max: 50 },
                        { key: 'workout_score', label: 'Workout', max: 50 },
                        { key: 'sleep_score',   label: 'Sleep',   max: 40 },
                        { key: 'bonus_points',  label: 'Bonus',   max: 20 },
                      ].map(({ key, label, max }) => (
                        <div key={key}>
                          <label className="section-label block mb-1.5">{label}</label>
                          <input type="number" step="0.5" min="0" max={max} className="input text-center tabular-nums"
                            value={devScore[key] ?? 0}
                            onChange={e => setDevScore(s => ({ ...s, [key]: Number(e.target.value) }))} />
                        </div>
                      ))}
                    </div>
                    <button onClick={overrideScore} disabled={devSaving}
                      className="btn-ghost w-full text-warning">
                      <Pencil size={13} />{devSaving ? 'Saving…' : 'Write score directly (bypass recompute)'}
                    </button>
                  </div>
                )}
              </div>

            </>)}
          </div>
        </div>
      )
    }

    return null
  }

  // ── Main menu ─────────────────────────────────────────────────────────────
  return (
    <div className="min-h-screen bg-surface-base pb-nav animate-fade-in flex flex-col" style={{ position: 'relative' }}>
      {activeSection ? (
        <div className="flex flex-col flex-1 h-screen">
          {renderDetail()}
        </div>
      ) : (
        <>
          {/* Header */}
          <div className="page-header">
            <button onClick={goBack} aria-label="Back to Profile" className="icon-btn">
              <ArrowLeft size={18} />
            </button>
            <h1 className="t-title flex-1">Settings</h1>
          </div>

          {/* Menu, in four groups — plain lists, no boxes */}
          <div className="max-w-lg mx-auto w-full px-4 pb-6 space-y-6">
            {MENU_GROUPS.map(group => (
              <section key={group.title}>
                <h2 className="section-label">{group.title}</h2>
                <div className="group-list">
                  {group.items.map(({ key, Icon, label, desc }) => (
                    <button key={key} onClick={() => setActiveSection(key)}
                      className="list-row w-full text-left active:opacity-70">
                      <Icon size={20} strokeWidth={1.75} className="text-text-secondary shrink-0" />
                      <span className="flex-1 min-w-0">
                        <span className="block text-base text-text-primary">{label}</span>
                        <span className="block text-sm text-text-secondary truncate">{desc}</span>
                      </span>
                      <ChevronRight size={18} className="text-text-muted shrink-0" />
                    </button>
                  ))}
                </div>
              </section>
            ))}

            {/* About */}
            <div className="text-center pt-2 space-y-2">
              <button onClick={() => setActiveSection('reset_onboarding')} className="text-sm font-semibold text-brand-light py-1">
                Replay setup
              </button>
              <p onClick={tapVersion} className="text-sm text-text-muted select-none">
                Health Quest v{APP_VERSION}
              </p>
            </div>
          </div>
        </>
      )}

      {/* ── Ask AI overlay ──────────────────────────────────────────────── */}
      {aiMode && (
        <div className="fixed inset-0 z-[90] flex flex-col">
          <div className="absolute inset-0 bg-black/60" onClick={resetAI} />
          <div className="absolute bottom-0 left-0 right-0 bg-surface-card rounded-t-xl max-h-[88vh] flex flex-col">
            {/* drag handle */}
            <div className="flex justify-center pt-3 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-surface-border" />
            </div>
            {/* header */}
            <div className="flex items-center gap-3 px-5 py-3 border-b border-surface-border shrink-0">
              <Sparkles size={20} className="text-text-secondary shrink-0" />
              <div className="flex-1">
                <h2 className="text-sm font-semibold text-text-primary">Let AI do this for you</h2>
                {newOption.label && <p className="text-xs text-text-muted truncate">{newOption.label}</p>}
              </div>
              <button onClick={resetAI} className="p-1.5 rounded-lg text-text-muted"><X size={16} /></button>
            </div>

            <div className="overflow-y-auto flex-1 px-5 py-5 space-y-4">

              {/* ── Step: copy prompt ── */}
              {aiMode === 'prompt' && <>
                <p className="text-sm text-text-secondary leading-relaxed">
                  We'll generate the details for this food. Just copy the prompt below, paste it into ChatGPT, and bring the answer back.
                </p>

                {/* How to use */}
                <button onClick={() => setAiShowHowTo(h => !h)}
                  className="flex items-center gap-2 text-xs text-text-muted">
                  <ChevronDown size={13} className={`transition-transform ${aiShowHowTo ? 'rotate-180' : ''}`} />
                  How to use (10 sec)
                </button>
                {aiShowHowTo && (
                  <div className="bg-surface-elevated rounded-2xl px-4 py-3 space-y-2 text-xs text-text-secondary">
                    <p>1. Tap <strong className="text-text-primary">Copy Prompt</strong> below</p>
                    <p>2. Open ChatGPT (or any AI), paste and send</p>
                    <p>3. Copy the AI reply, come back and tap <strong className="text-text-primary">I have the reply</strong></p>
                  </div>
                )}

                {/* Prompt preview */}
                <div className="bg-surface-elevated rounded-2xl p-3 max-h-36 overflow-y-auto">
                  <pre className="text-xs text-text-muted whitespace-pre-wrap font-mono leading-relaxed">
                    {generatePrompt(newOption.label || 'this food')}
                  </pre>
                </div>

                <button onClick={handleCopyPrompt}
                  className="btn-primary w-full py-4">
                  {aiCopied ? <><Check size={15} /> Copied!</> : <><Copy size={15} /> Copy Prompt</>}
                </button>
                <button onClick={() => setAiMode('paste')}
                  className="btn-ghost w-full py-3 rounded-2xl text-sm font-medium text-text-secondary">
                  I have the reply →
                </button>
              </>}

              {/* ── Step: paste response ── */}
              {aiMode === 'paste' && <>
                <p className="text-sm text-text-secondary">Copy the full reply from ChatGPT and paste it here.</p>
                <textarea
                  className="input resize-none w-full" rows={8}
                  placeholder="Paste what ChatGPT gave you…"
                  value={aiPasteText}
                  onChange={e => setAiPasteText(e.target.value)}
                  autoFocus
                />
                <button onClick={handleAnalyse}
                  className="btn-primary w-full py-4">
                  <Sparkles size={15} /> Analyse
                </button>
                <button onClick={() => setAiMode('prompt')}
                  className="btn-ghost w-full py-2 text-sm text-text-muted">← Back</button>
              </>}

              {/* ── Step: loading ── */}
              {aiMode === 'loading' && (
                <div className="flex flex-col items-center justify-center py-16 gap-4">
                  <div className="w-14 h-14 rounded-full flex items-center justify-center bg-surface-elevated">
                    <RefreshCw size={22} className="animate-spin text-brand-light" />
                  </div>
                  <p className="text-sm font-semibold text-text-primary">Understanding your food…</p>
                  <p className="text-xs text-text-muted">Just a moment</p>
                </div>
              )}

              {/* ── Step: result ── */}
              {aiMode === 'result' && aiResult && <>
                <div className="tile p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs text-text-muted mb-0.5">Auto-detected</p>
                      <p className="text-base font-semibold text-text-primary">{aiResult.name || newOption.label}</p>
                    </div>
                    <span className={`text-lg font-bold shrink-0 ${aiResult.category === 'good' ? 'text-success' : 'text-danger'}`}>
                      {aiResult.category === 'good' ? '+' : '-'}{aiResult.points} pts
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-xs text-text-muted">
                    <span>Ideal: {aiResult.idealPortions} portion{aiResult.idealPortions !== 1 ? 's' : ''}</span>
                    <span>·</span>
                    <span className={aiResult.category === 'good' ? 'text-success' : 'text-danger'}>
                      {aiResult.category === 'good' ? 'Balanced' : 'Occasional'}
                    </span>
                  </div>
                  {aiResult.kcal != null && (
                    <div className="flex items-center gap-3 text-xs pt-1 border-t border-surface-border">
                      <span className="font-semibold text-text-primary tabular-nums">{aiResult.kcal} kcal</span>
                      <span className="text-text-muted tabular-nums">
                        P{aiResult.protein ?? 0} · C{aiResult.carbs ?? 0} · F{aiResult.fat ?? 0}
                      </span>
                    </div>
                  )}
                  {aiResult.reason && (
                    <p className="text-xs text-text-muted italic">"{aiResult.reason}"</p>
                  )}
                </div>
                <button onClick={handleUseResult}
                  className="btn-primary w-full py-4">
                  <Check size={15} /> Use this
                </button>
                <button onClick={() => setAiMode('paste')}
                  className="btn-ghost w-full py-2 text-sm text-text-muted">← Try again</button>
              </>}

            </div>
          </div>
        </div>
      )}

      {/* ── Bulk nutrition fill sheet ─────────────────────────────────────── */}
      {bulkMode && (
        <div className="fixed inset-0 z-[90] flex flex-col">
          <div className="absolute inset-0 bg-black/60" onClick={() => setBulkMode(null)} />
          <div className="absolute bottom-0 left-0 right-0 bg-surface-card rounded-t-xl max-h-[88vh] flex flex-col">
            <div className="flex justify-center pt-3 pb-1 shrink-0">
              <div className="w-10 h-1 rounded-full bg-surface-border" />
            </div>
            <div className="flex items-center gap-3 px-5 py-3 border-b border-surface-border shrink-0">
              <Flame size={20} className="text-text-secondary shrink-0" />
              <div className="flex-1">
                <h2 className="text-sm font-semibold text-text-primary">Fill nutrition with AI</h2>
                <p className="text-xs text-text-muted">{missingNutrition.length} food{missingNutrition.length !== 1 ? 's' : ''} in one go</p>
              </div>
              <button onClick={() => setBulkMode(null)} className="p-1.5 rounded-lg text-text-muted"><X size={16} /></button>
            </div>

            <div className="overflow-y-auto flex-1 px-5 py-5 space-y-4">
              {bulkMode === 'prompt' && <>
                <p className="text-sm text-text-secondary leading-relaxed">
                  Copy this prompt into ChatGPT. It asks for calories and macros for every food
                  that's still missing them, one line each — then paste the whole reply back here.
                </p>
                <div className="bg-surface-elevated rounded-2xl p-3 max-h-48 overflow-y-auto">
                  <pre className="text-xs text-text-muted whitespace-pre-wrap font-mono leading-relaxed">
                    {generateBulkPrompt()}
                  </pre>
                </div>
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(generateBulkPrompt())
                      toast.success('Prompt copied')
                    } catch { toast.error('Could not copy — select the text above') }
                  }}
                  className="btn-primary w-full py-4">
                  <Copy size={15} /> Copy Prompt
                </button>
                <button onClick={() => setBulkMode('paste')}
                  className="btn-ghost w-full py-3 rounded-2xl text-sm font-medium text-text-secondary">
                  I have the reply →
                </button>
              </>}

              {bulkMode === 'paste' && <>
                <p className="text-sm text-text-secondary">
                  Paste the full reply. Anything that doesn't match a food name is skipped, so
                  a partial answer is fine — you can run this again for the rest.
                </p>
                <textarea
                  className="input resize-none w-full font-mono text-xs" rows={10}
                  placeholder={'Chapati | 120 | 3 | 18 | 3.7\nDal | 180 | 9 | 27 | 3'}
                  value={bulkText}
                  onChange={e => setBulkText(e.target.value)}
                  autoFocus
                />
                <button onClick={applyBulkNutrition}
                  className="btn-primary w-full py-4">
                  <Check size={15} /> Apply nutrition
                </button>
                <button onClick={() => setBulkMode('prompt')}
                  className="btn-ghost w-full py-2 text-sm text-text-muted">← Back</button>
              </>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
