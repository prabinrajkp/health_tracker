# Weekly Check-in — Plan

One short review each week that ends in one choice: what to do next week. It gathers the weekly numbers, the Reality check and the Patterns advice that already exist into a single place.

**Status:** planning only. Nothing here is implemented.

**Effort scale** (relative, includes tests): **S** a few days, **M** one to two weeks.

---

## Verdict

**Feasible, and mostly assembly. About M.** Almost every number on the card already exists. The new work is a week boundary, a small saved record, one sheet, and a clear rule for the weeks when there is nothing to decide about the calorie target.

Three findings from reading the code shape the plan:

1. **Most weeks have no target decision.** The Reality check needs 28 complete days and 16 weigh-ins before it speaks strongly, ignores gaps under 150 kcal, and only flags "at the limit" when a correction is already as far as it may go. So the constant weekly choice has to be **the plan for next week**. The target is an occasional extra (§3).
2. **Plans cannot be saved the way this needs.** `weekKey()` starts on Monday and `currentIfThen` demands an exact match, so a plan picked on Sunday evening expires at midnight. There is one slot, so saving next week's plan would overwrite this week's. And the Patterns advice for the weakest day is free text, which `currentIfThen` rejects (§4).
3. **Normal corrections have no prompt today.** The Today `correction` question appears only for a *wide* correction (`reality.suggestion.wide`). A normal one waits on Progress → Month. The check-in would be the first weekly place it appears, which is a change in behaviour (decision 5).

**How this fits with experiments** ([personal_experiments_plan.md](personal_experiments_plan.md)). The two are built to work alone. One rule joins them: while an experiment is running, it is the week's plan, and the check-in's plan step says so instead of asking for another. Build this check-in first. Experiments can ship without it, and it works without them.

---

## 1. What exists today

| Piece | Where | What the check-in takes from it |
|---|---|---|
| Weekly numbers | `computeWeeklySummary` in `weeklyInsights.js` | Average, change on last week, days logged, wins, costs, the biggest cost (`damage[0]`) |
| Weekly rhythm | `weeklyRhythm` in `rhythms.js` | The weakest day, and `rhythm.plan`, an if-then line for it (needs 28 usable days; `clear` only when the gap is 5 points or more) |
| Drift | `detectDrift` in `rhythms.js` | Three falling weeks of training, steps or logging, and a smaller goal |
| Reality check | `getMaintenanceCheck` in `localStore.js` | `reality` (with `reality.suggestion` and `reality.atLimit`), `plateau`, `canRecalculate`, `preview`. Not the top-level `suggestion`, which is the older 28-day check (§3) |
| Weight level | `forecastWeight` in `weightForecast.js` | The mean of the last 10 days of weigh-ins, with its own scatter |
| If-then plans | `ifThen.js`, `IfThenCard.jsx`, the `if_then` nudge in `nudgeEngine.js` | A saved plan that is quoted back at the moment it applies |
| Question queue | `prompts.js` (`PROMPT_ORDER`), `TodayPrompt.jsx` | One question at a time, with "Not now" snoozes |
| Week notification | `wrap_week`, Sunday 20:00, route `/progress?tab=week` | The invitation. It is `ai: true` and *informational*, so it can only be tapped or seen, never "ignored" |

Two older plans cover the same ground, and §10 says what this one replaces: [weekly_ai_summary_plan.md](weekly_ai_summary_plan.md) and the weekly-learning part of [adaptive_calories_plan.md](adaptive_calories_plan.md).

---

## 2. What the person sees

On Sunday evening Today shows one question in the place of the Next card, like the other questions:

```
Your week is ready
One minute: how it went, and one plan for next week.
[ Open ]   [ Not now ]
```

