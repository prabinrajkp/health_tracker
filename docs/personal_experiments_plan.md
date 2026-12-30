# Personal experiments — coin-flip days

"Does this habit actually do anything for me?" Four weeks, a coin flip for each pair of days, and a reveal that shows your own nights as dots. It is allowed to say "nothing clear showed up", and it still leaves you knowing something.

**Status:** built in v4.44. This is the second version of the plan: the first (two weeks before, two weeks during) is replaced, and the reasons are in the next section. "What shipped" is at the end, with where the build differs.

| A habit day, running | A finished test |
|---|---|
| ![An experiment running, on a habit day](img/experiment_running.png) | ![The result of a finished experiment](img/experiment_result.png) |

Both pictures are the real screens, drawn from invented data.

---

## What was wrong with the first version

I went back over it against the real backup and a simulation. It failed in five ways.

| Fault | Why it mattered |
|---|---|
| **It was a wait, not an experience.** Tap Start, nothing for 14 days, then a paragraph of caveats | The likeliest ending ("no clear difference") was an anticlimax, and nothing in the middle gave a reason to open the app |
| **Before and after is the weakest design for a drifting person.** Bedtime and wake time slide over the months, and people start experiments after a bad stretch | It needed two extra rules (regression to the mean, trend already under way) to stay honest, and those rules only catch big cases |
| **The simulation says so.** 2,000 invented people with no effect at all, nights that depend a little on the night before | Before and after called a clear difference for **10%** of them with no drift, **16%** with slight drift and **31%** with strong drift. It should be 5% |
| **It might never appear.** It wanted two well-logged fortnights, no recent sick day and the stepping dinner target off | On a person who logs in bursts it would sit locked for months |
| **Stale text.** "Build the weekly check-in first" | That plan is parked |

## The replacement: coin-flip days

Split the next four weeks into **pairs of days**. In each pair a coin decides which day is the **habit day** and which is a **normal day**. At the end, compare the two kinds of day inside each pair.

Because the coin, not the person, decides which day gets the habit, drift, a bad week or a season hits both kinds of day alike. No baseline, no trend rules, and it can start with very little history.

Same simulation, same invented people:

| | Before and after (28 days) | Coin-flip days (28 days, 14 pairs) |
|---|---|---|
| A clear difference called when there is none (no drift) | 10% | **5%** |
| … with slight drift | 16% | **5%** |
| … with strong drift | 31% | **5%** |
| A real effect of 1.2 standard deviations found, at 80% adherence, if the habit never happens on a normal day | about 2 in 3 | about 2 in 3 |

Fewer pairs find fewer real effects (about half at 10 pairs), so the test is 14 pairs, 28 days. Only **half of those days ask anything of you**.

## What it feels like

1. **Offer** (Patterns). *"Does an earlier dinner change how long you sleep? Dinner by 9:15 PM on half of the next 28 days, chosen by coin flip."* Three choices, each with a plain "what it measures".
2. **Guess first.** One tap: *I expect more sleep / about the same / less.* It is kept, and shown back at the end.
3. **A row inside Today's Next card, not a new card.** *"Experiment · habit day: dinner by 9:15 PM"* or *"Experiment · normal day: eat as you usually do"*. It ticks by itself when the logs show it was done. Nothing else is shown about how it is going.
4. **A sealed outcome.** While it runs, Patterns shows the 28 days as dots: today and earlier days revealed as habit or normal, later ones as "?", and a count of pairs complete. No running totals, so a good or bad week cannot steer anyone.
5. **One notification, on habit days only,** an hour before the cutoff, in the words of the experiment. Never on a normal day.
6. **The reveal.** A question on Today ("Your experiment has finished"), then a picture of the person's own nights (below), a likely range, and their guess.
7. **The lab book.** Finished tests stay in a short list: what was tried, what came out, whether it was kept. No points, no badge.

```
Dinner by 9:15 PM — your result                      You guessed: more sleep

 each line is one pair of days          normal day ○ ── habit day ●
 pair 1    ○────────●                      6.4 h → 7.2 h
 pair 2        ●──○                         7.0 h → 6.7 h
 …
 On habit days you slept 7.1 h. On normal days, 6.8 h.
 That is 18 minutes more, and the likely range is 12 less to 48 more.

 Nothing clear showed up.
 What you can say: any gain is probably under 50 minutes. A test this size
 finds differences of about 50 minutes or more, so a smaller one may be there.

 [ Keep it ]   [ Drop it ]   [ Try another ]
```

