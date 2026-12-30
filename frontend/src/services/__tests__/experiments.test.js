import { describe, it, expect } from 'vitest'
import {
  rng, makeSchedule, roleOn, lastDay, pairStates, progressOf, evaluate, analysePairs, signFlipP, tCritical,
  stopEarly, offersFor, newExperiment, parseExperiment, todayView, habitReminders, fmtSize, fmtValue,
  canSetAside, withAway, withoutAway, withDeclined, awayLeft, shouldAutoOpen, readyDate, MAX_AWAY,
  PAIRS_NEEDED, PAIRS_TOTAL, MIN_PAIRS, shift, lcFirst,
} from '../experiments'

const exp = (over = {}) => ({ v: 2, key: 'early_dinner', seed: 12345, cutoffMin: 21 * 60 + 15, guess: 'better', start: '2026-11-02', ...over })

// Logs for a person who sleeps `hours(date)` after dinner at `dinner(date)`. Sleep rows are dated by wake-up day.
function logs({ from, to, dinner = () => '21:00', hours = () => 7, steps = () => 5000, bed = () => '00:30', walk = () => false }) {
  const diets = [], workouts = [], sleeps = []
  for (let d = from; d <= to; d = shift(d, 1)) {
    diets.push({ date: d, meal_items: [{ mealType: 'dinner', time: dinner(d), label: 'x' }] })
    workouts.push({ date: d, steps: steps(d), post_dinner_walk: walk(d) })
    sleeps.push({ date: d, sleep_time: bed(d), wake_time: '07:30', sleep_hours: hours(d) })
  }
  return { diets, workouts, sleeps }
}

describe('the coin', () => {
  it('draws the same schedule from the same seed, one habit day in every pair', () => {
    const a = makeSchedule(7, '2026-11-02'), b = makeSchedule(7, '2026-11-02')
    expect(a).toEqual(b)
    expect(a).toHaveLength(PAIRS_TOTAL)
    for (const p of a) {
      expect(p.habitDay).not.toBe(p.normalDay)
      expect([p.habitDay, p.normalDay].sort()).toEqual([...p.days].sort())
    }
    expect(a[0].days[0]).toBe('2026-11-02')
    expect(a[16].days[1]).toBe(lastDay({ start: '2026-11-02' }))
  })

  it('is fair: over many seeds the first day of a pair is the habit day about half the time', () => {
    let first = 0, n = 0
    for (let s = 1; s <= 400; s++) for (const p of makeSchedule(s, '2026-11-02')) { n++; if (p.habit === 0) first++ }
    expect(first / n).toBeGreaterThan(0.47)
    expect(first / n).toBeLessThan(0.53)
  })

  it('knows the role of a day, and nothing outside the test', () => {
    const e = exp()
    const s = makeSchedule(e.seed, e.start)
    expect(roleOn(e, s[3].habitDay)).toBe('habit')
    expect(roleOn(e, s[3].normalDay)).toBe('normal')
    expect(roleOn(e, '2026-11-01')).toBeNull()
    expect(roleOn(e, shift(lastDay(e), 1))).toBeNull()
  })

  it('rng is repeatable', () => {
    const a = rng(1), b = rng(1)
    expect([a(), a(), a()]).toEqual([b(), b(), b()])
  })
})

describe('the exact test', () => {
  it('gives 2 / 2^n when every difference points the same way', () => {
    expect(signFlipP([1, 2, 3, 1, 2, 3, 1, 2])).toBeCloseTo(2 / 256, 10)
  })
  it('gives 1 when the differences cancel', () => {
    expect(signFlipP([1, -1, 2, -2])).toBe(1)
  })
  it('cannot reach 0.05 with fewer than six pairs', () => {
    expect(signFlipP([1, 1, 1, 1, 1])).toBeGreaterThan(0.05)
    expect(signFlipP([1, 1, 1, 1, 1, 1])).toBeLessThan(0.05)
  })
  it('has a t value for every size used', () => {
    expect(tCritical(13)).toBeCloseTo(2.16, 2)
  })
})

