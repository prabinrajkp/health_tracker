# Scoring rules screen — show what is actually scored

**Status:** built in v4.44, phases 1 and 2, plus the bedtime change from phase 3. "What shipped" is at the end, with where the build differs. The pictures use invented times and the default points, not anyone's real settings.

---

## The problem in one picture

| Before (v4.43) | Built (v4.44) |
|---|---|
| ![The Scoring rules screen in v4.43](img/scoring_rules_today.png) | ![The Scoring rules screen in v4.44](img/scoring_rules_v4.44.png) |

Since v4.43 the first switch moves sleep and dinner scoring onto the person's own rhythm. Every row under it still reads as a fixed time ("Asleep before 11:30 PM", "Awake by 8 AM", "Dinner after 9 PM", "Sleep after midnight"). The screen has 15 steppers, 4 number boxes and 2 switches, and not one live value: it never says what the rules pay *this person* tonight. Its own helper, `getPersonal()`, already knows the usual times; this screen does not read it.

## What the labels say against what the engine does

| Row on the screen | What [scoring.js](../frontend/src/services/scoring.js) does |
|---|---|
| "Asleep before 11:30 PM" | Full only from 22:00 to 23:30, half to midnight. **Before 22:00 pays nothing.** With the personal rules on, within 45 minutes of the usual bedtime also pays full, within 90 half |
| "Awake by 8 AM · half until 9" | Right for the fixed rule (a quarter at exactly 9:00). Personal: within 45 minutes of the usual wake time full, 90 half. The setting is still stored as `wake_by_7` |
| "Sleep after midnight" | Fixed: any bedtime from 00:00 to 05:59. Personal: only a bedtime that is after midnight **and** 90+ minutes past the usual |
| "Dinner after 9 PM" | Personal: a dinner after 21:00 **and** later than this week's limit (usual start plus 30 minutes of grace, 15 minutes earlier each week, never below 21:00). A dinner stamped after midnight escapes both rules |
| Fasting "Target hours · full points" | About 95% at the target; full needs target plus 2 hours. Not personalised: a 22:00 dinner and a 09:30 breakfast is 11.5 hours, which scores 0 |
| "Total of the three: 100 pts" | Fasting and calories add on top; the day is capped at 100 |

## Findings that go beyond wording

1. **Save pins defaults over what the app learned.** [Settings.jsx](../frontend/src/pages/Settings.jsx) keeps one `handleSave` for every settings screen. It writes about 24 keys, including `bed_time`, `wake_time`, the lunch, dinner and evening reminder times and `reminders_on: 'true'`, from component state that starts at defaults (bed 23:00, wake 06:30, dinner reminder 20:00). [nudgeFacts.js](../frontend/src/services/nudgeFacts.js) uses a saved time before the one learned from logs. So the first Save on any screen, this one included, turns each untouched default into a saved time, and "the dinner reminder follows your usual dinner" works only until then. On the one real backup the lunch, dinner and evening times equal the defaults exactly, and the saved bedtime was far from the real one. This is read from code and one backup, not seen on a phone.
2. **The app holds four bedtimes.** The fixed 22:00–23:30 rule, the usual (median of 14 nights, scoring and Patterns), the Reminders bedtime (when the nudge fires and when quiet hours start), and Patterns' stretch goal, which is not scored. Three screens show three of them.
3. **Earlier can pay less.** The personal share uses the size of the gap, not its direction. On the real replay, about 1 night in 5 was more than 45 minutes earlier than the usual, and several of those paid only half.
4. **The usual is a moving target.** It is a 14-night median, and in the replay it moved by close to an hour within two weeks. The full-credit band (45 minutes either side) is narrower than the person's own night-to-night spread, so only about half of nights paid full bedtime points even with the rules on. Whether it chases a slow drift is not settled: the comparison rests on a few dozen nights and shows only a small difference.
5. **Points are not dated; the switch is.** The personal rules and the formula are dated, so an old day keeps its score. The points and penalties are not: a day is scored with whatever is saved when it is last recomputed.
6. **Three readers of the same weights.** Scoring and Settings read the saved JSON as it is; the Today, Log and Progress screens merge defaults first. A saved set keeps its values for good: the real backup's differ from today's defaults in penalties, walk and exercise points, and fasting. They are either older defaults or hand-set (the git history does not show them as defaults). A saved set with no `penalties` shows 5 and 8 on this screen and scores 0. **Action:** one reader that merges defaults, in phase 3, because it changes scores for any saved set missing a group.
7. **Two save behaviours.** The tutorial promises "everything saves as you go"; this screen has a Save button, and it saves every other settings screen's values too.

