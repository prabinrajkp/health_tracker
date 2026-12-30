# What competitors do, and what Health Quest should add next

Research on calorie trackers, coaching apps, wearables and engagement design, turned into a ranked list of features that are useful and engaging for the person using the app.

**Status:** research and suggestions only. Nothing here is built.

**Effort scale** (relative, includes tests): **S** a few days, **M** one to two weeks, **L** more than that.

---

## Verdict

**Add less reward and more payoff. The app already has 100+ badges, levels, goals and streaks. What its own data shows is that logging is incomplete and scores are rarely winnable, so the best next features cut the effort of logging and make the result visible.**

| # | Feature | Why it leads | Effort |
|---|---|---|---|
| 1 | **Type or say a whole meal** ("2 roti, dal, curd") | Logging effort is the main reason people stop, and the app's targets are wrong when logs are incomplete | M |
| 2 | **"What fits now?"** from your own foods, for the calories and protein left | Turns the daily numbers into a decision, using foods you already eat | S–M |
| 3 | **A full-log week** that ends with a fresh Reality check | Rewards complete logging (never low eating) and shows the payoff | S–M |

Then a weekly check-in, personal experiments, a weekly streak, waist tracking and recap cards (§3). Photo calorie estimates, leaderboards and a virtual pet are deliberately left out (§4).

---

## 1. Why reward is not the answer