## The menu

Three experiments, each with **one outcome fixed in advance** and measured from the logs, never ticked by hand.

| # | Habit day | Outcome | Offered when |
|---|---|---|---|
| 1 | **Earlier dinner:** dinner starts by a cutoff, 45 minutes before the person's usual (rounded to a quarter hour, never before 17:30) | Hours slept that night | 4 or more dinners logged in the last 14 days, 7 or more nights of sleep logged, an adult, calories not hidden |
| 2 | **A walk after dinner:** the post-dinner walk is ticked | Bedtime that night | The walk was done on fewer than half of the last 14 days, and 7 or more nights logged |
| 3 | **An earlier night:** asleep by a cutoff, 45 minutes before the usual (quarter hour, never before 21:30) | Steps the next day | 7 or more nights and 7 or more days of steps in the last 14 |

When one is not on offer the card says why and what unlocks it ("Log 3 more dinners") instead of vanishing. Not offered within 3 days of a sick or rest day, or 3 days after the last test.

**Left off, and why:** breakfast and the diet score (the score already pays for it); any score as an outcome (scoring can change between the two kinds of day); phone-away-before-bed (screen time exists only while the sleep timer runs, and "effective sleep" subtracts it, so the answer is partly arithmetic); weight, calories or fasting as an outcome (too noisy, and such tests push towards eating less).

**Safety:** no dinner experiment under 18 or with calories hidden. The start screen asks to skip the dinner one if the person takes medicine with food or has a condition that affects eating.

## How a test runs

- **Schedule.** The day after Start is day 1. Pair *i* is days 2*i*+1 and 2*i*+2. A seeded coin picks the habit day in each pair, 17 pairs drawn at Start (14 needed, 3 spare). The seed is stored, so the draw never changes.
- **The unit is a pair.** Outcome for a habit day D is read from day D + 1 (sleep rows are dated by wake-up day, so dinner on D is read from the sleep row of D + 1; steps from D + 1 once that day has ended).
- **A pair is lost** if any of its days, or an outcome day, is a sick or rest day, or an outcome is missing. Spare pairs replace lost ones, so a test lasts 28 days, and at most 34 days if pairs are lost.
- **Ready** when 14 pairs are usable, or all 17 are settled. Stop early any time.
- **Done is measured**, not asked: dinner time at or before the cutoff, the walk ticked, bedtime at or before the cutoff.

## How the result is read

- **Analysis is by the coin, not by what was done** (intention to treat). Habit days are compared with normal days whether or not the habit happened, because people keep a habit on the days that go well anyway.
- **The test:** the paired differences, flipping each sign in every possible way (an exact test, up to 2¹⁷ flips, so the answer is the same every time it is opened). **Clear** needs all of: p below 0.05; a 95% range (a *t* interval on the 14 differences) that does not include zero; a difference of a useful size (20 minutes of sleep, 30 minutes of bedtime, 1,000 steps); and the two kinds of day actually differing.
- **"The two kinds of day actually differed":** the habit was done on at least 60% of habit days **and** at least 30 percentage points more often than on normal days. Otherwise the ending is **Not tested** ("the two kinds of day looked alike"). Fewer than 8 usable pairs is also Not tested: with fewer than 6, p below 0.05 cannot happen at all.
- **The three endings:** *Clear difference* (either direction, said as plainly), *Nothing clear*, *Not tested*.
- **Detectable difference, always shown:** about 2.8 × the spread of the paired differences ÷ √pairs, in the person's own units, with the sentence that smaller effects can be missed.
- **What can be ruled out:** the better end of the likely range. "Any gain is probably under 50 minutes" is a result, and it is what makes "nothing clear" worth reading.
- **Wording:** "on habit days you slept…", never "caused" or "proved".

## What it uses and what it changes

| Piece | Change |
|---|---|
| The maths: schedule, pairs, exact test, range, endings, offers (pure) | new `services/experiments.js` |
| Reading logs, start, stop, decide, history | new `services/experimentStore.js` |
| Offer, running and result, plus the lab book | new `components/ExperimentCard.jsx`, in `components/PatternsView.jsx` |
| The row in the Next card | `pages/Today.jsx` |
| `experiment_result` question, snoozed 7 days | `services/prompts.js`, `components/TodayPrompt.jsx` |
| The habit-day notification, and the matching `evidence` nudge silenced while it runs | `services/nudgeFacts.js`, `services/nudgeEngine.js` |
| Both new config keys (`experiment`, `experiment_history`) | `services/backupSafety.js` (`DATED_RULE_KEYS`) |