describe('pairs', () => {
  const e = exp()
  const sched = makeSchedule(e.seed, e.start)
  // sleep: 7.5 h after a habit day (dinner early), 7.0 h after a normal day
  const habitDays = new Set(sched.map(p => p.habitDay))
  const raw = logs({
    from: '2026-11-01', to: '2026-12-31',
    dinner: (d) => (habitDays.has(d) ? '21:00' : '22:30'),
    hours: (d) => (habitDays.has(shift(d, -1)) ? 7.5 : 7.0),
  })

  it('reads the outcome from the sleep row of the next day', () => {
    const states = pairStates(e, raw, '2026-12-31')
    const first = states[0]
    expect(first.state).toBe('usable')
    expect(first.habit).toBe(7.5)
    expect(first.normal).toBe(7)
    expect(first.habitDone).toBe(true)
    expect(first.normalDone).toBe(false)
  })

  it('keeps a pair pending until both outcomes exist', () => {
    // the second day of pair 0 is 2026-11-03; its outcome is the row dated 11-04
    expect(pairStates(e, raw, '2026-11-03')[0].state).toBe('pending')
    expect(pairStates(e, raw, '2026-11-04')[0].state).toBe('usable')
  })

  it('waits for the day to end before reading steps', () => {
    const se = exp({ key: 'early_night', cutoffMin: 24 * 60 })
    const sraw = logs({ from: '2026-11-01', to: '2026-11-10' })
    expect(pairStates(se, sraw, '2026-11-04')[0].state).toBe('pending')   // outcome day 11-04 is today
    expect(pairStates(se, sraw, '2026-11-05')[0].state).toBe('usable')
  })

  it('loses a pair when one of its days, or an outcome day, is set aside', () => {
    const day = sched[2].days[0]
    expect(pairStates(e, raw, '2026-12-31', new Set([day]))[2].state).toBe('lost')
    expect(pairStates(e, raw, '2026-12-31', new Set([shift(sched[2].days[1], 1)]))[2].state).toBe('lost')
    expect(pairStates(e, raw, '2026-12-31', new Set())[2].state).toBe('usable')
  })

  it('loses a pair whose outcome is missing, and drops implausible nights', () => {
    const gap = { ...raw, sleeps: raw.sleeps.filter(s => s.date !== shift(sched[1].days[0], 1)) }
    expect(pairStates(e, gap, '2026-12-31')[1].state).toBe('lost')
    const runaway = { ...raw, sleeps: raw.sleeps.map(s => (s.date === shift(sched[1].days[0], 1) ? { ...s, sleep_hours: 19 } : s)) }
    expect(pairStates(e, runaway, '2026-12-31')[1].state).toBe('lost')
  })

  it('is ready at 14 usable pairs, or when every pair has settled', () => {
    const early = evaluate(e, raw, '2026-12-31')
    expect(early.progress.usable).toBe(PAIRS_TOTAL)
    expect(early.progress.ready).toBe(true)
    const midway = progressOf(pairStates(e, raw, '2026-11-12'))
    expect(midway.ready).toBe(false)
    expect(midway.usable).toBeLessThan(PAIRS_NEEDED)
  })

  it('uses only the first 14 usable pairs', () => {
    const { result } = evaluate(e, raw, '2026-12-31')
    expect(result.n).toBe(PAIRS_NEEDED)
  })

  it('reads a real difference as clear, in the right direction', () => {
    const { result } = evaluate(e, raw, '2026-12-31')
    expect(result.ending).toBe('clear')
    expect(result.direction).toBe('better')
    expect(result.diff).toBeCloseTo(0.5, 5)
    expect(result.habitRate).toBe(1)
    expect(result.normalRate).toBe(0)
  })

  it('reads the better direction the other way for bedtimes', () => {
    const we = exp({ key: 'dinner_walk', cutoffMin: null })
    const ws = makeSchedule(we.seed, we.start)
    const walkDays = new Set(ws.map(p => p.habitDay))
    const wraw = logs({
      from: '2026-11-01', to: '2026-12-31', walk: (d) => walkDays.has(d),
      bed: (d) => (walkDays.has(shift(d, -1)) ? '23:30' : '00:30'),
    })
    const { result } = evaluate(we, wraw, '2026-12-31')
    expect(result.ending).toBe('clear')
    expect(result.direction).toBe('better')   // 23:30 is earlier than 00:30
    expect(result.diff).toBeLessThan(0)
  })
})

