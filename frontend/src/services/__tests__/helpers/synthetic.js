// A made-up person with a known true maintenance, for replaying the app's rules. The real
// backup is never used in tests: it holds one person's health data and live keys.
//
// The statistics it reproduces are the ones the real data showed: day-to-day weight noise of
// about half a kilo, a weekly rhythm, partly logged weekends, and a long flat stretch.
import { addDays, format, parseISO } from 'date-fns'

export function rng(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
export const normal = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r())

/**
 * trueMaintenance: what really keeps the weight steady (kcal/day)
 * intake:          what the person really eats
 * logged:          share of the intake that gets written down (1 = everything)
 * appBurn:         what the app believes they burn
 * adaptKcalPerKg:  maintenance falls this much for every kilo lost (0 = the 7,700 rule alone)
 */
export function makeUser({
  seed = 1, start = '2026-01-05', days = 84, startKg = 100,
  trueMaintenance = 2800, intake = 2300, logged = 1, appBurn = 2800, bmr = 1900,
  weighEvery = 2, weightNoise = 0.5, intakeNoise = 250, adaptKcalPerKg = 0, goalKcal = -500,
  weekendLogged = null, formulaBase = null,
} = {}) {
  const r = rng(seed)
  const out = { days: [], weights: [], trueKg: [] }
  let kg = startKg
  for (let i = 0; i < days; i++) {
    const date = format(addDays(parseISO(start), i), 'yyyy-MM-dd')
    const dow = parseISO(date).getDay()
    const weekend = dow === 0 || dow === 6
    const eatenTrue = Math.max(900, intake + normal(r) * intakeNoise)
    const maintenance = trueMaintenance - adaptKcalPerKg * (startKg - kg)
    kg += (eatenTrue - maintenance) / 7700
    out.trueKg.push(kg)
    const share = weekend && weekendLogged != null ? weekendLogged : logged
    const eaten = Math.round(eatenTrue * share)
    out.days.push({
      date, eaten, burned: appBurn, burn: { adjust: 0 }, net: eaten - appBurn, counts: true,
      formulaMaintenance: formulaBase ?? appBurn, formulaBase: formulaBase ?? appBurn, bmr, goalKcal,
    })
    if (i % weighEvery === 0) out.weights.push({ date, weight_kg: Math.round((kg + normal(r) * weightNoise) * 10) / 10 })
  }
  return out
}