An experiment **never changes scoring**: it writes nothing to `personal_targets`, `score_weights` or any dated rule. The stepping personal dinner target is no longer a clash, because it moves both kinds of day alike.

## Phases

1. **The maths and its simulation.** No screen. "Clear" on 2,000 no-effect people must be at most about 6% under drift, and at least about 65% for a 1.2-standard-deviation effect at 80% adherence.
2. **Start, run, stop,** with the Patterns card, the Today row, the notification and the backup keys.
3. **The result,** the question, the picture, keep or drop, the lab book.

## Decisions I made

| Decision | Choice | Why |
|---|---|---|
| Design | Coin-flip pairs, not before and after | The simulation above |
| Length | 14 pairs, 28 days | 10 pairs finds 50% of real effects; 14, 71% |
| Where it is shown | Patterns card and one row in Today's Next card | A new Today card would break the one-screen-one-question rule |
| Notification | Habit days only | A normal-day notification would carry no information |
| Points or badges | None | A reward for starting would reward the wrong thing |
| Under 18, calories hidden | No dinner experiment | Dinner timing sits close to fasting advice |

## Limits

- **Four weeks finds only large effects.** About one standard deviation of your own day-to-day spread, roughly 50 minutes of sleep. The card says so every time.
- **One person, one season.** No control group, and an effect can differ in winter.
- **Carry-over:** a habit day can leak into the next day. Pairs of adjacent days make that a small, even bias, not a large one.
- **"Sleep hours" is time in bed** from the timer or the entered times. Steps depend on the phone being carried. The walk is a tick.
- **Competitors:** Oura describes an [Experiments feature](https://ouraring.com/blog/oura-experiments) (a limited-time test of one habit, ending in a report). I could not confirm its method, and I did not open the other apps in the search results.
- **No usage data.** Whether people keep going to day 28 is a guess until it is run.

---

## What shipped in v4.44

Everything above is in the app. The numbers in the table are from the build's own analysis function (`analysePairs`), 1,500 invented people each, so they are the real rates and not a sketch: a false "clear difference" **5.3%** at every level of drift, and a 1.2-standard-deviation effect at 80% adherence found **66%** of the time (82% at 1.5, 39% at 0.8). **That assumes the habit never happens on a normal day.** When it does, and carries the effect, the same effect is found about half the time at a 10% slip and a third at 25%; and the result card's "a test this size finds differences of about X" is understated by the same factor. See [experiments_within_reach_plan.md](experiments_within_reach_plan.md), which also fixes the card. The test suite runs the same simulation and fails if false results pass 7.5% or a real effect falls under 60%.

### Where the build differs from the plan

- **The notification reuses the `if_then` kind** with a detail of `experiment`, instead of a new entry in `IF_THEN_OPTIONS`. It is never reworded by the AI, is booked three days ahead from the coin (not from today's facts), and replaces the weekly plan's nudge on a habit day. The notification engine keeps reminders two hours apart, so on a busy evening it can arrive in the late afternoon, still before the cutoff.
- **The row on Today opens the place to do it** (Add Meal on dinner, the Move tab, the Sleep tab) and ticks when the logs show the habit was done. For the walk it does not save anything itself, so the walk's minutes and the score go through the normal workout path.
- **`patternDays` was not touched.** The plan said to extract one row builder for it and the experiments. The experiments have their own reader, so the Patterns evidence code keeps its old behaviour (including reading a day with no steps as 0).
- **The result is recomputed from the logs each time it is opened,** which is safe because the test is exact and the seed is stored. It is written into the lab book only when the person decides.
- **Dinner experiment with the stepping dinner target on:** allowed, because both kinds of day move together.
- **Early stop:** with 8 or more full pairs it still reads out. With fewer it says it was stopped.
- **No weekly check-in hand-off,** since that plan is parked.

### On the real backup

`offersFor` was run on the 24 December backup at six dates. All three experiments were on offer at four of them. At one they were locked for a sick-marked stretch, and at one for a single missing night of sleep, each with the reason shown. The replay also caught a mistake: a sick day dated after the day being checked was counting as recent, so the pause now looks only at days up to today.

### Things to watch
- Nothing is known yet about how many people reach day 28. `experiment_history` shows how many finish and how many are kept, on the phone only.
- A restore ends a running test (it points at logs the backup does not have) and says so.