*Open* shows a sheet (an invented example, not anyone's data):

```
Your week, Mon 2 – Sat 7        (Sunday is not counted yet)
Logged 5 of 7 days · average 58, 4 more than last week
Weight: about the same as last week
Your lowest day is usually Saturday

Your target
  Your logs and your weight agree. It stays as it is.

Plan for next week. Pick one:
  ( ) If it is Saturday evening, I will log dinner and take a 15-minute walk after it
  ( ) If I want a snack, I will have fruit first
  ( ) Keep this week's plan
[ Save ]            [ Skip this week ]
```

Rules for the card:

- **One minute, three taps:** open, pick, save. Nothing is typed.
- **At most three plan choices**, ranked: the drift goal if there is one, the weakest-day plan if `rhythm.clear`, then the two plans for the biggest cost. Skipping is always allowed and is never recorded as a miss.
- **No penalty words.** It uses the Week tab's own wording ("cost you points", "hardest day").
- **It adds no new calculation.** Every figure comes from the pieces in §1.

---

## 3. The target line: one table for every state

The weekly choice is always the plan. The target line appears only when there is something true and useful to say, and the sheet never applies a *wide* correction itself (its second tap and plain explanation stay in one place, `NetSummary.jsx`).

**Read the right object.** `getMaintenanceCheck` returns the older 28-day check spread at its top level *and* the Reality check under `reality`. So `check.suggestion` is the older one and has no `wide` field. Every row below reads `check.reality.suggestion` and `check.reality.atLimit`, as the Today `correction` question does. Reading the wrong one would turn a wide correction into a one-tap apply.

**Precedence: go down the table. The first row that applies, and is not snoozed, is the one shown.** A row the person has put off (the same 14-day snoozes as the Today questions) falls through to the next, so the sheet never re-asks in a week what was put off, and a declined recalculation does not block corrections. The plateau line is an extra, shown beside whichever row matched.

| # | State (how it is detected) | The target line says | Action in the sheet |
|---|---|---|---|
| 1 | **Calories hidden** (`hide_calories`) | Nothing about calories | None |
| 2 | **Under 18** (`isMinor`) | Nothing about targets or weight change. Habits only | None. The weight line follows what `WeightForecast` already does for minors |
| 3 | **No plan or body data** (no height, `planOn` empty) | Nothing | None |
| 4 | **Recalculate available** (`canRecalculate` and `preview`; it does not need `reality.ready`) | The formula or activity change, with the new target | **Recalculate** (`applyRecalculation`, with Undo), or Not now (`snooze('recalc')`). No correction is shown beside it, because a correction measured on the old basis would count twice |
| 5 | **Not ready** (`reality.ready` false) | Nothing. Progress → Month already says what is missing | None |
| 6 | **Wide correction** (`reality.suggestion.wide`) | That a larger change is suggested, and why it needs a closer look | **Review in Progress → Month**. Not now sets the `correction` snooze |
| 7 | **Normal correction** (`reality.suggestion`, not `wide`, and the last goal change is 14 or more days old) | The change and the target after it | **Use this figure** (`saveGoalEntry`, with Undo, as `applyCorrection` does), or Keep (`snooze('correction')`) |
| 8 | **At the limit** (`reality.atLimit`) | "The correction is already as far as it is allowed, and your logs and the scale still differ." | A link to Progress → Month |
| 9 | **Ready, no gap** (none of the above) | "Your logs and your weight agree. It stays." | None |
| extra | **Plateau** (`plateau`) | The calm plateau words and its three options, never "eat less", under the matched row | None. It may point at the full-log week if that exists |

**Plateau can only happen with row 6, 7 or 8.** It needs an expected change of at least 0.3 kg a week against a flat scale, which is a gap of hundreds of kcal a day. That always produces a suggestion or "at the limit", so it can never be the first match.

**Partly logged days need no row.** A day that looks light is already left out of the calorie checks until the person says otherwise (`counts` is false for it), and the `partial_day` question comes before the check-in. Blocking the target on `partialDays` would hold it back almost every week, because that list covers the whole 45-day look-back.

The 14-day wait on normal corrections is new. It stops a noisy fortnight from moving the target week after week. It reads the date of the last goal entry that already exists.

**The weight line** uses the smoothed level, not the last weigh-in. It compares `forecastWeight` today with `forecastWeight` a week earlier (the function takes a date). It says "about the same" unless the change is larger than the noise, and the first rule to try is: the change must exceed twice the scatter divided by the square root of the smaller number of weigh-ins in the two levels, and never be under 0.3 kg. With fewer than three weigh-ins in either level it says "not enough weigh-ins this week". That rule is a proposal and is checked against the developer's own history in testing (§9).

---

## 4. When it is due, and the plan storage

### The window

| When you open the app | What happens |
|---|---|
| Sunday before 18:00 | Nothing |
| Sunday from 18:00 | Due. It reads **Monday to Saturday** and says "Sunday is not counted yet", because today's score is unfinished and would drag the average down |
| Monday, Tuesday | Due if not done. It reads the whole of last week |
| Wednesday to Saturday | Nothing. **A missed week simply lapses.** There is no catch-up and no "you missed it" |
| A sick or rest day | Not offered that day. It becomes due the next day if that is still Sunday to Tuesday |
| Fewer than 4 usable days that week | Not offered (the same threshold as the weekly wrap) |

### A plan is for the week after the one reviewed

The plan saved from the check-in belongs to the *following* Monday-to-Sunday week. Opened on Sunday, that is tomorrow. Opened on Monday or Tuesday, it is the week already running. This fixes the Sunday bug.

### Plan storage: a short list, not one slot

- **A list, and a fuller entry.** `if_then_plan` becomes a list of the last four entries, `[{ week, cost, text, pref, route, dow? }]`. The entry carries its own time (`pref`) and route, so it no longer depends on its cost for them. The old single-object shape still reads, so nothing breaks on update.
- **Every source of a plan needs a cost key that `currentIfThen` accepts,** because today it throws away any cost that is not in `IF_THEN_OPTIONS`. The weakest-day plan, the drift goal and a habit kept from an experiment all fail that test. So `IF_THEN_OPTIONS` gains `weak_day`, `drift` and `kept`, each with empty `plans`, and the nudge reads `pref` and `route` from the entry first.
- **The weakest-day plan has two times.** `planForDay` returns either a "before lunch" plan for a weekend or an evening plan, so one fixed time would fire at the wrong hour. `planForDay` returns the time with the text (about 10:30 for the first, the existing evening time for the second).
- **The `if_then` nudge is gated by day** when `dow` is set, so it fires on that weekday and not every day of the week.
- **Look the plan up for each planned day, not once for now.** `planSlots` books bedtime and dinner 7 days ahead and nudges 3 days ahead (`ANCHOR_DAYS`, `NUDGE_DAYS`), but `f.ifThen` is worked out once, for the moment of planning. A plan saved on Sunday for next week would then not be quoted on Monday's booking (it would quote last week's), and Monday's "pick a plan" nudge (`askPlan`) would not know a plan exists. The facts carry the list, and `nudgesFor` picks the entry for the date it is planning. The candidate already knows the day, so this also settles the day gate.
- `IfThenCard` on the Week tab writes the same list, so there is one plan per week whichever way it was chosen.

