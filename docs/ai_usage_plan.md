# AI usage and what's left — Plan and feasibility

Show in the app how many AI tokens each feature has used, and how much of each provider's free allowance is left today.

**Status:** all three phases built in v4.41. See [How it was built](#how-it-was-built) for where the build differs from this plan.

---

## Verdict

**Feasible. But "tokens left" is the wrong thing to show for free keys, because neither provider meters free use that way where the app can see it.**

Each provider limits something different:

| Provider | What the free tier actually limits | What the app can know | How exact |
|---|---|---|---|
| **OpenRouter** (`:free` models) | **Requests per day**: 50, or 1,000 once the account has bought 10 credits. 20 per minute. No token cap | Requests used, limit and left today, from `GET /api/v1/key` | **Exact**, and counts every device using the key |
| **Groq** | Requests per day, tokens per minute **and** tokens per day, **for each model separately**. The app uses two (`gpt-oss-120b` and `gpt-oss-20b`), each with its own allowance | Requests left today for each model, from response headers | **Exact**, if the app reads the headers natively (§3.3) |
| | | Tokens left today | **Not available.** Groq reports only tokens left *this minute*. The app can only add up its own use per model against the published cap, so it's an estimate |
| **Both** | — | Tokens used by each call: prompt, answer, reasoning | **Exact**, in every reply, at no extra cost |

So the screen should show:
- **Used:** tokens, exact, by feature, from this phone.
- **Left:** in the unit each provider limits. Requests for OpenRouter. Requests and approximate tokens for each Groq model, each labelled with where the figure came from.

---

## 1. What the app does today

| Part | Today | Where |
|---|---|---|
| Every web call | `callChat` reads the reply's text and **throws away** its `usage` block | `services/llmApi.js` |
| Failed attempts | An error message is kept only for the last one; nothing is counted | `chatCompletion` |
| OpenRouter quota | Read from `/api/v1/key` only by the nudge writer, to skip OpenRouter below 10 requests left. Never shown, never stored | `openRouterQuota`, `NudgeWorker.openRouterHasQuota` |
| Groq quota | Not read | — |
| Background worker | Makes its own calls in Java; the app never hears about their usage | `NudgeWorker.java` |
| What is shown | The last nudge attempt: provider, model, how many written, or why it failed | Settings → Reminders (`nudge_ai_state`) |

Six features call the AI: food lookup (Ask AI), bulk nutrition fill, drink tagging, the health summary, exercise names, and nudges (in the app and in the background).

---

## 2. Feasibility, piece by piece

Checked 2026-12-16 against the providers' docs and live endpoints (Sources).

| Piece | Feasible | How | Notes |
|---|---|---|---|
| Tokens per call | **Yes** | `usage` in every reply: `prompt_tokens`, `completion_tokens`, `completion_tokens_details.reasoning_tokens` on both. OpenRouter also gives `cost` and cached tokens | OpenRouter says usage is always included; Groq's API reference shows it in every reply |
| Why a call ended | **Yes** | `finish_reason` in the reply (`stop`, `length`) | Shows when the 500-token nudge limit cuts an answer short (§6) |
| Failed attempts | **Yes** | The HTTP status of each try | Makes the 9-request retry run visible (§6) |
| OpenRouter requests left today | **Yes, exact** | `GET /api/v1/key` → `data.free_model_daily_requests { used, limit, remaining }` | Already called by the nudge code, and readable from the WebView (CORS allows it). Whether this call itself counts against anything is not stated: **to confirm** |
| OpenRouter credits left (paid keys) | **Yes** | Same call → `limit_remaining` | Only for people who bought credits |
| OpenRouter rate-limit headers | **No** | `X-RateLimit-*` are only on errors and are not exposed to web pages | `/key` covers it |
| Groq requests left today | **Yes, with native HTTP, per model** | Headers `x-ratelimit-remaining-requests` and `x-ratelimit-limit-requests` (always per day) on every reply. They describe **that reply's model only**: Groq's limits table lists each model separately | Groq's replies allow any origin but **expose no headers**, so a web page's `fetch` can't read them. Seen on a 401; **to confirm on a successful reply** with a real key. The way round it is §3.3 |
| Groq tokens left **this minute** | Yes, but not worth showing | `x-ratelimit-remaining-tokens` is **tokens per minute** | Shown as "tokens left", it would read nearly full every time. Kept for logic only |
| Groq tokens left **today** | **Estimate only** | Sum of this phone's logged tokens **for each model** against that model's published daily cap | No endpoint or header gives it. The published table lists 200K tokens a day for `gpt-oss`, next to wording about the Developer plan, so it may not be the free figure: **to confirm**, and always shown as approximate |
| Background worker usage | **Yes** | The worker reads `usage` and headers itself (Java can see all headers) and leaves them for the app, as it already does with reworded nudges (`consumeCopies`) | |
| Usage from other devices on the same key | **Partly** | OpenRouter's `/key` counts everything on the key. Groq headers do too, at the moment of each reply. Local token sums count this phone only | Labelled per figure |
| On-device AI | Not relevant | `@mlc-ai/web-llm` is in `package.json` but nothing in `src` uses it | No tokens to meter |

**Overall: everything needed is available.** The one real obstacle, Groq's hidden headers, has a fix inside `@capacitor/core` (already installed, version 8.3.1) with no new library.

---

## 3. How it should work

### 3.1 Record every attempt

`callChat` keeps the reply's `usage` and `finish_reason` instead of throwing them away. Every attempt, successful or not, becomes one row:

```js
// table ai_usage (Dexie version 8)
{
  at: 1797400000000,           // when
  utcDay: '2026-12-16',        // OpenRouter's day (resets 00:00 UTC, 5:30 AM IST)
  feature: 'food_lookup',      // food_lookup · food_bulk · drink_tags · health_summary · exercise_names · nudges · nudges_background
  provider: 'openrouter',      // or 'groq'
  model: 'google/gemma-4-31b-it:free',
  ok: true, status: 200, finish: 'stop',
  promptTokens: 412, completionTokens: 96, reasoningTokens: 40, cachedTokens: 0,
  ms: 2140,
}
```

No prompt or answer text is stored: only numbers, the model name and the feature.

`llmApi.js` stays free of database code: it reports each attempt to a recorder the app sets once at start, so its tests stay simple.

`chatCompletion` doesn't know which feature called it, so each exported function passes its feature name down: `analyzeFoodWithAI` → `food_lookup`, `bulkAnalyzeFoodsWithAI` → `food_bulk`, `bulkTagDrinksWithAI` → `drink_tags`, `generateHealthSummary` → `health_summary`, `mapExercisesWithAI` → `exercise_names`, `completeNudges` → `nudges`. Ask AI in Add Meal and Ask AI for a custom food in Settings both call `analyzeFoodWithAI`, and both count as `food_lookup`: the same action from two places.

### 3.2 OpenRouter: requests left, from the source

`GET /api/v1/key` is read:
- when Settings → AI assistant opens,
- after an AI action, at most once a minute,
- before a nudge call, as today, now saved instead of thrown away.

The result is saved with its time (`ai_quota_openrouter` in settings). Offline, the screen shows the last value and how old it is, never a guess.

### 3.3 Groq: requests left, through native HTTP

Groq calls on the phone go through `CapacitorHttp.request` instead of `fetch`. It runs in Android's own networking, which can read every header and isn't subject to the browser's CORS rules.

- **Only for Groq calls.** Turning on Capacitor's global HTTP setting would quietly reroute every `fetch` in the app, so it stays off.
- **Timeouts:** CapacitorHttp has no `AbortController`. It uses its own connect and read timeouts, set to match today's 20 and 45 seconds.
- **In a browser** (development), it falls back to `fetch` and the headers are simply missing.
- **Saved per model:** requests left and the daily limit, with the time they were read. `gpt-oss-120b` running out says nothing about `gpt-oss-20b`, which has its own 100 a day.

If phase 3's check shows Groq does expose its headers to web pages after all, plain `fetch` is kept and this step falls away.

### 3.4 Groq: tokens today, honestly estimated

For each Groq model, the sum of this phone's logged tokens over the last 24 hours, against that model's published daily cap, shown as "about 18,400 of ~200,000, counted on this phone".

- **Why 24 hours:** Groq's reset header counts down minutes, not to midnight (its doc's example is "2m59.56s"), so its daily limits appear to refill gradually. That is read from the docs' example, not confirmed.
- **Where the exact figure is:** a link to Groq's limits page.