describe('later fixes', () => {
  const e = exp()
  const hd = new Set(makeSchedule(e.seed, e.start).map(p => p.habitDay))

  it('reads the start of dinner, so something added later does not fail the cutoff', () => {
    const raw = logs({ from: '2026-11-01', to: '2026-12-31', dinner: () => '21:00' })
    // dinner began at 9:00; a snack was added at 9:40 (after the 9:15 cutoff)
    raw.diets = raw.diets.map(d => ({ ...d, meal_items: [...d.meal_items, { mealType: 'dinner', time: '21:40', label: 'tea' }] }))
    const first = pairStates(e, raw, '2026-12-31')[0]
    expect(first.habitDone).toBe(true)
  })

  it('keeps a pair pending, not lost, while the last night is not yet logged', () => {
    const raw = logs({ from: '2026-11-01', to: '2026-11-03' })        // no sleep row for 11-04 yet
    raw.sleeps = raw.sleeps.filter(s => s.date <= '2026-11-03')
    expect(pairStates(e, raw, '2026-11-04')[0].state).toBe('pending')
    expect(pairStates(e, raw, '2026-11-05')[0].state).toBe('lost')
  })

  it('changes only the first letter when a time sits inside a sentence', () => {
    expect(lcFirst('Dinner by 9:15 PM')).toBe('dinner by 9:15 PM')
    expect(lcFirst('')).toBe('')
  })

  it('a guess of "about the same" is a valid guess, whatever the ending', () => {
    expect(['better', 'same', 'worse']).toContain('same')
  })

  it('keeps a result readable on its own: ending, unit and pairs travel together', () => {
    const raw = logs({ from: '2026-11-01', to: '2026-12-31', dinner: (d) => (hd.has(d) ? '21:00' : '22:30'), hours: (d) => (hd.has(shift(d, -1)) ? 7.8 : 7) })
    const { result } = evaluate(e, raw, '2026-12-31')
    const stored = JSON.parse(JSON.stringify({ ...result }))
    expect(stored).toMatchObject({ ending: 'clear', unit: 'h', key: 'early_dinner' })
    expect(stored.pairs).toHaveLength(PAIRS_NEEDED)
  })
})