---

## 5. How it joins the question queue

- **Position:** `PROMPT_ORDER` becomes `parked_sleep`, `partial_day`, **`checkin`**, `recalc`, `correction`, `personal`, `reminder`, `rest_offer`, `water`, `drift`. A night waiting for an answer and a day that may be missing food still come first.
- **No double asking:** while the check-in is due, `choosePrompt` holds back `recalc`, `correction` and `drift`, because the sheet carries all three. The hold lasts to the end of the window, even after "Not now" on the check-in, so someone who skips is not asked the same thing a minute later.
- **Same answers, same snoozes:** answering inside the sheet sets the same snoozes as the standalone question: Not now on a recalculation sets `recalc` (14 days), Keep or Not now on a correction sets `correction` (14), and choosing the drift goal sets `drift` (14). Applying a change needs no snooze, because the check then reads fresh.
- **After the window,** the held-back questions return only if they were never answered.
- **"Not now" on the check-in** snoozes it for the day. It can still be opened from Progress → Week until Tuesday ends.

---

## 6. The Sunday notification

- **Reuse the `wrap_week` trigger id,** so the person's off-switch, the history and the channel all carry over. Change only the copy ("Your week, in one minute") and the route (Today, where the question waits).
- **It replaces the old wrap. It does not add a second notification.** Notifications stay within the existing cap.
- **The in-app question must not depend on it.** The planner already drops the week wrap on a sick Sunday (`f.sickToday` plans only the get-well note), and outside Coach mode it keeps only the month wrap when Sunday is also the last day of the month. The question appears either way.
- **No new figures in its `facts`.** It is `ai: true`, so those facts can go to the user's AI provider. It keeps average, days logged, change and biggest cost, and gains no weight or calorie figure.
- **How to read the result:** `wrap_week` is informational, so the learning code can only count it as *tapped* or *seen*. The measure is the tapped share before and after, not an ignore rate.