### 3.5 What the screen shows

A new **Usage** card in Settings → AI assistant:

```
AI usage
OpenRouter · free
  Requests today     12 of 50   ▓▓▓░░░░░░░   resets 5:30 AM
                     from OpenRouter, 2 min ago · all devices on this key
Groq · each model has its own allowance
  gpt-oss-120b   requests  93 of 100 left        from Groq, at its last call
                 tokens    about 18,400 of ~200,000, counted on this phone
  gpt-oss-20b    requests  100 of 100 left       from Groq, at its last call
                 tokens    about 0 of ~200,000

This week, on this phone            calls   tokens
  Food lookups                          9    4,210
  Health summaries                      3    6,900
  Nudges                                7    5,600   2 cut short
  Exercise names                        1      380
  Failed attempts                       5            3 limit reached · 2 wrong key
                                         Recent calls ›
```

- **Recent calls** lists the last 20 attempts: time, feature, model, tokens, and the outcome in words ("Limit reached", "Wrong key", "Cut short").
- **When little is left,** a calm line is added, such as "OpenRouter: 3 requests left today. Ask AI may not work until 5:30 AM." The same line appears beside **Ask AI** in Add Meal, and on the health summary.
- Nothing is blocked. The person can still try, and Groq may still answer.
- It doesn't appear on Today. Usage is a settings matter, and Today stays about health.