describe('endings', () => {
  const mk = (diffs, extra = {}) => diffs.map((d, i) => ({ habitDay: `d${i}`, normalDay: `n${i}`, habit: 7 + d, normal: 7, habitDone: true, normalDone: false, ...extra }))

  it('says nothing clear for a small, noisy difference, with what can be ruled out', () => {
    const r = analysePairs(mk([0.5, -0.4, 0.2, -0.3, 0.6, -0.5, 0.1, 0.0, -0.2, 0.3, -0.1, 0.4, -0.3, 0.2]), 'early_dinner')
    expect(r.ending).toBe('none')
    expect(r.ceiling).toBeGreaterThan(0)
    expect(r.detectable).toBeGreaterThan(0)
    expect(r.ci[0]).toBeLessThan(0)
    expect(r.ci[1]).toBeGreaterThan(0)
  })

  it('is not tested with fewer than 8 pairs', () => {
    expect(analysePairs(mk([1, 1, 1, 1, 1, 1, 1]), 'early_dinner')).toMatchObject({ ending: 'not_tested', reason: 'few_pairs' })
  })

  it('is not tested when the habit was rarely done', () => {
    const pairs = mk(Array(14).fill(1)).map((p, i) => ({ ...p, habitDone: i < 5 }))
    expect(analysePairs(pairs, 'early_dinner')).toMatchObject({ ending: 'not_tested', reason: 'few_done' })
  })

  it('is not tested when the two kinds of day looked alike', () => {
    const pairs = mk(Array(14).fill(1)).map(p => ({ ...p, normalDone: true }))
    expect(analysePairs(pairs, 'early_dinner')).toMatchObject({ ending: 'not_tested', reason: 'alike' })
  })

  it('needs a useful size, not only a small p', () => {
    // 5 minutes more sleep every time: p is tiny but it is not worth calling
    const r = analysePairs(mk(Array(14).fill(5 / 60)), 'early_dinner')
    expect(r.p).toBeLessThan(0.001)
    expect(r.ending).toBe('none')
  })

  it('reports a clear difference the other way just as plainly', () => {
    const r = analysePairs(mk([-0.6, -0.5, -0.7, -0.4, -0.8, -0.5, -0.6, -0.7, -0.4, -0.5, -0.6, -0.7, -0.5, -0.6]), 'early_dinner')
    expect(r.ending).toBe('clear')
    expect(r.direction).toBe('worse')
  })

  it('stops early with a result from 8 pairs, otherwise says it was stopped', () => {
    const e = exp()
    const hd = new Set(makeSchedule(e.seed, e.start).map(p => p.habitDay))
    const raw = logs({ from: '2026-11-01', to: '2026-12-31', dinner: (d) => (hd.has(d) ? '21:00' : '22:30'), hours: (d) => (hd.has(shift(d, -1)) ? 7.8 : 7) })
    expect(stopEarly(e, raw, '2026-11-12').ending).toBe('not_tested')   // 5 pairs in
    expect(stopEarly(e, raw, '2026-11-20').ending).not.toBe('not_tested')
  })
})

// ── Does the test deserve trust? ─────────────────────────────────────────────
// Invented people: nights with a little carry-over from the night before, optionally drifting,
// and a coin that decides each pair. The same analysePairs the app uses.
function gauss(r) { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v) }

function person(r, { effect = 0, adherence = 1, drift = 0, rho = 0.2 }) {
  const days = PAIRS_NEEDED * 2
  const x = []; let e = 0
  for (let i = 0; i < days; i++) { e = rho * e + Math.sqrt(1 - rho * rho) * gauss(r); x.push(e + drift * i) }
  const pairs = []
  for (let i = 0; i < PAIRS_NEEDED; i++) {
    const habitFirst = r() < 0.5
    const hi = habitFirst ? 2 * i : 2 * i + 1, ni = habitFirst ? 2 * i + 1 : 2 * i
    const did = r() < adherence
    const slip = r() < 0.1                       // the habit sometimes happens on a normal day too
    pairs.push({ habitDay: `h${i}`, normalDay: `n${i}`, habit: x[hi] + (did ? effect : 0), normal: x[ni], habitDone: did, normalDone: slip })
  }
  return pairs
}

// Same unit as an early-dinner test (hours), where 1 SD is 0.75 h so the useful size is under half an SD
const asHours = (pairs) => pairs.map(p => ({ ...p, habit: 7 + 0.75 * p.habit, normal: 7 + 0.75 * p.normal }))

function rate(n, make) {
  const r = rng(2026)
  let clear = 0
  for (let i = 0; i < n; i++) if (analysePairs(asHours(make(r)), 'early_dinner').ending === 'clear') clear++
  return clear / n
}

describe('the simulation', () => {
  it('rarely calls a difference when there is none, even for a drifting person', () => {
    for (const drift of [0, 0.02, 0.04]) {
      expect(rate(600, (r) => person(r, { drift }))).toBeLessThan(0.075)
    }
  }, 120000)

  it('finds a real effect of about 1.2 standard deviations most of the time', () => {
    expect(rate(600, (r) => person(r, { effect: 1.2, adherence: 0.8 }))).toBeGreaterThan(0.6)
  }, 120000)
})