- **Gamification moves behaviour only a little.** A 2024 meta-analysis of 36 trials (about 10,000 people) found gamified health apps added about **489 steps a day** (95% interval 64 to 914) over the same apps without game features, which the authors call trivial ([Nishi et al., EClinicalMedicine](https://pubmed.ncbi.nlm.nih.gov/39764571/), abstract read). The app already has a deep reward system.
- **How often you log matters more than how long it takes.** In a 24-week programme (n = 142), time spent logging fell from 23.2 minutes a day in month 1 to 14.6 in month 6, and people who lost 5% or more visited their food journal more times a day (2.4 against 1.6). Frequency, not minutes, tracked success ([Harvey et al. 2019, Obesity](https://pubmed.ncbi.nlm.nih.gov/30801989/), abstract read).
- **Logging friction is why people quit.** A survey of 141 current and lapsed food journalers plus 5,526 forum posts named barriers to reliable food entry, "negative nudges" from current techniques, and problems with social features ([Cordeiro et al. 2015, CHI](https://europepmc.org/article/PMC/PMC4755274), abstract read).
- **In this app's own data** (one anonymous backup, rounded in [real_data_insights_plan.md](real_data_insights_plan.md)): food was logged on most days yet the logs probably missed a lot of food, about 8 in 10 days graded D or F, and the protein target was more than twice what was eaten. The daily streak needs 60 points a day, so someone in that position never has one.

So the ranking below favours **faster, more complete logging, a clearer decision each day and week, and a result the person can see**, over new things to collect.

---

## 2. What competitors offer, and where Health Quest stands

| Competitor | What it does well | Health Quest today | Gap |
|---|---|---|---|
| **MacroFactor** | A weekly check-in after a week of weight and food logs recommends intake and macro changes, smoothed so a short swing does not over-correct ([official help](https://help.macrofactorapp.com/en/articles/222-how-does-macrofactor-make-adjustments-for-a-weight-gain-or-weight-loss-goal)) | Reality check on Progress → Month (v4.43); weekly learning planned, not built ([adaptive_calories_plan.md](adaptive_calories_plan.md)) | A weekly rhythm with **one decision** (#4) |
| **Lose It!, MyFitnessPal, Cronometer** | Voice and photo logging: Lose It! markets "Snap It", "Say It", "Scan It" ([press release summary](https://www.barchart.com/story/news/31984516/lose-it-finds-ai-powered-logging-boosts-weight-loss-success-and-greater-nutritional-mindfulness)); Cronometer lists Voice Log and Photo Log among its Gold features ([official](https://cronometer.com/gold)) | Search, Repeat Yesterday, frequent, recent and named meals, optional AI lookup for one food | Logging several foods in one go (#1) |
| **Cronometer Gold** | "Oracle Nutrient Search" suggests foods rich in a nutrient you are low on ([official](https://cronometer.com/gold)) | A short list of your own protein foods when you are under target | A fuller "what fits now?" (#2) |
| **HealthifyMe** | Indian food focus, photo logging, an AI coach and CGM bundles ([TechCrunch on its Indian-food image recognition](https://techcrunch.com/2023/09/21/khosla-backed-healthifyme-introduces-ai-powered-image-recognition-for-indian-food), [MobiHealthNews on the CGM plan](https://www.mobihealthnews.com/news/asia/healthifyme-introduces-cgm-smart-diagnostics-connected-fitness-plan)). Its own page was blocked, so the 10,000+ Indian foods figure and prices come from third-party reviews | Indian default foods (about 50), ICMR-NIN targets, no cloud | An offline Indian food table (#1) |
| **Strava** | A yearly recap of shareable cards, a Streak card, subscribers only and at least three activities ([official](https://support.strava.com/en-us/articles/15401959-your-year-in-sport)) | A share-as-PNG for one day | Month and year recap cards (#8) |
| **Duolingo** | Streaks with freezes (up to two held at a time). Its blog says people on a 7-day streak are 3.6 times more likely to finish a course: a correlation, in Duolingo's own words ([official](https://blog.duolingo.com/how-duolingo-streak-builds-habit)) | Daily streak at 60+ points; sick days and rest days pause it | A streak a person can keep (#6) |
| **Gentler Streak** | "Rest days keep your streak alive", daily suggestions from sleep and activity, no account or servers ([App Store listing](https://apps.apple.com/us/app/gentler-streak-fitness-tracker/id1576857102)) | Rest day (v4.43) | Same idea, one level up (#6) |
| **Google Health Coach** | Proactive insights on the Today tab and 24/7 chat, $9.99 a month ([official](https://blog.google/products-and-platforms/products/google-health/google-health-coach)) | Rule-based Patterns and nudges, optional AI wording | A weekly summary, as a free rule-based one (#4) |
| **Waistline, OpenNutriTracker** | Open-source, on-device data, barcode lookup through Open Food Facts; Waistline needs internet only to scan, search online or upload ([GitHub](https://github.com/davidhealey/waistline/)) | Fully offline, no barcode | Barcode (later, §5) |
| **WHOOP, Oura, Bevel** | Recovery or readiness scores from overnight wearable data ([a CNN comparison](https://amp.cnn.com/cnn/cnn-underscored/electronics/oura-ring-vs-whoop), a review, not an official page) | Sleep timer, screen time | Not copyable without a wearable (§4) |
| **Habitica, Finch** | Game layers around habits. [Habitica reviews](https://apps.apple.com/app/994882113) complain that lost health after missed days makes it hard to bounce back; no controlled studies of Finch turned up | Badges, levels, goals | Avoid penalties for missed days (§4) |

---

## 3. Suggestions, ranked

### 1. Type or say a whole meal

- **What you see:** one box. Type "2 roti, dal, curd, 1 banana" (or tap the keyboard's mic). A single screen lists the four foods with portions guessed from your own history; one tap saves. Foods it cannot match are marked, and optionally sent to AI once.
- **Useful:** a meal takes one entry instead of four searches. Frequency of logging is what predicted success, and effort is what stops people.
- **Engaging:** logging stops being a chore; the first time a whole day takes under a minute people notice.
- **Who does it:** Lose It! "Say It", Cronometer Voice Log (Gold), and MyFitnessPal voice logging as reported by third-party roundups.
- **Builds on:** the workout text parser (`parseWorkoutText`, [workout_logging_plan.md](workout_logging_plan.md)), the food matcher, named meals and repeat meals ([meal_entry_optimization.md](meal_entry_optimization.md)). Voice comes free from keyboard dictation, so no speech plugin.
- **Offline:** yes for your own foods. For unknown foods a bundled Indian table would fill nutrition without AI: the [Indian Nutrient Databank](https://europepmc.org/article/PMC/PMC11277795) has 1,095 foods and 1,014 recipes, built from the ICMR-NIN tables. The *paper* is CC BY; the *dataset's* own terms were not confirmed, so check them before bundling.
- **Effort:** M. **Risk:** wrong matches or portions. Always show the one-screen confirm, and measure on the phone how long a meal takes to log.

### 2. "What fits now?"

- **What you see:** at 6 PM, under the calories card: "About 600 kcal and 40 g protein left. From your own foods: curd + 2 eggs, or dal + chapati." Tap one to add it.
- **Useful:** the daily numbers become an actual dinner decision, and it targets the gap the data shows (protein).
- **Engaging:** a small daily puzzle that always has an answer, with a visible "gap closed" tick.
- **Who does it:** Cronometer's Oracle Nutrient Search (Gold, nutrient-based).
- **Builds on:** `suggestProteinFoods` and `suggestAddOns` (already in the Food log), frequent meals, and the partly-logged-day check from v4.43.
- **Offline:** yes. **Effort:** S–M.
- **Risk:** on a day that looks partly logged the "left" figure is meaningless and could push someone to eat more. Show it only when the day looks complete, and otherwise ask what has been eaten first.

### 3. A full-log week

- **What you see:** "Log everything for 7 days": a ring that fills with each day that has two or more meals and drinks logged. On day 7 a new Reality check says what your logs and weight suggest with a full week of data.
- **Useful:** incomplete logging is what makes targets wrong. A bounded week fixes the cause, and the payoff is a more trustworthy number.
- **Engaging:** a finish line with a reveal at the end, which is more motivating than another open-ended streak.
- **Who does it:** Zero's free tier includes challenges ([listing](https://apps.apple.com/app/zero-fasting-tracker/id1168348542)), but I found none tied to a result like this.
- **Builds on:** weekly goals (`questEngine`), `isDayComplete`, the Reality card.
- **Offline:** yes. **Effort:** S–M.
- **Risk:** it must reward completeness, never low intake, and never count a day by calories. Respect hide-calories, offer an opt-out, and keep out anyone under 18.

### 4. A one-minute weekly check-in

- **What you see:** Sunday evening, one card: this week's result (weight level against last week, days logged, one pattern), **one** decision (keep the target, or accept the suggested change), and **one** if-then plan for the weakest day, from Patterns.
- **Useful:** it turns three screens of numbers into one choice a week, and replaces more notifications with one meeting.
- **Engaging:** a weekly ritual with a clear ending. MacroFactor's own help says its check-in does not pile a catch-up on a missed week; copy that kindness.
- **Who does it:** MacroFactor (weekly check-in), Google Health Coach (proactive insights).
- **Builds on:** Reality check, Week tab, if-then plans, and the unbuilt [weekly_ai_summary_plan.md](weekly_ai_summary_plan.md) and weekly learning in [adaptive_calories_plan.md](adaptive_calories_plan.md). It can absorb both. Full plan: [weekly_checkin_plan.md](weekly_checkin_plan.md).
- **Offline:** yes, with optional AI wording. **Effort:** M.
- **Risk:** one more card. It must replace the weekly wrap notification, not add to it.

### 5. Personal experiments

- **What you see:** "Try dinner by 7:45 for two weeks." The app records your sleep hours, bedtime or steps (raw measures, not scores) for the two weeks before and the two weeks during, then shows your own before and after, worded as a hint, never proof.
- **Useful:** it answers "does this actually work for me?" with the person's own data, and it fits the finding that only weekly rhythms are predictable.
- **Engaging:** curiosity and ownership. A two-week finish line with a result.
- **Who does it:** Oura describes an Experiments feature in a [2023 blog post](https://ouraring.com/blog/oura-experiments): a limited-time test (14 days in its example) of one daily habit, ending in a report. I could not confirm its method, and other apps appear in search results (Trialist, for one) that I did not open. What would differ here is no wearable, no account, and an honest "no clear difference" ending.
- **Builds on:** Patterns, `nudgePatterns`, the personal dinner target. Full plan: [personal_experiments_plan.md](personal_experiments_plan.md). **Built in v4.44** as coin-flip days rather than before and after.
- **Offline:** yes. **Effort:** M.
- **Risk:** small samples and confounding. Show the range, require enough days, and say so plainly.

### 6. A weekly streak a person can keep

- **What you see:** "Steady weeks: 6". A week counts when at least 5 of 7 days were "kept" (logged two meals, or exercised, or a rest or sick day). Two "shields" a month cover a bad week.
- **Useful:** the daily streak needs 60 points a day, which a person with mostly D and F days never reaches, so it gives them nothing. A weekly one matches how habits really wobble.
- **Engaging:** a streak that can be won, and that survives life, keeps the pull of a streak without the shame of losing it.
- **Who does it:** Duolingo (freezes), Gentler Streak (rest days keep it), Strava (a Streak recap card).
- **Builds on:** sick days and rest days ([sick_days_plan.md](sick_days_plan.md)), weekly goals. Streak maths already skips set-aside days.
- **Offline:** yes. **Effort:** S.
- **Risk:** streaks can reward the bare minimum (a criticism of Duolingo's design). Make the daily bar low but real, and do not add penalties.

### 7. Waist, and optional private progress photos

- **What you see:** a monthly "Measure your waist" prompt. When weight has been flat for weeks, the plateau note adds "your waist is down 2 cm", or says it has not moved.
- **Useful:** weight scatters about half a kilo day to day, and a flat scale can hide fat loss alongside muscle gain, which matters for anyone on "build muscle".
- **Engaging:** a second progress curve that moves when the first does not.
- **Who does it:** Cronometer tracks measurements and body fat in its basic biometrics (per a third-party summary of its pages).
- **Builds on:** the Weight page, the plateau detector.
- **Offline:** yes. **Effort:** S for waist, M for photos (camera or picker, storage).
- **Risk:** body-image sensitivity. Start with waist only, optional, with no comparison to others. Decide whether photos are ever in the JSON backup: the safe answer is no.

### 8. Month and year recap cards

- **What you see:** "Your 2026 in review": a few cards (best streak, most-eaten foods, nights slept 7 hours, biggest improvement), private by default, shareable as a PNG.
- **Useful:** a moment to see how far you have come, which the daily score never shows.
- **Engaging:** pride and identity; the most shared kind of feature. Strava gates its recap to subscribers, so a free one is a point of difference.
- **Who does it:** Strava Year in Sport, with cards for sports, social competition, trophies and a streak.
- **Builds on:** the existing day-share (`html-to-image`) and Progress.
- **Offline:** yes. **Effort:** S–M.
- **Risk:** a [critic argues](https://dasz.substack.com/p/nobody-cares-about-your-strava-year) such recaps invite performance rather than reflection. Keep out head-to-head comparisons. **Time-sensitive:** a 2026 recap is only worth building if it ships this week; otherwise build the monthly version first.

---

## 4. What not to copy

| Idea | Why not |
|---|---|
| **Photo calorie estimates** | An NIH study of four photo apps (MyFitnessPal, Lose It!, Cal AI, Appediet) on 102 weighed meals found calories and fat about one-third too low, 250 to 345 kcal a meal ([ScienceDaily, preliminary, not yet peer-reviewed](https://sciencedaily.com/releases/2026/07/260726015237.htm)). Under-counting is the problem this app is trying to fix. A safer variant is "snap now, log later", a photo kept as a reminder, with no estimate. |
| **Friend leaderboards, feeds** | They need a server and an account, which would end "no cloud, no account": Strava's group features depend on both. The offline version is sending one private card to one friend through the share sheet. |
| **A virtual pet (Finch)** | A second reward system on top of badges and levels, with no controlled evidence of effect found. |
| **More badges, levels, quests** | The 36-trial result in §1. |
| **CGM bundles** | Hardware, clinical claims and cost: HealthifyMe sells these. Out of scope for a free offline app. |
| **A readiness or recovery score** | WHOOP, Oura and Bevel build theirs from overnight wearable data. A score made from a sleep timer and screen time would look precise and not be. |
| **Health loss or penalties for missed days** | Habitica users complain this makes recovery hard. The app has been moving the other way (sick days, rest days). |
| **A paid AI coach** | Google Health Coach and HealthifyMe's Pro tier are subscriptions. Optional bring-your-own-key AI already covers the use. |

---

## 5. Later, or watch

- **Barcode scanning.** Open Food Facts is open (database under ODbL, contents under DbCL, images CC-BY-SA, so sharing terms apply) and had about **20,000** Indian products by February 2026 ([community blog](https://indiafoodstats.blogspot.com/2026/02/wikipedia-of-food-in-india-just-got.html), [data page](https://world.openfoodfacts.org/data)). One search result cites a separate national registry with about 42.8 million barcoded products, which I did not verify. Home cooking is not barcoded, and it needs a camera plugin and, for lookups, the internet. Worth it only after #1.
- **Sleep, weight and heart-rate import from Health Connect** for people with a watch or smart scale. It helps only those who own the hardware (Zero [reportedly](https://www.techradar.com/au/computing/websites-apps/homescreen-heroes-zero-app) reads several).
- **A live notification for the sleep timer.** Android 16 "Live Updates" exist, but the official guidance names rides, delivery and navigation and says not to use them for quick access to app features. Whether a timer qualifies was not confirmed.
- **Fasting-stage explainers** (Zero's free timer shows what the body is doing, which reviewers praise). Cheap, low priority.

---

## 6. Build order

1. **Quick, this week if wanted:** #8 (a 2026 recap) and #6 (weekly streak). Both are S and reuse what exists.
2. **Core:** #3 full-log week, then #1 type a meal (check the Indian dataset's licence first), then #2 what fits now (it shares #1's food matching).
3. **Rhythm:** #4 weekly check-in, which can absorb weekly learning and the weekly AI summary.
4. **After that:** #7 waist, then #5 experiments.

**How to know it worked,** measured on the phone as in the Patterns tab: time to log a meal, share of complete days, share of D and F days, and nudge ignore rate. No telemetry is needed.

---

## 7. Decision for you

**Which streak should Today show?** Today it is the 60-point daily streak. My recommendation: show the **weekly "steady weeks" streak** (#6) on Today and keep the daily one inside Profile. It is the one change that makes the streak winnable for people who are mostly in D and F days, at the cost of replacing something people may be used to.

---

## Limits

- **Sources read in full:** the official pages for MacroFactor, Cronometer Gold, Strava, Google Health Coach, Duolingo's blog, Gentler Streak, Waistline and Open Food Facts' data page, plus the abstracts of the meta-analysis, Harvey 2019, Cordeiro 2015 and the Indian Nutrient Databank paper.
- **Not read:** HealthifyMe's own page (blocked), so its figures and prices come from third-party reviews. Yazio and Lifesum were not researched. Habitica and Finch rest on app-store reviews and articles, not studies.
- **Vendor and review claims** (some "best of" lists and one retention report) were left out, and the Duolingo streak-freeze churn figure, which I could not trace to a primary source.
- **The photo-accuracy study is preliminary.** The Duolingo statistics are the company's own and correlational.
- **The 489 steps figure** is for steps in adults in app-based trials; effects of single features such as streaks were not isolated in those reviews.
- **No usage data** about this app's users exists beyond one anonymous backup, so every ranking is a judgment, not a measurement.

## Sources

Checked 2026-12-24.

- [Nishi et al. 2024, gamified apps meta-analysis](https://pubmed.ncbi.nlm.nih.gov/39764571/) and [Yang et al. 2022](https://pubmed.ncbi.nlm.nih.gov/34893387/)
- [Harvey et al. 2019, "Log Often, Lose More"](https://pubmed.ncbi.nlm.nih.gov/30801989/)
- [Cordeiro et al. 2015, food journaling barriers](https://europepmc.org/article/PMC/PMC4755274)
- [Photo calorie apps, NIH study at NUTRITION 2026 (ScienceDaily)](https://sciencedaily.com/releases/2026/07/260726015237.htm)
- [MacroFactor weekly check-in](https://help.macrofactorapp.com/en/articles/222-how-does-macrofactor-make-adjustments-for-a-weight-gain-or-weight-loss-goal), [Cronometer Gold](https://cronometer.com/gold), [Strava Year in Sport](https://support.strava.com/en-us/articles/15401959-your-year-in-sport), [Google Health Coach](https://blog.google/products-and-platforms/products/google-health/google-health-coach)
- [Duolingo on streaks](https://blog.duolingo.com/how-duolingo-streak-builds-habit), [Gentler Streak](https://apps.apple.com/us/app/gentler-streak-fitness-tracker/id1576857102), [Waistline](https://github.com/davidhealey/waistline/), [Zero](https://apps.apple.com/app/zero-fasting-tracker/id1168348542)
- [Indian Nutrient Databank paper](https://europepmc.org/article/PMC/PMC11277795), [Open Food Facts data and licences](https://world.openfoodfacts.org/data), [India product count](https://indiafoodstats.blogspot.com/2026/02/wikipedia-of-food-in-india-just-got.html)
- [Android progress-centric notifications](https://developer.android.com/about/versions/16/features/progress-centric-notifications)
- [Oura, "How To Conduct A Self-Experiment With Oura" (2023)](https://ouraring.com/blog/oura-experiments), read in full; its linked help article was not about Experiments
- [HealthifyMe on Indian-food image recognition (TechCrunch)](https://techcrunch.com/2023/09/21/khosla-backed-healthifyme-introduces-ai-powered-image-recognition-for-indian-food), [Lose It! AI logging release](https://www.barchart.com/story/news/31984516/lose-it-finds-ai-powered-logging-boosts-weight-loss-success-and-greater-nutritional-mindfulness)

Related plans in this repository: `real_data_insights_plan.md`, `adaptive_calories_plan.md`, `weekly_ai_summary_plan.md`, `workout_logging_plan.md`, `meal_entry_optimization.md`, `sick_days_plan.md`, `gamificationv2.md`.