### 3.6 Background worker

`NudgeWorker` adds each attempt to a small queue in its preferences: status, model, usage, and Groq's headers when present. The app drains it on open, the same way it already collects reworded nudges (`consumeCopies`), so background calls appear in the log with feature `nudges_background`.

---

## 4. Days, devices and honesty

| Question | Answer in the app |
|---|---|
| Which "today"? | OpenRouter's day is UTC, resetting at 5:30 AM IST. The card says so and buckets OpenRouter rows by `utcDay`. Groq is shown as the last 24 hours. Weekly feature totals use the phone's own days |
| Another phone uses the same key | OpenRouter's figure includes it, and Groq's header includes it at the time of the last call. Local token sums don't, so they say "on this phone" |
| Offline | Last known values with their age. Never a figure made up to look current |
| A provider changes its limits | The app shows what the provider reports. Only Groq's daily token cap is a fixed number in the app, labelled approximate |

---

## 5. Privacy and storage

- **Stays on the phone.** The log never leaves the phone and holds no prompt or answer text.
- **Kept 90 days,** pruned when the app opens.
- **Left out of the JSON backup** (recommended, §7). It is diagnostic and tied to this phone, and leaving it out keeps backups small.
- **New database table:** Dexie version 8 adds `ai_usage: '++id, at, utcDay, provider, feature'`. Older backups and versions are unaffected.

---

## 6. How this connects to the AI audit

The audit found two problems that this log makes visible. Neither can be confirmed today without it.

| Audit issue | What the log shows | Suggested action |
|---|---|---|
| **Nudges may be cut off at 500 tokens** (likely, unconfirmed) | Nudge rows with `finish: length` and high reasoning tokens | Phase 1 confirms it from real use, then: `reasoning_effort: 'low'` and a larger `max_completion_tokens` |
| **A wrong key or used-up limit tries all 9 models** | Nine failed rows for one tap, each spending a request | **Fix in phase 1**, by what each error means (below). Once usage is visible, each wasted attempt shows up as quota gone |

**When to stop trying, by error.** A blanket "stop at the first 429" would remove fallbacks that work today:

| Error | What it means | Then |
|---|---|---|
| **401** on either provider | The key is wrong or revoked: every model behind it will fail | Skip the rest of that provider |
| **429** on Groq | That model's own allowance is used up. Groq limits each model separately | Skip **that model only**. The next Groq model may still answer |
| **429** on OpenRouter, from OpenRouter itself | The account's free-model cap, per minute or per day, covers every free model | Skip the rest of OpenRouter |
| **429** on OpenRouter, from the upstream provider | That one model's provider is busy | Skip **that model only** and try the next |

OpenRouter's two kinds of 429 are told apart by the `x-openrouter-error-origin` header, which its replies do expose to web pages, or by `error.metadata.provider_code` in the error body. Exactly how each value reads is **to confirm** on a real 429.

---

## 7. Decisions for you

| Decision | Recommendation | Why |
|---|---|---|
| Where it lives | **Settings → AI assistant**, plus a low-quota line beside Ask AI and the health summary | Usage is a settings matter; the warning belongs where the action is |
| What "left" means | **The unit each provider limits**: requests for OpenRouter, requests and approximate tokens for Groq | What you asked for, as close as the providers allow |
| Groq through native HTTP | **Yes, Groq calls only** | The only way to read Groq's remaining requests on the phone |
| Usage log in backups | **No** | Diagnostic, tied to one phone |
| Retention | **90 days** | Enough for patterns, small on the phone |
| Fix the 9-attempt retry in the same release | **Yes, by error type (§6)** | Otherwise the new screen shows quota draining for no reason. A blanket stop on 429 would remove Groq's second model and OpenRouter's other models as fallbacks |

---

## 8. Phases