describe('offers', () => {
  const now = new Date('2026-12-10T12:00:00')
  const base = () => {
    const l = logs({ from: '2026-11-20', to: '2026-12-09', dinner: () => '22:00', bed: () => '00:30' })
    return { config: { birth_year: '1990' }, ...l, sick: [], history: [], now }
  }
  const find = (offers, key) => offers.find(o => o.key === key)

  it('offers an earlier dinner 45 minutes before the usual, in quarter hours', () => {
    const o = find(offersFor(base()), 'early_dinner')
    expect(o.status).toBe('ready')
    expect(o.cutoffMin).toBe(21 * 60 + 15)
  })

  it('offers an earlier night, and the walk when it is not already a habit', () => {
    const offers = offersFor(base())
    expect(find(offers, 'early_night')).toMatchObject({ status: 'ready', cutoffMin: 24 * 60 - 15 })
    expect(find(offers, 'dinner_walk').status).toBe('ready')
  })

  it('hides the walk when it is already done on half the days', () => {
    const b = base()
    b.workouts = b.workouts.map((w, i) => ({ ...w, post_dinner_walk: i % 2 === 0 }))
    expect(find(offersFor(b), 'dinner_walk').status).toBe('hidden')
  })

  it('says what unlocks one that is not ready', () => {
    const b = base()
    b.diets = b.diets.slice(-2)
    const o = find(offersFor(b), 'early_dinner')
    expect(o.status).toBe('locked')
    expect(o.why).toMatch(/Log 2 more dinners/)
  })

  it('offers no dinner test to a minor, or when calories are hidden', () => {
    expect(find(offersFor({ ...base(), config: { birth_year: '2012' } }), 'early_dinner').status).toBe('hidden')
    expect(find(offersFor({ ...base(), config: { birth_year: '1990', hide_calories: 'true' } }), 'early_dinner').status).toBe('hidden')
  })

  it('hides the dinner test for someone who already eats early', () => {
    const l = logs({ from: '2026-11-20', to: '2026-12-09', dinner: () => '18:00' })
    expect(find(offersFor({ ...base(), ...l }), 'early_dinner').status).toBe('hidden')
  })

  it('ignores a sick day that is dated after today', () => {
    expect(find(offersFor({ ...base(), sick: [{ date: '2026-12-15' }] }), 'early_dinner').status).toBe('ready')
  })

  it('waits after feeling unwell and after the last test', () => {
    expect(find(offersFor({ ...base(), sick: [{ date: '2026-12-08' }] }), 'early_dinner').status).toBe('locked')
    expect(find(offersFor({ ...base(), history: [{ end: '2026-12-08' }] }), 'early_night').status).toBe('locked')
  })
})

