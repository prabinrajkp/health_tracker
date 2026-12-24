# What real data says about the app — Findings and enhancement plan

One real backup, about eight months of daily logs, read for patterns, forecasts and behaviour, and turned into a plan.

**Status:** implemented in v4.43, all five phases, with the changes from the plan listed in "What shipped" below. The original analysis and plan follow unchanged.

**Privacy of this document:** it is in a public repository, so it uses rounded figures for one anonymous adult and no dates, weight series or personal details. The detailed numbers are in a private file that git ignores (`health-analysis-*.md`), and the backup itself is ignored too (`health-backup-*.json`).

---

## What shipped in v4.43

Every phase is in the app. Where the build differs from the plan above, it is said here.

**Phase 0.** Backups no longer carry API keys; a restore keeps the keys already on the phone, and fills a missing one from an older backup. Android's automatic cloud backup no longer includes the app's data at all (it cannot leave out single keys inside the web storage), so the JSON backup is now the way to keep or move data, and the backup screen says so. A sleep timer over 14 hours asks before saving, over 20 is discarded, and a widget stop over 14 hours waits to be asked on the next open. A night over 14 hours earns no duration points and is left out of averages and badges. Notification outcomes: the drinks check is "seen", the evening log and similar nudges count only a meal written after them, a stopped timer counts for the wake reminder, old rows are reclassified once, and the comparison group is one day in four instead of one in five.