---

## 7. What is saved

A new config key, `weekly_checkins`, a JSON list of the last 26 weeks. Config rows are already written to the JSON backup, so no schema change and no export change.

```
{ week: '2026-03-02', saved: '2026-03-08T19:40', through: '2026-03-07',
  plan: { cost, text, pref, route, dow? } | null,
  target: 'none' | 'kept' | 'applied' | 'recalculated' | 'reviewed',
  secs: 48 }
```

It keeps decisions and a count, not weights, calories or scores. `secs` is how long the sheet was open, for the "one minute" measure and nothing else.

**Backup rule:** add `weekly_checkins` and `if_then_plan` to `DATED_RULE_KEYS` in `backupSafety.js`. A restore brings the backup's history, so a phone's own copy must go when the backup has none, or the card would think a week was already reviewed.

---

## 8. What changes in the code

| Change | File |
|---|---|
| Window, due check, the target state table, the weight line, the plan choices (pure) | new `services/checkin.js` |
| The sheet | new `components/WeeklyCheckin.jsx`, inside the existing `BottomSheet` |
| `checkin` in the queue, the hold-back, its context (due, last record) | `services/prompts.js` |
| The prompt card and its Open action | `components/TodayPrompt.jsx` |
| Plan list with its own time and route, the `weak_day`, `drift` and `kept` costs, `dow`, the week-after rule, `planForDay` returning a time | `services/ifThen.js`, `services/rhythms.js`, `components/IfThenCard.jsx` |
| Pass the plan list in the facts, and pick the entry for each planned day | `services/nudgeFacts.js` |
| Per-day plan lookup, the day gate, the entry's own time and route; new copy and route for `wrap_week` | `services/nudgeEngine.js` |
| Save and read `weekly_checkins` | `services/checkin.js` with a small store helper |
| The two new keys | `services/backupSafety.js` |
| Show "Checked in on Sunday" and the plan for the viewed week | `pages/Progress.jsx` (Week tab) |

**Reuse:** `computeWeeklySummary`, `getWeekBounds`, `weeklyRhythm`, `detectDrift`, `forecastWeight`, `getMaintenanceCheck`, `applyRecalculation`, `saveGoalEntry`, `snooze`, `isMinor`.

---

## 9. Phases

| Phase | Work | Outcome |
|---|---|---|
| 1. The record and the maths | `checkin.js`, the plan list and Sunday fix, `weak_day` and the day gate, the backup keys. No screen | Everything testable, nothing visible |
| 2. The sheet | `WeeklyCheckin`, the queue entry and hold-back, saved records | A working check-in on Today |
| 3. The notification | New `wrap_week` copy and route; the Week tab line | One weekly moment instead of two |
| 4. Optional: in words | An optional, button-only "Say it in words" (§10) | Only if wanted |

Phases 1 to 3 are the feature.

**Testing**