| Phase | Work | Outcome | Size |
|---|---|---|---|
| **1. See what was used** | `usage` and `finish_reason` kept per attempt; `ai_usage` table; the worker's queue; the Usage card with this week by feature and recent calls; the retry rule by error type (§6) | Exact token use by feature. The nudge limit question answered from real data | Medium |
| **2. OpenRouter: what's left** | `/key` read on screen open and after AI actions, saved with its time; requests left with reset time; low-quota line beside Ask AI and the summary | Exact requests left, all devices | Small |
| **3. Groq: what's left** | Check on a successful reply whether Groq exposes its headers to web pages. If not, Groq calls go through `CapacitorHttp`. Requests left per model from headers; tokens today estimated per model | Each Groq model's daily requests exact; its daily tokens approximate | Small to medium |

Each phase ships alone. Phase 1 is useful without the others.

---

## 9. Testing

- **Unit:**
  - usage parsed from OpenRouter and Groq replies, including missing fields and a reply that is an error;
  - one row per attempt, including failures;
  - UTC-day bucketing across 5:30 AM IST;
  - weekly sums by feature;
  - the quota snapshot's age shown when offline;
  - the retry rule:
    - a 401 skips the rest of that provider;
    - a Groq 429 skips only that model;
    - an OpenRouter 429 from OpenRouter skips the rest of OpenRouter;
    - an upstream OpenRouter 429 skips only that model.
- **Worker:** a queued background attempt appears in the log once, and only once, after the app drains it.
- **On a phone with real keys** (needed, because none is available here):
  - OpenRouter's `used` goes up by one per Ask AI;
  - Groq's remaining requests go down, for the model that answered only;
  - whether Groq's success replies expose their headers to `fetch`;
  - whether calling `/key` itself counts against anything;
  - the nudge `finish_reason` on a full day's plan.

---

## Sources

Checked 2026-12-16.

