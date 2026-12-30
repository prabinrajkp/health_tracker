# Experiments within reach — notifications, a sheet on Today, and plans from your own past

An experiment that runs four weeks only works if a habit day is easy to *do* and easy to *finish*. In v4.44 it lives in a thin row inside the Next card and a card in Patterns. This plan puts it where you already are: a notification you can act on with one tap, a sheet on Today that does the thing, and times and plans taken from your own history, with a free AI model used only for small, checkable choices.

**Status: built in v4.45, all four phases.** The pictures below are the real app on an Android emulator, on invented data (the last call was booked by the app's own planner and fired with the app closed). The plan underneath is kept as it was written, so you can see what changed on the way: [what shipped, and where it differs](#what-shipped-in-v445).

| Notifications | The sheet on a habit day | Planning from your own past |
|---|---|---|
| ![A last call booked by the app's planner and posted with the app closed, with its button](img/experiments_within_reach_notifications.png) | ![The habit-day sheet over Today](img/experiments_within_reach_sheet.png) | ![The start sheet: guess first, then the reasons](img/experiments_within_reach_planning.png) |

---

## The verdict first

**Worth building, and the hard part is not the AI or the buttons.** Two things decide whether a test reaches day 28: whether the habit day asks for something reachable, and whether finishing it takes one tap. The first comes from your history; the second from the sheet and a notification button.

**One finding to say plainly.** I ran the planning rules below on a real backup (§4). For that person, none of the three tests could show an effect smaller than about two hours of sleep, because their nights vary by about 80 minutes. The honest preview in picture 3 would have said "unlikely to show anything" for all three. So the plan adds that preview and a gate. It protects people like that from four wasted weeks, and it makes the sheet and buttons matter most for people with steadier nights.

## Where v4.44 falls short

Checked in the code.

| Surface | Today | Gap |
|---|---|---|
| Today | A one-line row **inside the Next card**. Tapping opens Add Meal, the Move tab or the Sleep tab | **It vanishes whenever a Today question replaces the Next card** (a night to save, a light day, an offer). Nothing to "finish" there, and no way to say "not today" |
| Notification | One plain message at the cutoff minus an hour, placed by an engine that keeps notifications two hours apart, so it can land mid-afternoon. Never reworded | Not timed to when you open the app, no button, the same words each time |
| The cutoff | Your usual dinner or bedtime minus 45 minutes | Arbitrary. It may be a time you have never reached |
| The offer | Three fixed questions in Patterns only | Nothing brings a new test to Today, no reason given, no preview of what four weeks can show you |
| The result card | "A test this size finds differences of about X" | **Understated.** It assumes the habit is done every habit day and never on a normal one. The true figure is larger by 1 ÷ (done rate minus slip rate), often 1.5 to 2.5 times |
| Dinner time | Experiments read the first dinner item | **A dinner time edited by hand is ignored.** Scoring reads `meal_times.dinner` first, and so should they |
| Finishing | A Today question, then a trip to Patterns | Two hops |

## 1. The sheet

A bottom sheet on the existing `BottomSheet`, opened by the Today strip, by a notification tap (`/?experiment=1`, as `/?meal=dinner` works today), by the Today offer (§3), and once a habit day on its own.

**Its own place on Today.** The row moves out of the Next card into a slim strip below the Next card or whichever question is showing, so a question can no longer hide it. The sheet may open over a question; closing it shows the question.

**On a habit day it shows** the habit and time left, what you usually do, your pair, and why this time. It does **not** show the next days' draws: knowing tomorrow is a normal day would let a late night move there.

| Experiment | Primary button | What it writes | Notes |
|---|---|---|---|
| Earlier dinner | **Starting dinner now** | Stamps `meal_times.dinner` with the time of the tap. Add Meal later keeps it (it stamps only an empty slot) | **Log what I am eating** opens Add Meal on dinner |
| A walk after dinner | **I walked**, your usual length first | Reads today's workout row, then `saveWorkout` with the walk ticked and minutes, so steps and exercise survive | The walk has no cutoff. Its window runs from about half an hour after your usual dinner to an hour before your usual bedtime, and the sheet says "this evening" |
| An earlier night | **Start sleep timer now** | `startSleepTimer()`, which also cancels tonight's bedtime reminder | The test reads the bedtime logged when the timer stops |

The test still reads *what the logs say*. A button never records "I did it"; it only makes the real log quicker. Past the cutoff the sheet says so plainly and offers no scolding.

**Not today** closes the sheet, stops the day's reminders and **counts as not done**. The pair stays in. See §5 for why.

**Opening by itself** needs all of: a habit day; not done; past the heads-up hour; before the cutoff (the walk window for the walk); not yet shown today; no other *sheet* open; the app just opened or returned to; the setting on. Never on a normal day.

**Finishing the test** moves to the sheet too: "Your experiment has finished" opens a result sheet on Today (the same picture, a likely range, Keep or Drop), not a trip to Patterns.

## 2. Notifications

| Notification | When | Says | Rules |
|---|---|---|---|
| **Heads-up** | The hour you usually use the app, before the cutoff (§4) | "Tonight is a habit day: dinner by 9:15 PM. You have eaten by then on 5 of your last 28 days." | Habit days only. Planning, so it may be reworded (§6) |
| **Last call** | About 55 minutes before the cutoff (dinner); 45 before the cutoff (bedtime); about an hour after your usual dinner start (walk) | "Dinner by 9:15 PM. 55 minutes to go." **[Starting dinner now] [Open]** | Habit days only. Placed in a tight window or dropped. Skipped when the habit is already *logged* at planning time |
| **Result ready** | The morning after the last pair settles | "Your experiment has finished." | Booked for the nominal day and rebooked at each open to the real one |

- **The buttons.** The listener already receives an `actionId`, and, better, the app already posts some notifications from its own Android code (`NudgeAlarmReceiver`) and already keeps taps made while it is closed in an inbox file (`WidgetStore`) that `widgetInbox.js` writes to the database at the next open. So the last call can carry its button through that path, and the tap is saved **with the app closed**, stamped with the tap's own time. Early night reuses the existing `sleep_start` item. Dinner and walk add two item kinds. Phase 3, with an emulator test.
- **A booked notification cannot know that dinner has started.** Every open and every sheet button replans and cancels the rest; one already booked can still arrive if you started without opening the app.
- **On early-night habit days the usual bedtime reminder is dropped,** as the dinner reminder is on dinner habit days in v4.44. Otherwise the two would sit within two hours and the last call would be dropped.
- **Never on a normal day, in quiet mode, or on a sick or rest day.** Habit-day reminders stay outside the day's nudge budget, as in v4.44, and a switch on the experiment card turns them off without ending the test.
- **Why two:** the heads-up is for *planning* (dinner is still a choice); the last call is for *doing*. On one real backup bedtime and dinner reminders were acted on about one time in ten, while a do-it-now nudge such as "log your day" was acted on most of the time.
- **Offering a test is never a notification.** It is a pull (§3).

## 3. Bringing a new test to Today

Nothing does today. Add an **`experiment_offer` Today question**, last in the queue: *"Want to test one habit against your own logs?"* with **See the suggestion** (opens the planning sheet) and **Not now** (quiet for 30 days). It appears only when no test is running, at least one is on offer with a fair chance (§4), 28 days of logs exist, and the last test ended over 3 days ago. The Patterns card stays.

## 4. Plans from your own past

Each number comes from logs the app already holds. Each has a minimum; below it v4.44's rule is used.

| Decision | Rule | Fallback |
|---|---|---|
| **The cutoff** | A time you have hit roughly **one day in six**: the 15th percentile of the last 28 dinner starts or bedtimes, kept 30 to 90 minutes earlier than your usual, never before 17:30 (dinner) or 21:30 (bed), **rounded up** to a quarter hour so the count is never below the percentile. It must have been met at least twice; if not, step 15 minutes later until it was | Usual minus 45 (8 logged days needed) |
| **The honest count** | Shown as "5 of 28 days", computed against the final rounded time | |
| **Reachable but not already a habit** | The walk is hidden when it was done on half the days. For dinner and bedtime the cutoff is earlier than the median, so this rule cannot trigger and is not claimed | |
| **The heads-up hour** | The busiest hour of *your* log moments over 28 days (meal times as logged, the sleep timer, weigh-ins) between 11:00 and two hours before the cutoff | 13:00 |
| **Walk length** | The median minutes of your past walks (3 or more) | 15 |
| **Which test first, and why** | Rank by *signal*: the gap your own days already show for the link (dinner against next night's sleep, a walk against bedtime, an earlier night against next-day steps), divided by the smallest difference four weeks could show you. A pattern line needs at least **5 days on each side**, as in Patterns | Fixed order, "you have not tried this" |
| **Guess first** | The guess is asked before the pattern is shown, so the pattern cannot lead it | |
| **What four weeks can show *for you*** | Your own spread of the outcome and its night-to-night carry-over give the smallest difference a 14-pair test catches (2.8 × the spread of paired differences ÷ √14), **divided by how much the two kinds of day will really differ** (80% done on habit days, minus how often you already reach that time). Labelled **likely** (up to 2 times the useful size), **possible** (up to 4) or **unlikely** | The general rule |
| **A gate on "unlikely"** | Such tests sit under "Try anyway", with the number beside them | |

**On the one real backup, rounded.** Run at three dates over a month (the last at the backup's end):

| | Result |
|---|---|
| Dinner cutoff | The same as v4.44's at the latest date, and 30 minutes earlier at two earlier dates. Met on about 1 day in 5 to 1 in 3. For this person the change is mostly the *explanation* (the count), not the time |
| Bedtime cutoff | Within 15 minutes of v4.44's at all three dates. Met on about 1 day in 4 or 5 |
| Walk | Done on none of the last 28 days, so there is no pattern to quote, and the test is a real candidate |
| Heads-up hour | Early afternoon at every date, which is when meals are logged |
| Patterns | Dinner against sleep: 5 to 7 days on the early side at every date, with gaps from about 30 to 75 minutes, so a reason line can be shown. Earlier night against steps: 7 to 13 days on the early side, but the gap swung from about nothing to about +1,000 steps in a month, which shows how noisy it is |
| What four weeks could show | Sleep varies about 80 minutes night to night, so about 90 minutes on paper and **over two hours** allowing for how often the cutoff is already met (15 to 22%). The useful size is 20 minutes: **unlikely** |

Exact figures are in a git-ignored private file. These are one person's logs.

**Not doing, and why:** separate cutoffs for weekdays and weekends (the random order inside a pair already balances the week, and four weekends are too few to learn two times from); a longer test (21 pairs narrows the smallest difference by only about a fifth).

## 5. Time off a test, and keeping it honest

A coin flip is only fair if nothing decided afterwards moves days between the two kinds.

- **Not today counts as not done and the pair stays in.** This is the safe rule. I simulated a person with no effect who skips up to four habit days that turned out to be bad: dropping the whole pair raised false "clear difference" results from 4.1% to 5.9% (it makes habit days look better by removing their bad ones). Counting the day as not done keeps it at 4.1%, at the price that about 1 test in 5 ends "Not tested" when four habit days are skipped.
- **Away ahead.** Dates can be set aside **before their pair starts**, up to three pairs (the spares, shared with sick days). The draw is hidden, so the choice cannot depend on it. Illness keeps using the sick-day mark.
- **The result says how many pairs were set aside.**
- **v4.44's power figure was optimistic.** It assumed the habit never happens on a normal day. When it does, and carries the effect, a real 1.2-standard-deviation effect at 80% adherence is found about **half** the time at a 10% slip, a **third** at 25% and under a fifth at 40%. This is why the cutoff is roughly one day in six and not one in four, and why the preview above includes the slip.

## 6. Where a free AI model helps, and where it must not

The machinery exists: a free-tier Groq or OpenRouter key, the `nudge_ai` switch, wording written ahead and checked against the facts (numbers, banned words, length), a daily call counter, and the AI usage card. A notification never waits on a network call.

| # | Small decision | Rules do | The model does | Guard | Fallback |
|---|---|---|---|---|---|
| 1 | Wording of the heads-up and last call | The time, cutoff and numbers | Rewords them | Numbers must come from the facts; blocked words; length limits | The rule text |
| 2 | **Which test first, when two are nearly tied** (within 15%) | Rank by signal (§4) | Picks one of at most three ids, given your goal and the tests already done | Must be one of the ids | The rule order |
| 3 | **What to do after a result** | Lists the allowed next steps: keep, drop, repeat once, try another (named), rest | Picks one and says why in a line | Must be one allowed; numbers from the facts | The first allowed |
| 4 | The "why this one" line | Which numbers may be quoted | Words them | As row 1 | A fixed sentence |

**Never the model:** the coin and schedule, whether a day was done, the analysis and the ending, who may take a test (under 18, calories hidden), or anything about food, weight, fasting or health advice.

**What it is given:** aggregates only, the kind the "what is sent" view of AI nudges already shows. No logs, foods, weights or names.

**Budget:** two calls a day at most while a test runs, one when the ranking is recomputed, each counted under "Experiments" in the AI usage card. No key, no connection or a failed check means the rule text, with no error shown. It runs only if AI nudges are on.

**Honest limits:** free models vary and sometimes break the format, so the only open output is checked wording and every decision is a choice among ids. Rows 2 and 3 change the outcome of few cases, and an effect this small is the reason to keep them to choices among rule-approved options.

## 7. What it replaces

- The Today row leaves the Next card for its own strip, and opens the sheet.
- One plain reminder becomes a heads-up, a last call with a button, and a result-ready note.
- The fixed offer list becomes a ranked one with reasons and a preview, reached from a Today question as well as Patterns.
- The result opens in a sheet on Today as well as in Patterns.

## 8. Code, phases and tests

| Change | File |
|---|---|
| Pure planning: cutoff and hit count, heads-up hour, walk length, ranking and reasons, the preview with its label, the sheet's open rule, the away-ahead rule | new `services/experimentPlan.js` |
| The sheet, the result sheet, the Today strip, `?experiment=1`, the offer question | new `components/ExperimentSheet.jsx`; `pages/Today.jsx`; `services/prompts.js`; `components/TodayPrompt.jsx` |
| Away-ahead dates and "not today" in the `experiment` record (already a dated backup key); stamp, walk and timer actions; `dinnerStartOf` prefers `meal_times.dinner`; the result card's "finds differences of about X" divided by the real contrast | `services/experiments.js`, `services/experimentStore.js` |
| Two reminders and a result-ready one, tight placement, no bedtime reminder on early-night habit days, `ai: true` with facts | `services/nudgeEngine.js`, `services/nudgeFacts.js` |
| The last call posted natively with its button, and two new inbox item kinds | `NudgeAlarmReceiver.java`, `ExperimentActionReceiver.java` (new), `NudgeBackgroundPlugin.java`, `services/widgetInbox.js` |
| AI wording and the closed choices, a usage label | new `services/experimentAi.js` (on `nudgeWriter` and `llmApi.nudgeRequests`), `services/aiUsage.js` |

1. **Phase 1, about 4 days.** The sheet and Today strip, the three actions, away-ahead and "not today", the offer question, the result sheet, the dinner-time fix and the result card's corrected figure.
2. **Phase 2, about 3 days.** The planning numbers, the ranked offer with the preview and the gate, the two reminders and their placement.
3. **Phase 3, about 3 days.** The last-call button through the native path, tested with the app closed on the emulator.
4. **Phase 4, about 2 days.** AI wording and the closed choices.

**Tests:** each planning rule on invented histories and a replay on a real backup, with fallbacks when history is thin; the cutoff's hit count equals the count against the final rounded time; "not today" keeps the pair and lowers the done rate; away-ahead is refused once a pair has started; the false-"clear" rate stays under 7% with skippers, as a test; the preview is at least the on-paper figure; the open rule as a pure function; reminders land only on habit days, never when logged, never in quiet mode, and the bedtime reminder is gone on early-night habit days; the closed-choice checker rejects an unknown id, a stray number and a banned word; on the emulator, a button tapped with the app closed writes the stamp, and the row ticks at the next open.

## 9. Decisions for you

| # | Decision | Recommendation | Why |
|---|---|---|---|
| 1 | Time off | "Not today" counts as not done; away-ahead for three pairs | The only way I found that keeps the false-result rate down |
| 2 | Open the sheet by itself | Yes, once per habit day, with an off switch | It is the "finish easily" you asked for. Never on a normal day |
| 3 | A button on the notification | Yes, on the last call, via the existing inbox | Saves the second tap and works with the app closed. It costs a change to the app's Android code |
| 4 | What the AI may do | Wording and the closed choices (rows 1 to 4) | All checked; the app works the same without it |
| 5 | Tests marked "unlikely" for you | Offer them under "Try anyway", with the number | Hiding them would hide the one honest thing the app can tell you |

## What shipped in v4.45

All four phases are in the app. Where the build differs from the plan above:

![The result opens in a sheet on Today, with the suggested next step](img/experiments_within_reach_result.png)

- **The last call is booked by the app's own Android code,** not the plugin that books the other reminders, because a plugin's button opens the app. `NudgeBackground.scheduleActions` books an alarm to `NudgeAlarmReceiver`, which adds the button; the button goes to the new `ExperimentActionReceiver`, which writes one line to the same inbox file the widgets use and clears the notification. The app applies it at its next open, stamped with the time of the tap. On the emulator, with the app killed, all three buttons (dinner, walk, sleep timer) were tapped from the shade, the app never opened, and each stamp was applied at the next launch with the tap's own time.
- **The alarm is exact, and is dropped if it would arrive late.** An ordinary Android alarm booked hours ahead can fire up to an hour late, which is after the cutoff it is meant to beat (the emulator's own alarm dump showed a one-hour window on the reminders booked the old way). The app now declares Android's exact-alarm permission (`USE_EXACT_ALARM`, and `SCHEDULE_EXACT_ALARM` on Android 12 and 12L), books the last call as an exact alarm, and passes the receiver a "not after" time (five minutes before the cutoff, or the end of the walk window); a call that arrives after it says nothing. The same permission makes the other reminders exact too. If a phone refuses it, the last call falls back to the ordinary alarm and the same guard.
- **The last call is placed beside other reminders, not out of their way.** The usual two-hour spacing between reminders would have silently dropped a 9 PM last call next to a 10:30 PM bedtime reminder; found by running the real planner on the emulator, and now a test. Experiment reminders keep 20 minutes from others, and are not hidden by a bedtime typed in earlier than the test's own cutoff.
- **"Starting dinner now" is a stamp, and a real dinner log can overrule it.** A stamp more than an hour before the first dinner item logged is treated as a tap made too early, and the item's time is used. A time typed in by hand is never second-guessed.
- **The cutoff is a quarter hour, rounded up,** kept between 30 and 90 minutes before your usual time, and counted against the rounded time. With fewer than 8 logged days there is no cutoff and the plan says so.
- **A gap in your logs smaller than half the smallest difference worth calling one** is described as "about the same", not as "about 1 min longer". It is still a fair reason to test.
- **The AI paths run only when AI nudges are on and a key is saved,** share a budget of 3 calls a day, and never see a number the checker does not find in the facts they were given. Every reply is checked against a closed list; any miss falls back to the rule. The rules are unit-tested; no real model was called during testing.
- **Away-ahead stores a set-aside pair as its second day,** so one away date costs one pair, not two.
- **A running v4.44 test keeps running.** Its row has no plan, away days or switches; each falls back to a default, and a test checks it.
- **The result card's figure is corrected:** "a test this size finds differences of about X" is divided by the real contrast, so it is larger when the habit also happens on normal days.

**Tested:** 687 tests (new: the planning rules, the AI checks, a replay of a v4.44 row, the two reminders and the button in the nudge planner, the last call near a bedtime reminder, the stamp rule, the ranking); the web build; and, on the Android 14 emulator, an upgrade from v4.44 over a seeded phone, the Today question, the plan sheet by touch, Start, "Not today", a pair set aside, and the buttons with the app closed. The real planner was run on the emulator with a habit day: it booked the last call as an exact alarm, "Not today", "Starting dinner now" and the Reminders switch each cancelled it, and a call booked that way fired on its minute with the app killed.

**Not done, and why:**
- **Not tried on a real phone.** Battery savers and manufacturer limits can still hold an alarm back, and a phone that denies the exact-alarm permission falls back to an ordinary one, which can be late (and is then dropped).
- **A restart clears the native alarms** until the app is next opened, which re-books them. The plugin's own reminders are restored by the plugin after a restart.
- **The AI paths were not run against a real model.** Their rules are tested; the calls are not.

## Limits

- **A button makes it quicker, not truer.** The habit is read from the logs, and a stamped "now" can be gamed like any log.
- **One backup.** The planning results are one person's nights. Someone with steadier sleep could see "likely" for the same tests.
- **A 28-day percentile is a small sample.** The cutoff is a guess from your own past.
- **The heads-up hour is when you open the app,** not when you decide dinner. It is the best signal the app has.
- **Nothing is known about how many people finish a test.** v4.44's lab book is the only measure, and it stays on the phone.