What the personal rules were worth on that replay, had they been on (they were off in the backup): sleep averaged about 19 of 30 instead of about 12, and the after-midnight penalty fell from about 6 in 10 nights to about 2 in 10. The fixed full-credit bedtime band was met on fewer than 1 night in 10.

## The proposed screen

Read first, edit second.

- **The top card keeps both switches.** The rest-day switch stays beside the personal-rules switch.
- **One card per rule, each line tagged "Yours" or "Fixed".** Keep the fixed rule visible as "also counts", because the better of the two wins.
- **A bedtime strip** with the full and half zones, the usual time marked, the fixed zone beneath, and last night as a marker. It makes finding 3 visible instead of hidden.
- **Last night's result under each rule** ("full · 10 pts", "half · 4 pts", "no penalty"), so the person sees why.
- **A Diet card holds food points, calories and the late-dinner limit.** The dinner line shows what costs points this week, the next steps, and where they end. Scoring uses the limit; Patterns shows the target. Label both.
- **Penalties sit inside Sleep and Diet**, not in a list of their own.
- **All steppers and number boxes move behind "Adjust points and targets".** Most people never change them.

### States

| State | The card shows |
|---|---|
| Personal rules off | Fixed rule only, with a line offering the switch |
| On, fewer than 7 nights | Fixed only, plus "4 of 7 nights" |
| No usual wake time yet | Wake-up shows Fixed only |
| Fewer than 4 dinners at switch-on | Late dinner shows the fixed 21:00 until the start can be set |
| Calories hidden, no body data, or under 18 | No Calories line |
| Dinner limit has reached 21:00 | The steps end with "same as the fixed rule" |
| Fasting off in the body plan | No Fasting card |
| Sick or rest day | Last-night lines read "not scored" |

## One source for rule text

A pure helper builds every card from weights, personal values, plan and last night. The fixed times become exported constants next to the scoring, so a label can never drift from the code. Strings to feed from it:

- the penalty labels and the "Before 11:30 PM earns full bedtime points" note in [nextAction.js](../frontend/src/services/nextAction.js)
- `TimeHint` in the Log sleep screen ("Just past 11:30", and "Late wake-up — no points" where the personal rule pays half)
- the "Starting the sleep timer before 11:30" tip and the "It is your bedtime, 23:00" nudge in [nudgeEngine.js](../frontend/src/services/nudgeEngine.js)
- "Lock your sleep window to 11 PM → 7 AM" and the late-dinner count in [weeklyInsights.js](../frontend/src/services/weeklyInsights.js)
- the 9 PM lines in [PatternsView.jsx](../frontend/src/components/PatternsView.jsx) and the tutorial slide
- [monthlyInsights.js](../frontend/src/services/monthlyInsights.js), which counts any dinner from 21:00 as late and ignores the personal limit.

Badge criteria stay fixed, since a badge is a fixed achievement. Say so on the Badges screen.

## Saving and the reminder times

- **This screen saves its own `score_weights`, as you go.** No global Save. Reset to defaults gets an Undo, because it wipes customised and onboarding values.
- **Save writes only what was touched.** `reminders_on` is written today only by this Save (and one legacy migration), and reminders and nudges need it to be `true`. So reminders cannot be turned on without pinning every default. The Reminders screen must set it when the person picks a mode.
- **Bedtime and wake-up in Reminders default to "follows my usual"**, with "set a fixed time" as the option. A reminder that follows the usual drifts with the person, so fire it 30 minutes before the usual, as the dinner reminder does.
- **Existing users:** a saved bed, wake or reminder time equal to the app default is treated as unset, since it cannot be told from untouched. Any other saved time is kept, and the Today question queue asks once: "Your saved bedtime is 23:00; your usual is 00:50. Follow your usual?"
- **State when a change applies:** from today, and to any earlier day edited afterwards. Dating the points like the switch is optional (phase 3).

## A separate decision: scoring