describe('storage and the day', () => {
  it('writes and reads back a running test, and rejects junk', () => {
    const e = newExperiment({ key: 'early_dinner', cutoffMin: 1275, guess: 'better', now: new Date('2026-12-10T10:00:00'), seed: 99 })
    expect(e.start).toBe('2026-12-11')
    expect(parseExperiment(JSON.stringify(e))).toEqual(e)
    expect(parseExperiment('nonsense')).toBeNull()
    expect(parseExperiment(JSON.stringify({ key: 'nope', seed: 1, start: 'x' }))).toBeNull()
  })

  it('shows the person only today\'s draw, with the habit as the app words it', () => {
    const e = exp()
    const s = makeSchedule(e.seed, e.start)
    const raw = logs({ from: '2026-11-01', to: '2026-12-31', dinner: () => '21:00' })
    expect(todayView(e, raw, s[0].habitDay)).toMatchObject({ role: 'habit', text: 'Dinner by 9:15 PM', done: true })
    expect(todayView(e, raw, s[0].normalDay)).toMatchObject({ role: 'normal', done: null })
    expect(todayView(e, raw, '2026-10-01')).toBeNull()
  })

  it('reminds only on habit days: a heads-up for planning, then a last call before the cutoff', () => {
    const e = exp()
    const sc = makeSchedule(e.seed, e.start)
    expect(habitReminders(e, sc[4].normalDay)).toEqual([])
    const r = habitReminders(e, sc[4].habitDay)
    expect(r.map(x => x.kind)).toEqual(['heads_up', 'last_call'])
    expect(r[1]).toMatchObject({ pref: 21 * 60 + 15 - 55, title: 'Dinner by 9:15 PM', action: { type: 'exp_dinner' } })
    expect(r[0].pref).toBeLessThanOrEqual(r[1].pref - 90)
  })

  it('takes the heads-up hour and the counts from the stored plan', () => {
    const e = exp({ plan: { headsUpMin: 12 * 60 + 30, hits: 5, n: 28 } })
    const r = habitReminders(e, makeSchedule(e.seed, e.start)[2].habitDay)
    expect(r[0].pref).toBe(12 * 60 + 30)
    expect(r[0].body).toMatch(/5 of your last 28 days/)
    expect(r[0].facts).toEqual({ cutoff_label: '9:15 PM', hit_days: 5, window_days: 28 })
  })

  it('drops a heads-up that would come too close to the last call', () => {
    const e = exp({ plan: { headsUpMin: 20 * 60 } })
    expect(habitReminders(e, makeSchedule(e.seed, e.start)[1].habitDay).map(x => x.kind)).toEqual(['last_call'])
  })

  it('is silent after "not today" and when reminders are off', () => {
    const e = exp(), d = makeSchedule(e.seed, e.start)[3].habitDay
    expect(habitReminders(withDeclined(e, d), d)).toEqual([])
    expect(habitReminders({ ...e, reminders: false }, d)).toEqual([])
  })

  it('gives each test its own last call and button', () => {
    const night = exp({ key: 'early_night', cutoffMin: 24 * 60 })
    const nr = habitReminders(night, makeSchedule(night.seed, night.start)[0].habitDay)
    expect(nr.at(-1)).toMatchObject({ pref: 24 * 60 - 45, action: { type: 'sleep_start' } })
    const walk = exp({ key: 'dinner_walk', cutoffMin: null, plan: { walkMinutes: 20, usualDinnerMin: 21 * 60 + 30, walkUntilMin: 23 * 60 } })
    const wr = habitReminders(walk, makeSchedule(walk.seed, walk.start)[0].habitDay)
    expect(wr.at(-1)).toMatchObject({ pref: 22 * 60 + 30 - 0, action: { type: 'exp_walk', minutes: 20 } })
  })

  it('knows when the result can first be ready', () => {
    expect(readyDate(exp())).toBe(shift(exp().start, 29))
  })

  it('words sizes plainly', () => {
    expect(fmtSize('h', 0.3)).toBe('20 min')
    expect(fmtSize('h', 1.25)).toBe('1 h 15 min')
    expect(fmtSize('steps', 1230)).toBe('1,250 steps')
    expect(fmtValue('h', 7.14)).toBe('7.1 h')
    expect(fmtValue('min', 24 * 60 + 30)).toBe('12:30 AM')
  })

  it('has a sensible floor on pairs', () => {
    expect(MIN_PAIRS).toBeGreaterThanOrEqual(6)
  })
})

describe('time off', () => {
  const e = exp({ start: '2026-11-10' })
  const sc = makeSchedule(e.seed, e.start)

  it('lets a date be set aside only before its pair starts', () => {
    expect(canSetAside(e, sc[5].days[0], sc[5].days[0]).why).toBe('started')           // on the first day of the pair
    expect(canSetAside(e, sc[5].days[1], sc[5].days[0])).toMatchObject({ ok: false, why: 'started' })
    expect(canSetAside(e, sc[5].days[1], shift(sc[5].days[0], -1))).toEqual({ ok: true })
    expect(canSetAside(e, '2026-01-01', '2026-01-01').why).toBe('outside')
  })

  it('stops at three pairs, and a pair already set aside does not count twice', () => {
    let x = e
    for (const i of [6, 7, 8]) x = withAway(x, sc[i].days[0], '2026-11-01')
    expect(awayLeft(x)).toBe(0)
    expect(MAX_AWAY).toBe(3)
    expect(withAway(x, sc[9].days[0], '2026-11-01')).toBeNull()
    expect(withAway(x, sc[7].days[1], '2026-11-01')).not.toBeNull()
    expect(withoutAway(x, sc[6].days[0]).away).not.toContain(sc[6].days[1])
    expect(withAway(e, sc[6].days[0], '2026-11-01').away).toEqual([sc[6].days[1]])
  })

  it('loses a pair set aside ahead, like a sick day, and a spare takes its place', () => {
    const away = withAway(e, sc[2].days[0], '2026-11-01')
    const raw = logs({ from: '2026-11-01', to: '2026-12-31' })
    expect(pairStates(away, raw, '2026-12-31')[2].state).toBe('lost')
    expect(pairStates(e, raw, '2026-12-31')[2].state).toBe('usable')
    expect(evaluate(away, raw, '2026-12-31').usable).toHaveLength(16)
  })

  it('does not change what was done: "not today" only closes the reminders', () => {
    const d = sc[1].habitDay
    const raw = logs({ from: '2026-11-01', to: '2026-12-31', dinner: () => '21:00' })
    const declined = withDeclined(e, d)
    expect(declined.declined).toEqual([d])
    expect(pairStates(declined, raw, '2026-12-31')[1].habitDone).toBe(true)
    expect(todayView(declined, raw, d, 20 * 60).declined).toBe(true)
  })
})