- **Window:** every weekday and hour in the table, a sick Sunday, a rest Sunday, month-end Sunday, daylight-saving weeks, a week with 3 usable days.
- **State table:** one test per row, built from the same objects `getMaintenanceCheck` returns, including a check whose top-level `suggestion` is set and whose `reality.suggestion` is wide (it must show row 6, never a one-tap apply). Calories hidden and under 18 must show no calorie or weight-change wording at all.
- **Precedence and snoozes:** recalculate available while `reality.ready` is false (row 4 shows); recalculate snoozed (falls through to a correction); a plateau case (the extra line shows beside row 6, 7 or 8); a normal correction within 14 days of a goal change (row 9).
- **No double asking:** with the check-in and `recalc`, `correction` and `drift` all due, exactly one question shows; answering sets the right snoozes.
- **Plans:** a plan saved Sunday is live Monday and still there on the following Sunday; saving next week's plan keeps this week's; the old single-object shape still reads; `dow` fires on that day only; a drift goal and a weakest-day plan are accepted by `currentIfThen`; the two weakest-day plans fire at their own times.
- **Booking ahead:** plan the notifications on Sunday evening after saving next week's plan. Monday's and Tuesday's slots must quote the new plan, and Monday's "pick a plan" nudge must not fire.
- **Backup:** a backup without the new keys, restored onto a phone that has them, leaves none.
- **Weight line:** flat, rising and falling series, a noisy flat series (must read "about the same"), too few weigh-ins.
- **On real data, privately:** replay the developer's own months week by week and read what the card would have said. Real figures stay out of tests and docs.

**How to know it worked,** on the phone and with no telemetry: the share of weeks in the window with a saved check-in, the share of weeks with a plan, the time the sheet was open (`secs`), and the tapped share of `wrap_week` before and after.

---

## 10. What this replaces in the older plans

| Plan | Replaced by the check-in | Kept, and moved to Phase 4 |
|---|---|---|
| [weekly_ai_summary_plan.md](weekly_ai_summary_plan.md) | The "Next week's plan" block (§2, now a choice from fixed options, not AI text) and the Sunday invitation (§6) | The digest (§3), the guards (§4), the button, the per-week cache and the privacy line (§5, §9). They become the optional "Say it in words" button on the sheet. The Week-tab card from that plan is not built separately |
| [adaptive_calories_plan.md](adaptive_calories_plan.md), weekly learning | Its delivery: the Suggest card on Today and the line in the weekly wrap (§5 of that plan) | Its maths (the blend and the ±100 kcal weekly step) stays unbuilt. v4.43 chose gates and one dated correction instead. If it is built later, its output fills the "Normal correction" row |

---

## 11. Decisions for you

| # | Decision | Recommendation | Why |
|---|---|---|---|
| 1 | When is it due? | Sunday 18:00 to Tuesday | Sunday evening matches the existing wrap, and two spare days cover a busy Sunday without a catch-up |
| 2 | Plan for which week? | The week after the one reviewed | Fixes the Sunday expiry |
| 3 | Minimum days | 4 usable days of 7 | Same as the weekly wrap |
| 4 | Is the plan mandatory? | No. Skip is always one tap and leaves no mark | A required plan is another thing to fail |
| 5 | Surface normal corrections in the check-in? | Yes, with a 14-day wait after any goal change | They have no prompt today, so otherwise they are only seen if someone opens Month |
| 6 | Apply a *wide* correction inside the sheet? | No, link to Progress → Month | One implementation of the second tap |
| 7 | Replace the Sunday wrap notification? | Yes, same trigger id | One weekly moment, and the off-switch carries over |
| 8 | AI wording | Later, button only | The weekly summary plan's cost and privacy points all still apply |

---

## 12. Limits to be honest about

- **No usage data.** The "one minute" and "people will do it" claims are untested until the `secs` and completion figures exist.
- **I did not search for studies of weekly review cards.** MacroFactor offers a weekly check-in (its own help page says it does not pile a catch-up on a missed week) and [Google Health Coach](https://blog.google/products-and-platforms/products/google-health/google-health-coach) offers proactive insights, but an app offering one is not evidence that it changes behaviour. The case for it here is that it removes decisions, not that it is proven.
- **The weight-noise rule is a proposal.** It is a standard-error style rule that is tested on synthetic and on the developer's own data, and may need tuning.
- **Checked in the code:** `nudgesFor` knows which day it is planning (`when` is worked out from `day`), so the day gate and the per-day plan lookup (§4) fit. `BottomSheet` takes `open`, `onClose`, `title`, `headerRight` and `children`, which is enough for the sheet.
- **Weekly numbers inherit the Week tab's limits:** a week of 4 logged days is still a thin week.