**Phase 1.** The formula and activity level are a **dated** setting (`energy_basis_history`), so changing them never rewrites a day already lived. Recalculating switches the formula, optionally takes the suggested activity level, **resets both corrections** (they were measured against the old basis and would otherwise correct twice), and can be undone exactly. The Reality check looks back a fixed 45 days on the current basis with no correction applied, so a recent correction does not blind it. It adds a plateau note, partly logged days (under half the resting rate, or half the person's own usual day, whichever is higher; "That was everything" counts it), and three plain explanations. The forecast is a level (the mean of the last 10 days) with a range from the person's own scatter, wider while weight is clearly moving, and a scenario table in what the person logs that never offers a row under the floor.

**Phase 2.** Sleep and dinner are scored by the better of the fixed rule and a personal one (within 45 minutes of the usual bed and wake time; a dinner target that starts at the usual dinner and steps 15 minutes earlier each week to the fixed 9 PM line). It is a dated switch with on and off periods, so no earlier day is rescored. Protein uses an adjusted weight at BMI 30 or more; the water estimate does the same; "better than X% of your last 30 days" shows beside the grade at 50% or more; a single question asks once whether water is tracked elsewhere.

**Phase 3.** A planned rest day (stored as a sick-day row marked `rest`): no score, streak safe, no "Still unwell?" and no get-well note, the drinks goal stays and its food still counts toward calorie maths, and the widgets say "Rest day". It is offered once, after most marked sick days turn out to fall on weekends. Reminders: left at their default the dinner reminder follows the person's usual dinner; a reminder ignored four times in five over two weeks asks to move or stop (and is not asked again on the strength of the time it just replaced). Coach mode sends at most two nudges beside the two reminders. A weekly drift check-in is a private card on Today, never a notification. Today asks one question at a time, in a fixed order, and each can be put off.

**Phase 4.** Progress has a Patterns tab (sleep window with a stretch goal that moves 15 minutes at a time, dinner, the week, the forecast and four measures), computed on the phone. The replay harness is `__tests__/helpers/synthetic.js` and its tests: synthetic people with a known true maintenance. The real backup was replayed locally and never committed.

### Where the build differs from the plan

- **The evidence gate is 16 weigh-ins and 28 complete days across 6 weeks, not 40.** Forty weigh-ins in six weeks is daily weighing, which the real data did not have (17 in four weeks), and it would have locked out the very person the change was for.
- **Only the burn estimate goes beyond 20%. The calorie target stays inside 20% of the formula and above the floor.** The real data's working maintenance is below the person's resting rate, which means logs that are probably incomplete; a target built from them would hit the 1,500 kcal floor. Wide corrections need a second tap that shows the resulting target.
- **The forecast meets the 0.5 kg test only in the flat stretch.** Replayed over the real data, the 14-day error was 0.43 kg across the flat weeks and 0.87 kg across all eight months, because a level lags a weight that is clearly falling. The range therefore widens while weight is moving, and the level is still not pushed along a trend: a damped trend scored no better overall (0.90).
- **Recalculating alone does not fix the main problem.** For the real data the formula and activity change leaves the target almost where it was (maintenance fell by about as much as the old correction had taken off). The gap between what the logs expect and what the scale did only closed (about 1.3 → 0.25 kg a week) with the larger burn correction. So after recalculating, Today asks the correction question next.
- **Android cloud backup** was closed by leaving the app's data out of it entirely, rather than by removing single keys, which Android cannot do for web storage. Device-to-device transfer is unaffected.

### Replay results (acceptance checks in section 7)

| Check | Result |
|---|---|
| Expected weekly change within 0.3 kg of observed, after the correction | Met: gap fell from about 1.3 to 0.25 kg a week |
| 14-day forecast error at or under 0.5 kg | Met in the flat stretch (0.43). Not met across all months (0.87) |
| No day scores worse under the personal rules | Met on 67 of 67 days; 49 scored higher, by about 10 points on average |

---

## Verdict

**The app's biggest problem for this user is not engagement, which is excellent, but that its numbers do not match what the scale says. Fixing that comes first, ahead of any new prediction feature.**

| # | What the data shows | What it means for the app |
|---|---|---|
| 1 | Food has been logged on about 9 in 10 days for eight weeks, up from 1 in 3 before. That is the longest streak of logging in the data | Engagement is working. The next problem is that the output is not trusted or useful |
| 2 | **Weight has been flat for about ten weeks while the app shows a calorie surplus "left" every day.** The goal expects about 5.6 kg lost since it began, against about 1.2 kg observed | The calorie target is far too high for this person (§2.1). This is the highest-value fix |
| 3 | The best weight forecast is the smoothed current weight. Trend lines and the goal-pace line were worse, the goal-pace line by far | Forecasts must be flat or damped, with a visible range (§3) |
| 4 | Several scoring rules are out of reach for this user's real rhythm: bed by 23:30 was met on 0% of days, and sleep scores 12 of 30 despite 7.6 hours' sleep. About 80% of days grade D or F | A score nobody can win stops carrying information (§2.5) |
| 5 | Dinner is late (median about 22:45), protein is under half its target, and the protein target is more than double what is eaten, which is out of reach | Targets should be personal and reachable (§4, phase 2) |
| 6 | About 85% of the bedtime and dinner reminders are ignored, and nothing in the app can currently measure whether other nudges work | Reminders should follow the person's own times, and nudge results need a better measure (§2.7) |
| 7 | Backups contain the user's live API keys in plain text | A privacy fix, needed now (§4, phase 0) |

Phases are in §4. Each can ship alone.

---

## 1. The data

| Table | Amount |
|---|---|
| Food logs | 124 days, every item with calories |
| Workouts and steps | 161 days |
| Sleep | 115 nights |
| Scores | 154 days |
| Weight | 67 weigh-ins over about 5 months, 17 of them in the last 4 weeks |
| Drinks | 53 days |
| Sick days | 9 |
| Nudges | 277 sent over about 8 weeks |

The person is a heavier adult with goal "lose", pace "aggressive" and "build muscle" switched on, and a target well below the current weight. They go to the gym about four times a week and average about 5,500 steps a day.

**What this can and cannot tell us.** It is one person and about 50 days of dense data, in a stretch where several app features shipped together. It can show how the app behaves for a heavier, very regular gym-goer. It cannot show what works in general. Every finding below is labelled with how much weight it can bear.

---

## 2. What the data says

### 2.1 The scale and the app disagree (the main finding)

| | kcal a day |
|---|---|
| Formula maintenance (revised Harris–Benedict × "very active" 1.725) | about 4,350 |
| Target the app now shows (after the user applied the existing correction, which stopped at its 20% limit) | about 2,680 |
| What the user logged on complete days | about 1,950 |
| The app's own estimate of what the user burns | about 3,600 |
| What the scale and the logs imply together ("working maintenance") | about 1,950 |

So the app shows about **730 kcal "left" every day**, and its own net-calorie estimate implies a loss near 1.5 kg a week (the goal itself asks for 0.75). Over ten weeks the weight has not moved: about -0.04 kg a week (95% interval -0.16 to 0.00). The existing "expected vs actual" check did notice. The user applied its correction, it hit its 20% cap, and the gap that remains is more than twice the size of the cap.

**What is causing it.** The data cannot separate three causes, so the plan treats all three:

1. **The burn is set too high.** The activity level is "very active" for someone averaging 5,500 steps. The app's BMR formula runs about 10% above Mifflin–St Jeor on this profile, and Mifflin was the most accurate equation in a systematic review of obese and non-obese adults ([Frankenfield 2005](https://pure.psu.edu/en/publications/comparison-of-predictive-equations-for-resting-metabolic-rate-in-/)). With Mifflin and a typical activity multiplier, maintenance for this person comes to about 3,100 to 3,500.
2. **The logs are partly incomplete.** Doubly-labelled-water studies find self-reported intake falls well short of true intake in people with obesity ([2001 review](https://pubmed.ncbi.nlm.nih.gov/11348556/)), by 33 to 47% in some obese groups according to figures quoted in a 2001 study (I did not re-read the original papers). Against a Mifflin-based maintenance the logs here would be about 55 to 65% complete, which sits inside that range. The data's own hint: on weekends, days with two or more main meals logged average only about 1,000 to 1,100 kcal, which is not plausible as a whole day for this person.
3. **Noise.** Small here. Daily weight scatters about 0.5 kg around its trend, which is why ten weeks is long enough to see "flat".

**What the plan does not do:** tell the user their logs are wrong. The app already calls the corrected figure "working maintenance", which is the honest name: it is whatever eating, as logged, keeps this person's weight steady, whatever the reason.

**Why the app's fix did not work.** The existing check limits a correction to ±20% of the formula, and the new weekly-learning plan (`adaptive_calories_plan.md`) limits it to ±100 kcal a week. Neither can close a gap of more than 50%. The formula has to be right first.

### 2.2 Weight: noisy, flat, and best forecast by a smoothed level

- Daily weight scatters about 0.5 kg. Mondays and Tuesdays read about 0.1 to 0.3 kg higher than Thursdays and Fridays, as other studies find weights peak early in the week ([Orsama 2014](https://pubmed.ncbi.nlm.nih.gov/24504358/); [Racette 2008](https://pubmed.ncbi.nlm.nih.gov/18551108/)).
- Weekly weight change barely tracks weekly logged intake (correlation 0.15 across 14 weeks). Next-day weight moves with the previous day's carbs and steps (about +0.3 each, 46 to 51 days): likely water, not fat, and only a hint at this sample size.
- Weight fell about 4 kg from late summer to mid-October, then stopped. That was before the "aggressive" goal began, so the flat stretch is not a result of it.

**Forecast backtest** (smoothed level, trend, damped trend and goal pace, from weekly starting points, mean error in kg):

| Method | 14 days ahead | 28 days ahead |
|---|---|---|
| **Flat: mean of the last 10 days** | **0.42** | **0.64** |
| Trend damped to one third | 0.58 | 0.76 |
| Straight 28-day trend | 0.99 | 1.66 |
| Robust (Theil–Sen) trend | 1.54 | 2.39 |
| **The goal's own pace (-0.75 kg a week)** | **1.64** | **2.78** |

Only one conclusion is firm: **the goal-pace line is the worst forecast, by far.** The other rows come from 8 and 6 overlapping starting points in a flat stretch, where a flat forecast wins by construction, so they show direction, not a ranking.

### 2.3 Logging: a new regime, in bursts

| Period | Days with food logged |
|---|---|
| First month | about 2 in 3 |
| May to October | 7% to 65% a month, with gaps of 8, 12 and 14 days |
| Last 8 weeks | about 90%, and on every day not marked sick |

- Logging has run in bursts of 2 to 6 weeks, each ending in a gap of 1 to 10 weeks. The current burst is the longest.
- The last 8 weeks followed several releases at once (reminders, nudges, sick days, widgets), so the change cannot be credited to any one of them.
- In the three collapses, food logging had fallen over the weeks before. Today food logging holds, but **activity is drifting**: on days not marked sick, the weekly score fell from the mid-50s to the mid-20s, gym sessions from 6 a week to 2, and steps from about 8,100 to about 2,600 (the last week is partial, and may be a holiday effect).

### 2.4 Weekends

- Eight of nine sick-marked days are Saturdays or Sundays, three of four episodes exactly Saturday plus Sunday. This could be illness, but it is also what a wish for a planned day off would look like. The app cannot tell which.
- On weekends not marked sick, steps are much higher (about 9,400 against 5,300 on weekdays) and gym is lower (about 38% against 69%).
- Fridays and Sundays have the lowest mean scores (about 35), and 6 in 10 of the F days fall on Friday to Sunday.

### 2.5 The score does not fit this person

| Rule | This user |
|---|---|
| Bed by 23:30 (10 points) | Met on **0%** of days. Median bedtime is about 00:30 |
| Wake by 07:00 (8 points) | Met on about 5%. Median wake time is about 08:00 |
| 7 hours or more (12 points) | **Met on 74% of nights**, and the sleep score averages 12 of 30, so this is the only sleep rule that ever pays |
| Dinner before 21:00 | Met on about 19% of days. Median dinner is about 22:45, and 68% start after 22:00 |
| Protein for "lose + build muscle" at 1.6 to 2.0 g per kg of body weight | More than twice what is eaten (about 90 g). **Reached on 0% of days** |
| Steps of 8,000 | Met on 16% of days |

The mean score is 46. About 8 in 10 days are D or F, for someone who logs every day and trains four times a week. Averages by category: diet 13.5 of 35, fasting 1.9 of 10, workout 18.7 of 35, sleep 9.8 of 30.

The sleep problem is a mismatch of rules, not of sleep: duration is healthy, timing is late but fairly steady (standard deviation about 80 minutes). Sleep regularity predicted mortality at least as well as duration in one large cohort ([Windred 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC10782501/); observational, older adults). Late dinner is a fair target on research grounds, since late lunch eaters lost less weight in a 20-week programme ([Garaulet 2013](https://www.nature.com/articles/ijo2012229), observational), but a fixed 21:00 cannot be reached from 22:45 in one step.

### 2.6 What does not predict much

| Question | Result | Weight |
|---|---|---|
| Does yesterday's score predict today's? | No. A bad day follows a bad day 41% of the time and a good one 42% | Clear |
| Does the weekday help? | A little: error about 12 points against 15 for the plain average | Small sample (43 days) |
| Does a gym day predict a gym day? | 62% against 45% | About 70 days |
| Did a fall in weekly logging warn of lapses? | Logging fell by 2 or more days a week before each of the three collapses. 5 of the 6 weeks flagged were followed by one | Three episodes: a hint |

With about 50 usable days, only **weekly rhythms** can be predicted. Anything finer would be guessing.

### 2.7 Nudges

- About 5 a day were sent. The bedtime and dinner reminders at fixed times were ignored about 89% and 82% of the time. They are booked separately from the other nudges, so the "rest after 3 ignored" and daily-cap rules never apply to them.
- The one reminder tied to a state, a sleep timer left running, was acted on 10 of 17 times.
- **The "acted" figure cannot tell us whether nudges work.** For the drinks check the code counts every one as acted, and for the evening log nudge it counts any meal logged that day, which is true for a daily logger. Only 25 nudges are in the holdout comparison, so there is no usable evidence either way.
- Only 10 of 277 were AI-written, which fits the token-limit problem fixed in v4.42.

### 2.8 Data quality

| Problem | Detail |
|---|---|
| Sleep timer left running | 3 nights saved at 71, 45 and 13 hours. There is no cap |
| Backup file contains **live API keys** | In plain text, in the file the user is encouraged to keep and share |
| Water | The goal (30 ml per kg of actual weight) is well over 3 L and the user logs about 0.4 L a day, meeting it on 4% of days. Either water is tracked elsewhere or the goal is pegged to actual body weight |
| Free-text workouts | Used on 19 days, nearly always the plain "Gym session" (the one-tap path) |

---

## 3. Predictions: what is feasible, and how to show it

| Prediction | Feasible? | Shown as |
|---|---|---|
| **Weight in 2 to 4 weeks** | Yes, as a smoothed level with a damped trend | "Around your current weight, give or take 1 kg", never a line pointing down |
| **Time to the target weight** | Only from the person's own working maintenance | A scenario table, not a date: "if you eat X, about Y weeks" |
| **Tomorrow's score** | Weakly, by weekday | Not shown as a number. Used inside nudges ("Fridays are your lowest") |
| **Lapse risk** | Weakly, from falling activity or logging over three weeks | A private check-in, not a risk score |
| **Bedtime, dinner time** | Yes: the person's median predicts the next one within about an hour | Reminder times that follow it |

**Rules for any forecast:**
1. Never extend a trend line, and never show the goal pace as a prediction.
2. Show a range, from the person's own scatter (about ±1 kg).
3. Show how many weigh-ins it rests on, and stay hidden under 8 in 4 weeks.
4. Time to target comes from working maintenance, not from the formula.

**Time to reach the target** for someone with about 25 kg to lose, if a deficit were real and held steady (an illustration, not this person's plan: it assumes maintenance falls 15 to 20 kcal a day for every kg lost, a simplified version of the dynamics in [Hall 2011](https://pubmed.ncbi.nlm.nih.gov/21872751/), which also shows why the 7,700-kcal rule overstates long-run loss):

| Daily deficit below true maintenance | With the 7,700 rule only | With maintenance falling 15 kcal/kg | With 20 kcal/kg |
|---|---|---|---|
| 500 | 57 weeks | 108 weeks | **never** (levels off about 1 kg short of the target) |
| 750 | 38 weeks | 53 weeks | 64 weeks |
| 1,000 | 28 weeks | 36 weeks | 40 weeks |

To reach the target in 26 weeks would need about 1 kg a week; in a year, about 0.5 kg a week. The first is beyond the "aggressive" setting in practice, and the second needs a real deficit near 750 kcal.

---

## 4. The plan

### Phase 0: Trust and safety (small, do first)

| Change | Why |
|---|---|
| **Leave API keys out of JSON backups**, and say so on the backup screen. A restore keeps the keys already on the phone | The backup file holds both keys in plain text (§2.8). Also close the same gap in Android's own backup |
| **Cap the sleep timer**: above 14 hours, ask before saving; above 20, discard. Remove or flag nights over 14 hours from scoring | 71 and 45 hour nights are in the data (§2.8) |
| **Measure nudge results honestly**: count the drinks check and evening log as "seen", not "acted", and keep a larger holdout | The present figure shows nothing (§2.7) |

### Phase 1: Make the numbers true ("Reality check")

| Change | Detail |
|---|---|
| **Calorie formula: Mifflin–St Jeor** | About 10% lower BMR for this profile. Existing users get a one-tap "recalculate your targets", never a silent change |
| **Suggest the activity level from what is logged** | Median steps and gym minutes over four weeks point to "light" or "moderate", not "very active". Offer it; keep the user's choice if they decline |
| **Let the correction go beyond 20% when the evidence is consistent** | At least 6 weeks, at least 40 weigh-ins and complete days, confirmed with one tap and a plain explanation. This amends `adaptive_calories_plan.md` §4.1, whose limits cannot close a 50% gap |
| **A "Reality check" card** | After 4 weeks: "Your logs and weight suggest you keep your weight at about X kcal. The app's estimate is Y." Three plain explanations: activity level, unlogged food, normal variation. One suggested action for each |
| **Flag implausible days** | "Saturday: 1,000 kcal logged. Anything missing?" before a low day shapes the maths. Mark such days as "partly logged" and leave them out of the working-maintenance calculation |
| **Plateau detector** | 6 weeks flat against an expected loss: a calm message and the options (re-check the activity level, tighten logging for a week, consider a diet break), never "eat less" |
| **Weight forecast card** | The smoothed level, a range, the number of weigh-ins, and the scenario table from §3 |

### Phase 2: Scores and targets that fit the person

| Change | Detail |
|---|---|
| **Sleep: duration and regularity, in the person's own window** | Points for 7 hours or more, and for bedtime and wake time within about 45 minutes of their own median. "Bed by 23:30" stays as an optional stretch goal that moves 15 minutes earlier at a time |
| **Dinner: a stepping target** | Start from the median (22:45), aim 15 minutes earlier each week. Keep the research-backed message (observational) |
| **Protein on adjusted body weight** | ESPEN's fact sheet uses 1.0 to 1.5 g per kg of adjusted weight (the weight at BMI 25 plus a quarter of the excess), and 1.2 to 1.5 for weight loss ([ESPEN](https://www.espen.org/images/files/ESPEN-Fact-Sheets/ESPEN-Fact-Sheet-Nutritional-risk-OMM.pdf)). For this person the adjusted weight is about three-quarters of the actual weight, so the protein target falls by roughly 45% (**to about 110 to 140 g**). A 2024 meta-analysis reported muscle gain above 1.3 g per kg and loss below 1.0 (found in a search; I did not open it). Suggest protein from the person's own frequent foods |
| **A grade that can be won** | Show the fixed grade beside "better than X% of your last 30 days", so a person who has doubled their logging and training sees movement |
| **Water goal** | Cap or rebase for high body weights, and ask once whether water is tracked elsewhere |

### Phase 3: Rhythms and engagement

| Change | Detail |
|---|---|
| **A planned "rest day"**, separate from a sick day | Keeps the streak, takes no score, adds no "feel better" prompt. Ask once ("Your weekends often look like days off: want a rest-day option?"), never assume |
| **Weekly rhythm card** | "Fridays and Sundays are your lowest. Your weekends are your highest steps." One if-then plan for the weakest day |
| **Reminders that follow the person** | Bedtime and dinner reminders default to the person's own median times, and any reminder ignored more than 80% over two weeks asks whether to move or stop it |
| **A cap on nudges** | From about 5 a day toward 3, keeping the ones tied to an action |
| **Drift check-in** | Three weeks of falling activity or logging: one gentle, private message with a smaller goal, in place of waiting for a lapse |

### Phase 4: Measure it on the phone

| Change | Detail |
|---|---|
| **A "Your patterns" screen** | The findings in §2 that matter for one person, computed on the phone from their own logs: weekday and weekend, sleep window, dinner time, forecast and range |
| **A replay harness for tests** | A synthetic generator that reproduces these statistics (noise, weekly rhythm, partial logging, a flat stretch), because the real backup must never be committed |
| **Success measures, per person, on the phone** | The gap between expected and observed weight change; the share of D and F days; the nudge ignore rate; weekly drift |

---

## 5. Constraints

- **Everything runs on the phone.** No telemetry, no uploads of any kind. Insights are computed from the person's own logs.
- **The real backup stays out of the repository.** It is now ignored by git, and it contains live API keys, which the user should rotate.
- **Changes to the calorie formula affect every user.** They need a migration screen, not a silent change, and tests against the old values.
- **No claims the data cannot back.** The app says "your logs and weight suggest", never "your metabolism is" or "you are under-eating".

---

## 6. Decisions for you

| Decision | Recommendation | Why |
|---|---|---|
| Switch the calorie formula to Mifflin–St Jeor | **Yes, with a one-tap recalculation** | Better validated, and about 10% lower here |
| Suggest an activity level from steps and gym minutes | **Yes, as a suggestion** | "Very active" at 5,500 steps accounts for much of the gap |
| Allow corrections beyond 20% | **Yes, only with 6 weeks of consistent data and a confirmation** | The current limit cannot close this gap |
| Rest day as its own feature | **Yes, after asking the user** | 8 of 9 sick days fell on weekends |
| Personal sleep and dinner targets | **Yes, keeping the old targets as stretch goals** | The fixed rules are out of reach for this person |
| Number of nudges | **Cap near 3 a day** | About 5 a day, with a third ignored |
| Ship Phase 0 alone first | **Yes** | Small, and removes the key leak |

---

## 7. How to test it

- **Replay:** run the proposed formula, forecast and score changes over the real backup (locally, never committed) and over synthetic users with a known true maintenance. Acceptance:
  - the expected weekly change for this user falls within 0.3 kg of the observed change;
  - the forecast's 14-day error stays at or under 0.5 kg;
  - no day scores worse under the personal rules than a person who did nothing.
- **Edge cases:** a person who loses weight on schedule (the formula must not be "corrected" away from a working one), partial logging, a gain goal, under-18s, and no weigh-ins.
- **Migration:** old backups restore; recalculated targets match the new formula; the user can return to the old one.

---

## Limits

- One person, about 50 dense days, many app changes at once. Treat each finding as a hypothesis to check on more data.
- The data cannot say why the scale and the logs disagree. The plan covers all causes and claims none.
- Observational studies (meal timing, sleep regularity, weekday rhythm) are cited for direction, not proof. I could not confirm the exact figures in the original Lichtman 1992 paper; the 33 to 47% range comes from a later study that cites it.
- The time-to-target table is a simplified model, not the full dynamic model.

## Sources

Checked 2026-12-24.

- [Frankenfield, Roth-Yousey, Compher 2005](https://pure.psu.edu/en/publications/comparison-of-predictive-equations-for-resting-metabolic-rate-in-/): Mifflin–St Jeor within 10% of measured in more adults, obese and not, than the other equations. A [2003 validation](https://pubmed.ncbi.nlm.nih.gov/12963943/): over 10% off in 22% of people with Mifflin and 33% with Harris–Benedict.
- [Validity of self-reported energy intake against doubly labelled water (2001)](https://pubmed.ncbi.nlm.nih.gov/11348556/): under-reporting is found in several groups, including obese people. The 33 to 47% range is quoted from a separate 2001 study of lean and obese women that cites Lichtman 1992; the originals were not re-read.
- [Hall et al. 2011, Lancet](https://pubmed.ncbi.nlm.nih.gov/21872751/): weight responds slowly, with half-times of about a year, and the 3,500-kcal rule ignores adaptation. Later commentary (Hall and Chow 2013; Thomas 2013) makes the same point: not re-read.
- [Windred et al. 2024, Sleep](https://pmc.ncbi.nlm.nih.gov/articles/PMC10782501/): sleep regularity predicted all-cause mortality at least as well as duration (UK Biobank, observational).
- [Garaulet et al. 2013, Int J Obes](https://www.nature.com/articles/ijo2012229): late lunch eaters lost less in a 20-week programme (observational, n = 420).
- [ESPEN fact sheet](https://www.espen.org/images/files/ESPEN-Fact-Sheets/ESPEN-Fact-Sheet-Nutritional-risk-OMM.pdf): protein of 1.0 to 1.5 g per kg of adjusted body weight, and an ESPEN/UEG guideline's 1.2 to 1.5 for weight loss. The muscle thresholds come from a 2024 meta-analysis I did not open.
- [Racette 2008](https://pubmed.ncbi.nlm.nih.gov/18551108/) and [Orsama 2014](https://pubmed.ncbi.nlm.nih.gov/24504358/): weekend eating and the weekly weight rhythm.
- [Burke, Wang, Sevick 2011](https://pubmed.ncbi.nlm.nih.gov/21185970/) and [a digital self-monitoring study](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7156825/): adherence to logging declines over time, and consistent logging goes with more weight loss.
- [Nahum-Shani et al., just-in-time adaptive interventions](https://pmc.ncbi.nlm.nih.gov/articles/PMC5364076) and [Mehrotra et al. 2016](https://discovery.ucl.ac.uk/1502364/1/CHI16.pdf): fitting support to the person's state and receptivity.

Related plans in this repository: `adaptive_calories_plan.md`, `ai_usage_plan.md`, `ai_nudges_plan.md`, `body_goal_net_energy_plan.md`.