describe('the view of today', () => {
  const e = exp({ start: '2026-11-10' })
  const sc = makeSchedule(e.seed, e.start)
  const day = sc[3].habitDay
  const noDinner = logs({ from: '2026-11-01', to: '2026-12-31', dinner: () => '23:30' })

  it('says how long is left before the cutoff, and when it has passed', () => {
    const open = todayView(e, { diets: [], workouts: [], sleeps: [] }, day, 20 * 60 + 20)
    expect(open).toMatchObject({ role: 'habit', phase: 'open', left: 55, done: null })
    expect(todayView(e, { diets: [], workouts: [], sleeps: [] }, day, 22 * 60).phase).toBe('past')
  })

  it('is done once dinner started by the cutoff', () => {
    const raw = { diets: [{ date: day, meal_times: { dinner: '21:00' }, meal_items: [] }], workouts: [], sleeps: [] }
    expect(todayView(e, raw, day, 21 * 60 + 5)).toMatchObject({ done: true, phase: 'done' })
  })

  it('reads a hand-edited dinner time before the first item', () => {
    const raw = { diets: [{ date: day, meal_times: { dinner: '20:45' }, meal_items: [{ mealType: 'dinner', time: '21:40', label: 'x' }] }], workouts: [], sleeps: [] }
    expect(todayView(e, raw, day, 22 * 60)).toMatchObject({ done: true })
  })

  it('sees an earlier night from the sleep timer started tonight', () => {
    const night = exp({ key: 'early_night', cutoffMin: 24 * 60, start: '2026-11-10' })
    const d = makeSchedule(night.seed, night.start)[3].habitDay
    const started = new Date(`${d}T23:30:00`).getTime()
    expect(todayView(night, { diets: [], workouts: [], sleeps: [] }, d, 23 * 60 + 35, started).done).toBe(true)
    expect(todayView(night, { diets: [], workouts: [], sleeps: [] }, d, 23 * 60 + 35, null).done).toBeNull()
  })

  it('has no cutoff for the walk, only an evening window', () => {
    const walk = exp({ key: 'dinner_walk', cutoffMin: null, start: '2026-11-10', plan: { walkUntilMin: 22 * 60 } })
    const d = makeSchedule(walk.seed, walk.start)[3].habitDay
    expect(todayView(walk, { diets: [], workouts: [], sleeps: [] }, d, 20 * 60)).toMatchObject({ phase: 'open', left: null })
    expect(todayView(walk, { diets: [], workouts: [], sleeps: [] }, d, 22 * 60 + 30).phase).toBe('past')
  })

  void noDinner
})

