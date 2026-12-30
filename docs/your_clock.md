# Your clock — the one idea worth building next

**Status:** idea and plan. Nothing here is built. A private prototype was drawn from one real backup to check that it looks right. It holds personal data, so it is not in the repo.

---

## Why a new idea

The last batch (weekly check-in, experiments, and most of the competitor list) shared three faults:

- **They ask for effort.** Answer a card, hold a habit for 14 days.
- **They promise a payoff the data cannot always give.** Most experiments would end in "no clear difference".
- **They came from what competitors list**, not from what only this app has.

What only this app has is **time**. Every food item carries the minute it was added and every night has a bed and wake time. Nothing in the app draws any of it. Scores and totals are shown; the shape of a day is not.

## What the person sees

1. **A 24-hour dial of their usual day.** A sleep arc, four food dots (first bite, lunch, dinner, last bite), and one number in the middle: the median time in bed. It shows the middle of the last 28 days, so it is stable.
2. **A faint ghost** of their first solid stretch. The gap between the ghost and now is the story, with no target needed.
3. **Replay.** A slider and a play button move the dial through the months. The sleep arc slides, the dots move, and quiet months go blank.
4. **Every night, one row each.** Eight months stacked noon to noon, sleep as a bar, food as ticks, and a line for the 28-day middle. A drift of an hour or two that is invisible day to day shows as a slope.

On the one real backup, the surprise was recent: waking had settled and held, but over the last two months bedtime and the last bite kept sliding later, so nights were about an hour shorter than in the autumn. Logging also showed up as bursts with blank stretches between. The app has said neither before. The drift check-in card in v4.43 names a drift in a sentence; this is the picture it should open.

## What it replaces

An addition would break [app_critique.md](app_critique.md). So it swaps:

| Today | Becomes |
|---|---|
| Today hero: four score bars (Diet, Fasting, Workout, Sleep) | Today's own dial: the sleep arc from the timer, a dot for each meal as it is logged, the usual day as a ghost. The bars stay in "Today in detail" |
| Patterns: "Your sleep" and "Your dinner" blocks | The dial and the nights picture. The stretch goals show as small ticks on the dial |
| Drift check-in card (text only) | The same card with the dial under the sentence |
| Month and year recap cards (competitor idea 8) | Replay and the nights picture, shared as a PNG with the existing day-share |

Net: two blocks fewer on Patterns, none added on Today.

## Why open it on day 30, not once

- **Today shows today against your usual** at a glance, which a score cannot.
- **One sentence appears when the usual day moves 45 minutes or more** from where it was two months ago.
- **Replay is the monthly moment**, and it is the thing worth sharing.

This is a judgement, not a measurement. Whether people keep opening it is the main unknown.

## What the real data said no to

Checked before proposing, on the same backup:

| Idea | Result | Verdict |
|---|---|---|
| Predict tomorrow (gym, steps, last meal) | Nothing from the day before beat the weekday average, and the weekday average itself barely beat a constant guess, over about 80 dense days | No oracle |
| "Why did the scale jump?" | None of six candidate causes (calories, carbs, steps, late eating, last-meal time, sleep) explained next-day weight change, on about 45 consecutive weigh-ins | The honest answer is "noise of about half a kilo, and early-week readings run higher" |
| Experiments | Only two or three clean month-plus stretches in eight months. Last meal to bedtime and bedtime to hours slept were both near zero | Park |
| Meal suggestions from "your usual foods" | Around 200 distinct foods; the top ten are about a third of calories. Repeat meals already exist | Park |
| Sleep quality field | Almost every night left at the default. Scoring does not use it, so cutting it changes no score; only a column in the CSV export goes | Cut the field |

## Verdict on every earlier idea

| Idea | Verdict |
|---|---|
| 1 Type or say a whole meal | **Keep.** Plumbing, not wow, but logging effort is the real bottleneck |
| 2 "What fits now?" | **Park.** It leans on a calorie target the Reality check says is still unreliable |
| 3 Full-log week | **Keep, small.** The picture makes the gaps visible |
| 4 Weekly check-in | **Demote** to a line on the Sunday wrap. Most weeks hold no decision |
| 5 Personal experiments | **Built in v4.44 as coin-flip days,** which avoid the weakness found here: a random draw cancels drift, and it needs no clean stretch of history ([plan](personal_experiments_plan.md)) |
| 6 Weekly streak | **Keep, small**, with idea 3 |
| 7 Waist | **Keep**, optional, independent of this |
| 8 Recap cards | **Merged** into Replay |
| [weekly_checkin_plan.md](weekly_checkin_plan.md) | **Parked.** Kept for reference, not deleted |

Three smaller faults the same data showed: about six notifications a day with the bedtime and dinner reminders acted on roughly one time in ten (the ones acted on are "do it now" prompts); gym sessions all typed "Gym" with nothing recorded about the session; the same weight note typed dozens of times.

## Build outline

- `clockStats.js`: 28-day medians over nights and fed days. It reuses the sleep guard's 14-hour limit and also drops nights under 3 hours; a long lie-in is kept and clipped at the row edge. A fed day has two or more of breakfast, lunch and dinner with food in them, because the first weeks of logs carry times but no calories. Items under 50 kcal do not count as a first or last bite where calories exist. Items before 04:00 belong to the evening before. A window with fewer than 8 nights or 8 fed days draws nothing.
- `ClockDial.jsx` and `NightsStack.jsx`: plain SVG, no chart library, no network. About 300 lines in all.
- No new storage, no new permission and no backup change. It is computed on the fly.
- Phase 1 (about 3 days): Patterns picture and replay. Phase 2 (about 3 days): Today dial, goal ticks, PNG share.
- Replay skips blank stretches with one short pause. Tests: blank windows, the 04:00 boundary, runaway timers, and that a window of identical days gives a still dial.
- Leave steps out of the middle. They depend on the step source and would mislead.

## Limits

- **A mirror, not a lever.** Nothing here shows that seeing your rhythm changes it. The levers are the existing stretch goals, which the dial makes visible.
- **"Logged at" is not "eaten at".** The time is the minute an item was added. On the real backup it behaved like eating time (almost no day looked logged in one sitting), but roughly 1 in 12 breakfast and lunch items fell outside a plausible window. The scoring's late-dinner check uses the same stamp. Label the dots "logged".
- **One person.** People who log in bursts will see blank months, drawn honestly as blank.
- **No evidence from users yet.**

## Decision

Build phase 1 first, and decide on the Today dial after seeing the Patterns version on a real phone.