The strip makes one oddity visible. With a usual bedtime of 00:50, 23:45 pays half and 01:30 pays full; a night 65 minutes early scores less than one 40 minutes late. (A night at 23:00 still pays full, through the fixed 22:00–23:30 band.) Recommend that any bedtime from 22:00 up to the usual plus 45 minutes earns full points, with the half band still from 45 to 90 minutes later. Make it a dated change so no old day is rescored. This does not block phases 1 and 2. Do not change the better-of-two rule, the 14-night window or the penalty sizes.

## Phases

1. **About 2 days.** The helper, live labels everywhere above, saving only what was touched, no pinned defaults, the Reminders screen owning `reminders_on`, reminders following the usual.
2. **About 3 days.** The new layout, the bedtime strip, last-night lines, steppers behind "Adjust points".
3. **Optional.** The bedtime change, dated points, and one reader for the weights (which changes some saved sets' scores).

Tests: one case per row of the state table; a Save that leaves untouched keys alone; the fixed-time constants shared by scoring and labels; the default-equals-unset migration; and a replay on synthetic people showing phases 1 and 2 change no score.

## Limits

- The proposed picture is a drawing, not a build, and has not been tried on a phone.
- All numbers come from one real backup, and the personal rules were off in it.
- Finding 1 is code reading plus the backup's saved values; a fresh install has not been run.
- The bedtime-strip zones assume the person has 7 or more recent nights; below that the card falls back to the fixed rule only.

---

## What shipped in v4.44

The right-hand picture above is the real screen on invented data. Phases 1 and 2 are in, and so is the bedtime change from phase 3.

- **One source for the rule text.** The fixed times are constants in `scoringRules.js`, which scoring and every label read. `sleepBreakdown` gives the three sleep parts, and `calcSleepScore` is their sum. A test replays ten thousand combinations of bedtime, wake time and night length against the old function word for word and finds no difference.
- **The screen** is a component of its own, `ScoringRules.jsx`, and saves the points by itself a moment after each change. Reset has an Undo.
- **Save writes only what was touched.** An empty bedtime, wake-up or dinner reminder time follows the person's usual. The Reminders screen is the only thing that sets `reminders_on`. Once after the update (and again after restoring a backup made before it, because the flag is part of the backup) a saved time equal to its default is cleared, since it cannot be told from one nobody chose. A time chosen afterwards is kept, even if it equals a default.
- **The bedtime reminder fires 30 minutes before the usual** when it follows it. Quiet hours and the bedtime itself stay at the usual.
- **The existing reminder question** (a reminder ignored four times in five) now offers "Follow my usual", which clears the saved time, in place of saving another fixed one. There is no new question.
- **The bedtime change is dated.** A period of personal rules made before v4.44 is split on the first launch: the old period ends that day, a new one starts, and the dinner steps carry across without restarting. Any bedtime from 22:00 (or 45 minutes before the usual, if earlier) up to 45 minutes past the usual pays full, and 45 to 90 minutes past it half. It never pays less than the old rule did. Replaying about 160 days of a real backup: with the rules off no day changed; with them on and the change dated 1 October, no day before that changed; from it, none scored lower and nine scored higher (45 points in all).
- **One reader for the weights.** The engine now merges the saved points with the defaults, as every screen already did. For the replayed backup this changed nothing; a saved set missing a whole group now scores that group at its default and not at zero.
- **Stale text fed from the constants:** the Today penalty labels and next-step note, the Log sleep hints (including "half points" where the personal rule gives half), the sleep-timer nudge and the bedtime nudge's reason, the Patterns dinner lines, the weekly fix text, and the tutorial slide. Late dinners in the weekly and monthly insights are counted against each day's own limit.

### Where the build differs from the plan

- **Dated points were not built.** Editing points still applies to any day recomputed afterwards.
- **The Today widgets** still count a late dinner from 21:00 in their weekly figure.
- **Badges stay fixed,** and the Badges screen does not yet say so.
- **The strip's axis** stretches to hold a usual bedtime outside 21:00 to 03:00, which the plan did not specify.
- **A set-aside day** shows one line saying nothing is scored, and no last-night points, instead of "not scored" on every rule.
- **Not tried on a phone,** only in the browser build at phone width (light and dark) and on an Android 14 emulator, including an upgrade over a v4.43 phone with data.