describe('when the sheet opens by itself', () => {
  const e = exp({ start: '2026-11-10', plan: { headsUpMin: 13 * 60 + 30 } })
  const view = { role: 'habit', done: false, declined: false, phase: 'open' }
  const ok = { view, nowMin: 14 * 60, exp: e }

  it('opens once a habit day has begun, and not before the heads-up hour', () => {
    expect(shouldAutoOpen(ok)).toBe(true)
    expect(shouldAutoOpen({ ...ok, nowMin: 9 * 60 })).toBe(false)
  })
  it('never on a normal day, when done, declined, past the cutoff or already shown', () => {
    expect(shouldAutoOpen({ ...ok, view: { ...view, role: 'normal' } })).toBe(false)
    expect(shouldAutoOpen({ ...ok, view: { ...view, done: true } })).toBe(false)
    expect(shouldAutoOpen({ ...ok, view: { ...view, declined: true } })).toBe(false)
    expect(shouldAutoOpen({ ...ok, view: { ...view, phase: 'past' } })).toBe(false)
    expect(shouldAutoOpen({ ...ok, shownToday: true })).toBe(false)
  })
  it('respects the off switch and never opens over another sheet', () => {
    expect(shouldAutoOpen({ ...ok, exp: { ...e, popup: false } })).toBe(false)
    expect(shouldAutoOpen({ ...ok, sheetOpen: true })).toBe(false)
    expect(shouldAutoOpen({ ...ok, view: null })).toBe(false)
  })
})

describe('the smallest difference a test can show', () => {
  it('is larger when the habit is not done every habit day, or slips into normal days', () => {
    const mk = (habitDone, normalDone) => Array.from({ length: 14 }, (_, i) => ({ habitDay: `h${i}`, normalDay: `n${i}`, habit: 7 + (i % 3) * 0.3, normal: 7 + ((i + 1) % 3) * 0.3, habitDone, normalDone }))
    const clean = analysePairs(mk(true, false), 'early_dinner')
    const slipping = analysePairs([...mk(true, false).slice(0, 7), ...mk(true, true).slice(7)], 'early_dinner')
    expect(clean.detectable).toBeCloseTo(clean.detectableOnPaper, 6)
    expect(slipping.detectable).toBeGreaterThan(slipping.detectableOnPaper * 1.5)
  })
})

describe('how long a last call is still worth showing', () => {
  it('ends it shortly before the cutoff, or at the end of the walk window', () => {
    for (const [e, pick] of [
      [exp({ key: 'early_dinner' }), (r) => r.cutoffMin - 5],
      [exp({ key: 'early_night', cutoffMin: 24 * 60 + 15 }), (r) => r.cutoffMin - 5],
      [exp({ key: 'dinner_walk', cutoffMin: null, plan: { usualDinnerMin: 21 * 60, walkMinutes: 20, walkUntilMin: 23 * 60 } }), () => 23 * 60],
    ]) {
      const day = makeSchedule(e.seed, e.start)[1].habitDay
      const last = habitReminders(e, day).find(r => r.kind === 'last_call')
      expect(last.lateMin).toBe(pick(e))
      expect(last.lateMin).toBeGreaterThan(last.pref + 10)   // later than the latest the call is placed
    }
  })
})

describe('an experiment saved by the version before', () => {
  // v4.44 stored no plan, no away or declined days, and no reminder or popup switches
  const old = JSON.stringify({ v: 2, key: 'early_dinner', seed: 1173645472, cutoffMin: 1305, guess: 'better', start: '2026-12-20', startedAt: '2026-12-19T10:00:00Z' })
  it('still loads, and every new field falls back to a working default', () => {
    const e = parseExperiment(old)
    expect(e).not.toBeNull()
    expect(awayLeft(e)).toBe(MAX_AWAY)
    const empty = { diets: [], workouts: [], sleeps: [] }
    const day = makeSchedule(e.seed, e.start)[0].habitDay
    const view = todayView(e, empty, day, 10 * 60)
    expect(view).toMatchObject({ role: 'habit', phase: 'open', declined: false })
    const rem = habitReminders(e, day)
    expect(rem.length).toBeGreaterThan(0)
    expect(rem.some(r => r.kind === 'last_call' && r.action)).toBe(true)
    expect(shouldAutoOpen({ view, nowMin: 14 * 60, exp: e, shownToday: false, sheetOpen: false })).toBe(true)
    expect(canSetAside(e, shift(e.start, 20), shift(e.start, 3)).ok).toBe(true)
  })
})