- [OpenRouter: limits](https://openrouter.ai/docs/api-reference/limits.md): `GET /api/v1/key` and its `free_model_daily_requests { used, limit, remaining }` and `limit_remaining`. Free-model limits of 20 requests a minute, and 50 a day, or 1,000 after 10 credits bought. `X-RateLimit-*` headers on errors. A 429 can come from OpenRouter's own limits or from the upstream provider (`error.metadata.provider_code`).
- [OpenRouter: usage accounting](https://openrouter.ai/docs/guides/administration/usage-accounting.md): usage is always included in every response, with `prompt_tokens`, `completion_tokens`, `reasoning_tokens`, `cached_tokens` and `cost`.
- [Groq: rate limits](https://console.groq.com/docs/rate-limits.md):
  - limits are RPM, RPD, TPM and TPD;
  - limits are listed per model: `openai/gpt-oss-120b` and `-20b` are each at 10 RPM, 100 RPD, 8K TPM and 200K TPD, next to wording about the Developer plan;
  - `x-ratelimit-*-requests` always refer to the day and `x-ratelimit-*-tokens` always to the minute;
  - the headers are on every reply.
- [Groq: API reference](https://console.groq.com/docs/api-reference.md): `usage` in replies, with `completion_tokens_details.reasoning_tokens`. `max_tokens` is deprecated in favour of `max_completion_tokens`.
- **Live checks:**
  - OpenRouter's replies expose a fixed list of headers that doesn't include its rate-limit headers.
  - Groq's 401 reply allowed any origin but exposed no headers.
  - `CapacitorHttp` is part of `@capacitor/core` 8.3.1, already in the app.

---

## How it was built

| Plan | Built | Why |
|---|---|---|
| Provider figures saved in settings (`ai_quota_openrouter`) | Saved in this phone's local storage (`hq-ai-quota`) | Every settings write redraws the home-screen widgets, which would happen after every AI call. The figures belong to this phone anyway, and stay out of backups |
| Phase 3: first check whether Groq exposes its headers, then go native if not | Groq calls on the phone always go through `CapacitorHttp`; in a browser, `fetch` reads the headers if Groq ever exposes them | Covers both outcomes without waiting for a real key |
| OpenRouter's two 429s told apart by `x-openrouter-error-origin` or `provider_code` | By `error.metadata.provider_code` in the error body only | OpenRouter documents `provider_code` for upstream errors, and the error-origin header is not documented |
| Retry rule: 401 skips the provider | 401, 402 (no credit) and 403 (key budget) all skip the provider | All three fail every model behind the key |
| Error message | Plain words for each provider's last failure, such as "AI is unavailable right now. OpenRouter: limit reached. Groq: the key was not accepted." | Replaces "All AI providers failed — Groq openai/gpt-oss-20b: HTTP 401", which named only Groq |
| The nudge token fix | **Not changed yet** | As §6 says, the log confirms it from real use first: look for nudges marked "Cut short" in Recent calls |

Files: `services/aiUsage.js` (log, summary, warning line, saved figures), `components/AiUsage.jsx` (the Usage card and the warning line), `services/nativePlugins.js`, the recorder and retry rule in `services/llmApi.js`, Dexie version 8, and the worker's queue in `NudgeWorker.java` with `consumeUsage` in `NudgeBackgroundPlugin.java`.

### Checked on the emulator

With made-up keys, Ask AI made **two attempts**, one per provider, instead of nine. It answered in 2 seconds with "AI is unavailable right now. OpenRouter: the key was not accepted. Groq: the key was not accepted."

Both attempts were logged with the feature, model, status and the UTC day. The Groq one went through native HTTP and came back with its 401, so the native path works. The Usage card showed the requests sent from this phone, both Groq models, and "2 key not accepted". The made-up keys and test rows were removed afterwards.

### Tests

`aiUsage.test.js` (21):
- usage and Groq headers read from replies;
- the retry rule in each case;
- one log row per attempt with its feature;
- a recorder that fails never breaking a call;
- UTC days across 5:30 AM;
- weekly sums;
- OpenRouter's figure used only when read the same UTC day;
- Groq per model;
- the warning line.

### Not checked

Everything that needs a real key:
- requests used and left from OpenRouter's `/api/v1/key`;
- Groq's headers on a successful reply;
- tokens on a real answer;
- the background worker's queue on a real run;
- whether nudges are cut short.

---

## Follow-up: live test with real keys, 2026-12-17

A phone running v4.41 showed Ask AI failing, with every attempt logged as "No connection". Replaying the app's own requests against both providers with dev keys found:

| Finding | Evidence | Change |
|---|---|---|
| The first two OpenRouter models were far too slow | `flint-latest` took 128 s and `flint-v1.1` 203 s for "dal", against a 45 s timeout. They can't have reasoning switched off, and a low effort doesn't help (174 s). Android also drops connections while the screen is off, so a long wait ended as "No connection" | Models are ranked: measured-fast first (`glm-5.3`, `nemotron`, the two Gemma), `~` aliases dropped, slow ones last. At most 4 tried per provider, 25 s each, 60 s in all |
| Free models spent most of their output on thinking | "dal" cost 316–341 tokens on Groq and 519–2,868 on OpenRouter | Groq: `reasoning_effort: low` (72–134 tokens, 0.6 s). OpenRouter: reasoning off, retried at low effort for models that refuse (nemotron 13 s to 1.1 s, glm 8.8 s to 2.2 s) |
| **My v4.41 retry rule misread OpenRouter's real 429** | The real upstream 429 carries `provider_name`, `provider_error_code` and `limit_source: upstream_provider_shared_pool`, not `provider_code`. Gemma and GLM returned it with 35+ requests to spare | An upstream 429 now moves to the next model. Only a 429 without those fields means OpenRouter's own cap |
| Groq is much faster | 0.6 to 1.2 s on every feature, against 2 to 200 s | Interactive calls try Groq first when both keys are set. OpenRouter is the fallback |
| The model list was stale | A model in the phone's cached list (`muse-ember`) no longer existed (404). The free list changed three times in a few weeks | List refreshed daily instead of weekly, and a model that returns 404 is skipped for the session |
| **Nudges were being cut off (audit issue 3, confirmed)** | With 500 tokens and strict JSON, **both Groq models returned a 400** on an 8-message request. With a low effort `gpt-oss-20b` passes; `gpt-oss-120b` still stopped at 7 of 8 | Low effort, and the limit raised to 1,000. 6 of 6 runs then returned 8 of 8 |
| Timeouts were logged as "No connection" | `AbortError` and a lost connection both gave status 0 | A timeout is now "Took too long" in the log and in the message |

Items this settles from the plan:
- **Groq's headers on a successful reply:** readable through the native path. The app's own call returned `88 of 100` requests left and a reset of `2h52m48s`, and the usage log and card showed them.
- **Groq's daily request cap:** 100 for `gpt-oss-120b`, as the published table says. The daily token cap is still unconfirmed.
- **Free OpenRouter models and data policy:** `nemotron` is excluded when prompts must not be retained ("Free model training"), while `glm-5.3` passes. The nudge route therefore has one working fast OpenRouter model.

Still unchecked: OpenRouter's own-cap 429 (it needs an exhausted account), and whether calling `/api/v1/key` counts against anything.

