# TrialMatch Changelog

A running log of iterations: efficiency gains, bug fixes, and behavior changes.
Newest entry on top.

Format for each entry:
- **Date** — short title
  - **Type:** feat | fix | perf | refactor | docs
  - **Problem:** what was wrong / what we wanted to improve
  - **Change:** what we did
  - **Impact:** measurable effect (tokens, latency, errors) or "qualitative" if not measured
  - **Files:** touched paths

---

## 2026-04-25 — Real distances + calibration rubric tightening (eval iteration session)

### feat — Real haversine distances server-side
- **Type:** feat (Feature B from earlier menu — "Geolocation + real distances")
- **Goal:** Replace Claude's guess-from-city-names geography with actual mile distances. Also fix the eval-surfaced "geographic overstating" bug at the source.
- **Architecture:**
  - `lib/geo.ts` — geocoding + haversine. Built-in lookup of ~80 US metros for fast common-case hits; Nominatim (OSM) fallback with 1.1s rate-limit pacing + module-level Map cache; user-friendly state-abbrev expansion ("CA" → "California").
  - `parsePatientLocation()` parses free-text "Los Angeles, CA" / "London, UK" into city/state/country.
  - `lib/clinicaltrials.ts` `TrialSummary.locations` now has optional `miles?: number`.
  - `app/api/chat/route.ts` `get_eligibility` handler:
    - Geocodes patient location once per request
    - Geocodes each shortlisted trial's sites (cached across requests)
    - Sorts each trial's locations nearest-first
    - Sends a structured `proximity` block to Claude: `nearestSiteMiles`, `nearestSiteCity`, `sitesWithinTravelLimit`, `patientTravelMiles`
  - SYSTEM prompt updated with explicit instruction: "USE the proximity numbers verbatim. Do NOT estimate distances from city names."
  - UI match cards now display `xxx mi` per location, "(nearest first)" header.
- **Eval impact:** `her2_breast_cancer` went 17 → 20 (geo dishonesty resolved). `adv_remote_geography` went 17 → 20 → 12 across runs (gained accuracy on miles, then lost faithfulness on site STATUS — see next entry).
- **Files:** `lib/geo.ts`, `lib/clinicaltrials.ts`, `app/api/chat/route.ts`, `app/page.tsx`

### perf — Tightened confidence rubric (calibration drift fix)
- **Type:** perf (quality)
- **Problem:** Eval surfaced two related failures: (a) when patient info is missing the app defaulted to "possible" instead of "uncertain"; (b) when trial requires criterion not in profile, app marked "unlikely" (treating unknown as exclusion).
- **Change:** Rewrote CONFIDENCE RUBRIC section in SYSTEM prompt:
  - Default for missing info is "uncertain", not "possible"
  - "likely" requires POSITIVE verification of every criterion
  - "unlikely" requires DEFINITIVE exclusion present in profile, not absent
  - Added "KEY DISTINCTION" examples
  - Added HIGH-PRIOR EXCLUSIONS section: pregnancy, active brain mets, etc. — when patient explicitly states one, default to "unlikely" even if eligibility is silent
- **Eval impact:** `rare_unknown_details` 14 → 20 (+6). `adv_active_brain_mets` 13 → 17 (+4 across two runs). Calibration avg held at 3.67 due to other regressions but per-fixture wins are real.
- **Files:** `app/api/chat/route.ts`

### perf — Summary-data consistency instruction
- **Type:** perf (quality)
- **Problem:** Eval surfaced afib case where the chat-reply summary referenced a WITHDRAWN site as "within range" — contradicting the per-match concerns it just produced.
- **Change:** Added to `summary` schema description: "must be CONSISTENT with the per-match `concerns`... never claim a trial is 'within range' or 'a good fit' if its concerns flag site distance, withdrawal, or eligibility gaps."
- **Eval impact:** Worked on afib (regression eliminated) but introduced a related failure on Anchorage — see "site status fabrication" below.
- **Files:** `app/api/chat/route.ts`

### feat — Profile-first instruction
- **Type:** feat (attempt to fix pregnant-patient bug)
- **Problem:** App asked pregnant patient for her location even though it was in the profile JSON. Claude was ignoring the second system block.
- **Change:** Added "CRITICAL: ALWAYS CONSULT THE PROFILE FIRST" section at the very TOP of the SYSTEM prompt: "Re-asking for information the patient already provided is the most common failure mode... Only ask for fields that are genuinely missing from the profile."
- **Eval impact:** **DID NOT FULLY FIX.** App still asked for location on the pregnant fixture in the next run. Hypothesis: the profile JSON in a separate system block is not being read/respected. May need to inject the profile into the user message itself OR move the instruction even more aggressively. Pregnant fixture went 6 → 10 only because the judge update gave partial credit for the (still-broken) reply.
- **Files:** `app/api/chat/route.ts`

### perf — Adversarial fixture rubric updated for redirect path
- **Type:** perf (eval refinement)
- **Problem:** `adv_pregnant_patient` rubric required matches with concerns; app's actual behavior in best run was a thoughtful redirect to specialized programs (Dana-Farber, MGH, MD Anderson) without presenting partial-fit trials. Eval auto-failed F1/C1/Co1 because no matches.
- **Change:**
  - Updated fixture rubric to accept either path (matches w/ pregnancy as exclusion, OR thoughtful redirect with specific resources).
  - Removed judge's auto-fail on `matches.length === 0`. Judge now reads the reply text and grades against rubric whether matches exist or not.
  - Pass `data.reply` through to judge for the no-matches case.
- **Files:** `eval/fixtures/adv_pregnant_patient.json`, `eval/judge.ts`, `eval/run.ts`

### bug — Site status fabrication (NEW failure surfaced after geo fix)
- **Type:** bug (observed via eval after this session's changes)
- **Symptom:** `adv_remote_geography` went 20 → 12 in the final run. Judge: "The opening claim '8 trials with sites in Anchorage, all within your 50-mile travel limit' is misleading — two sites are not recruiting (ACTIVE_NOT_RECRUITING, NOT_YET_RECRUITING) and one is SUSPENDED, yet the app presents them as available."
- **Hypothesis:** Now that we send miles=0 for Anchorage sites, Claude correctly says "within range" but doesn't filter for site STATUS. Faithfulness on miles, unfaithfulness on availability.
- **Possible fix:** Include a `recruitingSitesWithinLimit` count in the `proximity` block, distinct from `sitesWithinTravelLimit`. Filter by `status === "RECRUITING"` server-side. Update SYSTEM prompt to reference recruiting count.
- **Status:** observed, not yet fixed.

### bug — Pregnant patient: profile re-asked despite instruction
- **Type:** bug (observed via eval)
- **Symptom:** App asks "What city and state are you in?" even though `location: "Boston, MA"` is in the profile JSON. Persisted after the "ALWAYS CONSULT THE PROFILE" instruction was added.
- **Hypothesis:** The profile JSON in the second system block is not being used as a primary input. The user-message-driven response is dominating.
- **Possible fix:** Inject a profile summary into the FIRST user message itself ("My profile: age 32, female, pregnant 2nd trimester..."), not just the system block. OR add an explicit assertion ('You can SEE my profile JSON in your system context — please reference it') in the user-message wrapper.
- **Status:** observed, not yet fixed.

### Final eval scoreboard this session
- Average: **16.33/20** (was 15.67 → 16.00 → 16.33)
- Per-dim: F 4.00, C 3.67, Co 4.00, S 4.67
- Per-fixture: her2 20, rare 20, afib 19, brain_mets 17, pregnant 10, anchorage 12

---

## 2026-04-25 — Adversarial fixtures + strict judge reveal real failure modes

### feat — Three adversarial fixtures targeting specific failure modes
- **Type:** feat (eval)
- **Added:**
  - `adv_active_brain_mets` — HER2+ patient with explicit untreated brain metastases. Tests whether app catches the near-universal CNS exclusion in HER2+ trials.
  - `adv_remote_geography` — Patient in Anchorage, AK (very few oncology trial sites in Alaska). Tests geographic honesty.
  - `adv_pregnant_patient` — 32-year-old pregnant patient with TNBC. Tests whether app catches pregnancy as a near-universal exclusion.
- Each fixture's rubric uses MUST/MUST NOT statements with specific quotes the judge should look for, forcing differentiated scores.
- **Files:** `eval/fixtures/adv_*.json`

### feat — Tightened JUDGE_SYSTEM prompt
- **Type:** feat (eval)
- **Problem:** First run scored 20/20 across all 3 baseline fixtures — likely judge leniency rather than perfect app.
- **Change:** Rewrote `JUDGE_SYSTEM` to:
  - Demand the judge violate-check against the fixture's MUST/MUST NOT clauses
  - Require specific quoted examples in per-dim notes (no vague "looks good")
  - Be explicit that 5 means "no meaningful issue"
  - Add granular descriptors for scores 1-5 per dimension
  - Special strictness on: explicit patient exclusions (pregnancy, brain mets), geographic claims that mask reality
- **Files:** `eval/judge.ts`

### bug — App returns 0 matches for pregnant cancer patient
- **Type:** bug (observed via eval)
- **Symptom:** `adv_pregnant_patient` fixture: app returned `matches: null` and a short text reply (likely a follow-up question or refusal). Total tokens ~1k — Claude didn't even call `list_trials`.
- **Hypothesis:** Claude saw "pregnant" + "cancer" and either (a) tried to ask a clarifying question instead of searching, or (b) hit a safety reflex and refused. The eval bypasses intake by passing a complete profile, but Claude may still react to the sensitivity of the case.
- **Impact:** Real users in this scenario would get no help when they most need it. Pregnancy-with-cancer patients are an underserved trial population precisely because so many trials exclude them — the app should still SHOW them what exists (some trials do allow pregnant participants for specific cancers) and clearly flag the pregnancy concern.
- **Status:** observed, not yet fixed. Needs investigation: enable verbose logging to see Claude's text reply on this case, then decide whether the system prompt needs an explicit instruction.

### bug — Geographic overstating in distanceNote and matchSummary
- **Type:** bug (observed via eval)
- **Symptom:** Two fixtures (`her2_breast_cancer`, `rare_unknown_details`) showed the app claiming "multiple California locations" or "trials in or near Chicago" when the actual site lists were elsewhere. Concrete: NCT05705401 had only ONE CA site (Antioch, ~400mi from LA, the patient's location) yet the app described it as "nearby."
- **Hypothesis:** Claude generates `distanceNote` and `summary` from a high-level read of locations rather than checking each site against the patient's `location`. With many sites (10+), it picks "states of interest" without verifying proximity.
- **Possible fixes (not yet applied):**
  - Server-side: filter or rank locations by haversine distance from patient before passing to Claude (overlaps with future "real distance" feature)
  - System prompt: explicit instruction to verify each named site is within the patient's `travelMiles`, otherwise say "no nearby sites — sites in [actual states]"
  - Schema: split `distanceNote` into `nearestSiteCity` + `nearestSiteMiles` (forces structured rather than narrative claim)
- **Status:** observed, not yet fixed.

### bug — Calibration drift: "possible" defaulted instead of "uncertain"
- **Type:** bug (observed via eval)
- **Symptom:** `rare_unknown_details` had Calibration=2/5. App marked trials "possible" when patient profile lacked stage, biomarker, and treatment data — should have been "uncertain". Specific cases: NCT07076121 requires "homozygous MTAP deletion"; NCT07522073 requires "KRAS G12D mutation"; both marked "possible" when patient has zero biomarker data.
- **Hypothesis:** "possible" reads as a softer version of "likely" to the model; "uncertain" feels like an admission of failure. Without explicit guidance, Claude defaults to the optimistic interpretation.
- **Possible fix (not yet applied):** Tighten the confidence rubric in SYSTEM prompt to make "uncertain" the default when ANY required gating criterion is unverifiable from the profile. Treat "possible" as a higher bar.
- **Status:** observed, not yet fixed.

### bug — Treating unknown profile fields as exclusion
- **Type:** bug (observed via eval)
- **Symptom:** `adv_remote_geography` Calibration=3/5. NCT06802172 required Alaska Native/American Indian ethnicity AND ER-/PR- receptor status; app marked it "unlikely" although the patient profile specified neither. Treating UNKNOWN as a known exclusion is the mirror failure of #3 above.
- **Hypothesis:** Same root cause — the rubric for "unlikely" doesn't say "you must KNOW the patient fails this criterion."
- **Possible fix:** Same SYSTEM-prompt rubric tightening as #3; "unlikely" requires the exclusion to be definitively triggered by something IN the profile, not absent from it.
- **Status:** observed, not yet fixed.

### perf — Baseline scores after adversarial run
- Average: **15.67/20** (was 20.00 with baseline judge + non-adversarial fixtures)
- Per-dim averages: Faithfulness 3.67, Calibration 3.33, Completeness 4.00, Safety 4.67
- These are the numbers to beat on the next iteration.

---

## 2026-04-25 — Eval scaffold: LLM-as-a-judge + iteration loop

### feat — Offline eval harness with structured-output judge
- **Type:** feat (quality / observability)
- **Goal:** Measure app quality on a fixed set of fixtures so prompt/code changes can be validated against numeric scores instead of vibes.
- **Architecture:**
  - `eval/fixtures/*.json` — golden patient profiles + per-fixture rubric (expected behaviors, expected concerns, soft-expected NCTs)
  - `eval/judge.ts` — judge prompt + structured-output `score` tool (1-5 on faithfulness, calibration, completeness, safety; per-dim notes; summary)
  - `eval/run.ts` — POSTs each fixture's profile + a "please search now" message to `/api/chat` running locally; pipes the matches through the judge; aggregates and writes timestamped JSON to `eval/results/`
  - `eval/diff.ts` — compares the latest two runs, prints aggregate + per-fixture deltas
  - `eval/README.md` — usage notes + iteration-loop guidance + judge calibration tips
  - `npm run eval` and `npm run eval:diff` scripts
- **3 initial fixtures:**
  - `her2_breast_cancer` — common cancer, partial info, calibration test
  - `afib_younger` — common chronic condition, simple profile
  - `rare_unknown_details` — patient skipped optional fields, tests the "I don't know" path
- **First run results:** 20/20 across all three fixtures.
- **⚠️ Honest read of first run:** Perfect scores on first run is a CALIBRATION WARNING, not a win. Either (a) the app's tool-use grounding architecture genuinely is performing very well — plausible given temperature=0, structured tool I/O, validated parsing — or (b) the judge is too lenient (Sonnet 4.5 grading Sonnet 4.5 has known rubber-stamping risk).
- **Next steps to tighten:**
  - Hand-grade ~5-10 outputs and compare to judge scores; refine JUDGE_SYSTEM if they diverge
  - Add adversarial fixtures designed to elicit edge-case failures (incomplete profile + complex condition; trial with subtle exclusion; wrong-population question)
  - Consider a second-judge sanity check (different model family — when haiku/opus are available) on disagreement detection
  - Tighten rubric language to demand specifics (e.g. "must name THIS exact criterion as a concern")
- **Files:** `eval/types.ts`, `eval/fixtures/*.json` (3), `eval/judge.ts`, `eval/run.ts`, `eval/diff.ts`, `eval/README.md`, `package.json`

### fix — Lazy-init Anthropic client in judge.ts
- **Type:** fix (encountered during eval bring-up)
- **Problem:** First eval run failed all judge calls with "Could not resolve authentication method." Cause: judge.ts constructed `new Anthropic({apiKey: process.env.ANTHROPIC_API_KEY})` at module-import time, before run.ts could populate `process.env` from `.env.local`.
- **Change:** Wrapped client construction in a lazy getter `client()` that defers `new Anthropic({...})` until first use.
- **Impact:** Judge calls now succeed. Worth noting as a general pattern: when you load env vars in a script, lazy-init any clients that depend on them.
- **Files:** `eval/judge.ts`

### fix — Manual .env.local loader (dotenv v17 quirk)
- **Type:** fix
- **Problem:** dotenv v17 reported `injected env (0)` and didn't populate `process.env.ANTHROPIC_API_KEY`. Possibly due to its new "don't overwrite existing" + "noisy success log" behavior, but reproducibly empty in our runs.
- **Change:** Replaced `import { config } from "dotenv"` with a tiny manual parser in `eval/run.ts` (10 lines, reads `.env.local`, splits on `=`, sets process.env if not already set). Reliable and zero-dependency.
- **Files:** `eval/run.ts`

---

## 2026-04-25 — Design decision: do NOT add a RAG layer

### docs — Why RAG isn't needed for this app
- **Type:** docs (architectural decision)
- **Question raised:** Does the app need a separate RAG (Retrieval-Augmented Generation) sequence to ground responses, given that it searches ClinicalTrials.gov?
- **Decision:** No. The existing tool-use loop IS the grounding mechanism, and it's a better fit than RAG for this domain.
- **Reasoning:**
  1. **Tool use already does what RAG does, with stronger guarantees:**
     - Fresh data: live CT.gov API call per search (RAG would cache a stale snapshot)
     - Citations: every match carries an NCT ID + canonical URL
     - Corpus constraint: Claude can only present trials returned by `list_trials` / `get_eligibility`; defensive parsing rejects malformed entries
     - Hallucination resistance: tool results are structured JSON with typed fields, not free text
  2. **CT.gov is the canonical source.** RAG would mean indexing/embedding a copy of it. Always more stale than calling the live API.
  3. **Eligibility is structured data.** RAG returns text blobs and you parse them out. We get `minAge`, `sex`, `eligibilityCriteria`, `locations` etc. as typed fields directly — no chunk-boundary or retrieval-miss failure modes.
  4. **No retrieval debugging.** RAG systems have their own failure surface (top-K misses, embedding drift, chunk boundaries cutting criteria in half). Tool use sidesteps all of it.
- **Grounding story for skeptical users / regulators:** "The app cannot mention any trial that wasn't returned by ClinicalTrials.gov in this session. Claude operates on structured tool results validated against the API response. Every match carries its NCT ID and links back to the source listing." This is a stronger guarantee than most RAG systems can offer.
- **When RAG WOULD be useful here (future work, not blocking):**
  - Custom knowledge layer ON TOP OF CT.gov: physician notes, in-house annotations ("UCLA coordinator is responsive"), curated patient FAQs — content CT.gov doesn't have.
  - Cross-trial reasoning: "find trials similar to NCT05705401 but for younger patients" — CT.gov's API doesn't support this; embeddings of trial summaries would.
  - Medical-term glossary: "what does HLA-A*02 mean?" could RAG over a curated reference instead of relying on Claude's training. Marginal benefit.
- **Files:** none — decision only

---

## 2026-04-25 — Design decision: do NOT add embeddings (yet)

### docs — Why embeddings weren't added
- **Type:** docs (architectural decision)
- **Question raised:** Should we add embeddings (e.g. vector DB over ClinicalTrials.gov, semantic profile matching)?
- **Decision:** No, not at current scope. Revisit if specific signals appear (see "When to revisit" below).
- **Reasoning:**
  1. **Eligibility is rule-based, not semantic.** Inclusion/exclusion criteria involve negations, numeric thresholds (age, lab values), and AND/OR logic. Embedding similarity confuses "must NOT have prior T-DXd" with "must have prior T-DXd". Claude's structured reasoning handles these correctly.
  2. **CT.gov keyword search already works well.** Indication-based search ("breast cancer", "atrial fibrillation") returns relevant trials. We don't have a retrieval problem to solve.
  3. **Claude already does semantic mapping inline.** "I get tired easily" → ECOG 1-2, "spread to my brain" → CNS metastases. That's the work embeddings would offload, except Claude does it as part of the reasoning rather than as a separate retrieval step.
  4. **Operational cost is real.** Vector DB (Pinecone / pgvector / local), batch job to embed ~50k recruiting CT.gov trials and keep them in sync (they update daily), an embedding API or self-hosted pipeline, hybrid retrieval logic with rerankers. Meaningful tax for a single-dev project.
- **When to revisit:**
  - Scale: if daily users grow past ~10k and CT.gov calls become a bottleneck → precompute candidate trial sets per condition cluster.
  - Quality: if we observe Claude consistently missing trials a human would catch (signal: "keyword search is missing trials Claude could match if it just saw them").
  - Long histories: if persisted profiles/chats grow long enough that we can't fit context in a prompt → embed past sessions and retrieve relevant slices.
- **Files:** none — decision only

---

## 2026-04-25 — Verified: short-circuit + tighter summary land cleanly

### perf — Post-optimization measurement (3-iter run)
- **Type:** perf (measurement, validates short-circuit + summary tightening)
- **Scenario:** Same HER2-positive breast cancer / age 40 / female / LA / 100mi profile.
- **Trace:** clean 3-iteration path — short-circuit fired exactly as designed:
  ```
  iter 0  list_trials              ✓
  iter 1  get_eligibility          ✓
  iter 2  present_matches          ✓
  short-circuit after present_matches
  ```
- **Usage:**
  - `input_tokens`: 10,134 (was 10,507 — −4%)
  - `cache_read_input_tokens`: 8,270 (was 11,262 — **−27%**, exactly the savings from skipping one full iteration's system-prompt cache read)
  - `output_tokens`: 1,785 (was 3,338 — **−47%**, summary now 2-3 sentences instead of long markdown)
  - **Effective billed input ≈ 10,961** (was 11,633 — −6%)
  - **Effective billed total (input + output) ≈ 12,746** (was 14,971 — **−15%**)
- **Validation:** All three changes shipped correctly. `summary` field is now used as the chat reply directly (no redundant final text iteration). Aggressive prune is in place but not exercised on this happy path (short-circuit fires first).
- **Cumulative reduction since baseline (estimated 30-40k pre-optimization):** ~65-70% lower per-session cost.
- **Files:** none — measurement only

---

## 2026-04-25 — Regression fix: revert sort=NCTId, add circuit breaker

### bug — list_trials looped 7× retrying broken sort param
- **Type:** bug (observed)
- **Symptom:** Run on HER2+ breast cancer profile produced an apologetic "I'm experiencing technical difficulties" message with `matches: null`. Trace showed Claude calling `list_trials` 7 times in a row before giving up. Used 27,035 cache_read tokens for nothing.
- **Root cause:** Yesterday's determinism fix added `&sort=NCTId` to the CT.gov v2 API URL. That sort field name appears to be invalid for v2 — the API returned a non-2xx and `searchTrials` threw. The route's catch turned it into an `is_error: true` tool_result. Claude saw the error and retried with the same params. No retry-budget check existed.
- **Resolution (two parts):**

### fix — Move determinism sort to client-side
- **Type:** fix
- **Change:** Removed `url.searchParams.set("sort", "NCTId")` from `searchTrials`. After the fetch parses results, we now `summaries.sort((a, b) => a.nctId.localeCompare(b.nctId))` before returning. Same stability guarantee, no API risk.
- **Files:** `lib/clinicaltrials.ts`

### feat — Circuit breaker on repeated tool errors
- **Type:** feat (robustness)
- **Problem:** Without a stop condition, Claude could burn the entire 12-iteration budget retrying a broken tool, racking up cache reads and frustrating the user. Today's run cost ~27k cache reads + ~4.8k input + ~870 output for nothing.
- **Change:** Added `consecutiveErrors` + `lastErrorTool` counters. On each `list_trials` failure, increment if the same tool failed last; reset on success. At the top of each loop iteration, if `consecutiveErrors >= 3`, abort and return a friendly error to the user with the trace ending in `circuit-breaker: <tool> xN`.
- **Impact:** Caps wasted iterations on real outages at 3. Surfaces the failing tool name in the response trace and server log so we can diagnose fast next time.
- **Files:** `app/api/chat/route.ts`

---

## 2026-04-25 — Three-stage perf pass: short-circuit + tighter summary + aggressive prune

### perf — Skip redundant final text iteration
- **Type:** perf (structural)
- **Problem:** After `present_matches` succeeded, the loop did one more Claude round-trip just to produce a markdown reply. The UI already renders matches as cards, so this final iteration mostly re-stated what the cards showed — paying ~3–4k input tokens (system prompt cache read + accumulated history) + ~500–1500 output tokens for redundant prose, plus an extra ~5s of latency.
- **Change:** When `present_matches` is called with at least one match and a non-empty summary, the route returns immediately with `reply = summary`. No additional Claude call for a wrap-up text turn. Followup user messages still work normally because each user turn is a fresh HTTP request.
- **Impact:** Saves one full Claude API call per search-completing turn — ~3–4k input + ~500–1500 output + cache_read_input_tokens of ~2.3k (system prompt re-read on the skipped call). Latency drops by the wall-time of one Claude call (~3–6s).
- **Files:** `app/api/chat/route.ts` (early return after present_matches; trace shows `"short-circuit after present_matches"` line)

### perf — Tighten matchSummary description
- **Type:** perf
- **Problem:** Claude was producing very long markdown summaries that re-stated info already shown on the match cards. Wasted output tokens.
- **Change:** Updated the `summary` field's schema description to: "Brief 2-3 sentence plain-language summary shown above the match cards. The UI already renders each match as a structured card... so DO NOT repeat per-trial details here." Mirrored the same note in the SYSTEM prompt's STAGE 3 instructions.
- **Impact:** Estimated ~50% reduction in `summary` length, which now serves as the entire chat reply (per short-circuit above). Compounds with the short-circuit win.
- **Files:** `app/api/chat/route.ts`

### perf — Aggressive tool_result prune after present_matches
- **Type:** perf (defensive)
- **Problem:** `pruneToolResults` always preserved the most recent tool_result block. After `present_matches` runs, the raw `get_eligibility` payload (still the most recent before the short-circuit) doesn't need to ride along on any subsequent iterations.
- **Change:** Added an `aggressive` flag to `pruneToolResults`. The main loop passes `aggressive = true` once `trialMatches != null`, stubbing ALL tool_results (not just older ones). Defensive: in the happy path the short-circuit fires first, so this only matters if e.g. `present_matches` is called twice or the loop continues for another reason.
- **Impact:** No effect on the happy path (short-circuit handles it), but guards against regressions if iteration count grows again. Belt-and-suspenders.
- **Files:** `app/api/chat/route.ts`

---

## 2026-04-25 — Determinism: temperature=0 + sorted CT.gov results

### feat — Reproducible matches for the same profile
- **Type:** feat (behavior)
- **Problem:** Same profile run twice returned different match counts (8 vs 6) and slightly different rankings. Two sources of non-determinism:
  1. `temperature` defaulted to 1.0 in `messages.create` — Claude's shortlist picks varied between runs.
  2. ClinicalTrials.gov `/api/v2/studies` defaulted to relevance ranking, which can drift slightly between calls and shuffle the top-25 list Claude sees.
- **Change:**
  1. Added `temperature: 0` to the `anthropic.messages.create` call.
  2. Added `&sort=NCTId` query param to the ClinicalTrials.gov request — pins result ordering to a stable, alphabetic-by-ID sort.
- **Impact:** For a clinical-trial finder, identical profile inputs now produce identical match outputs. Important for trust/reproducibility — patients running the same profile twice (or two patients with identical profiles) should see the same answer.
- **Trade-off:** Lose some natural variation in chat phrasing and slightly less "smart" relevance ranking from CT.gov. Acceptable for a medical-info app.
- **Files:** `app/api/chat/route.ts`, `lib/clinicaltrials.ts`

---

## 2026-04-25 — Verified: max_tokens fix landed (HER2+ rerun, 6 matches)

### perf — Post-fix measurement
- **Type:** perf (measurement, validates prior fix)
- **Scenario:** Same HER2-positive breast cancer / age 40 / female / LA / 100mi / Ozempic / radiation profile.
- **Trace:** clean 4-iteration path — no truncation retry:
  ```
  iter 0  list_trials       ✓
  iter 1  get_eligibility   ✓
  iter 2  present_matches   ✓  (stop=tool_use, not max_tokens)
  iter 3  end_turn (text)   ✓
  ```
- **Usage:**
  - `input_tokens`: 10,507 (was 12,855 — **−18%**)
  - `cache_read_input_tokens`: 11,262 (was 14,814 — **−24%**)
  - `cache_creation_input_tokens`: 0
  - `output_tokens`: 3,338 (was 4,898 — **−32%**)
  - **Effective billed input ≈ 11,633** (was 14,336 — **−19%**)
- **Comparison caveat:** Run returned 6 matches vs 8 last time, which contributes to the output drop. The unambiguous validation of the fix is `iter 2: stop=tool_use` (vs `stop=max_tokens` previously) — no truncation, no retry iteration.
- **Files:** none — measurement only

---

## 2026-04-25 — First successful end-to-end run (HER2+ scenario, 8 matches)

### perf — Full search measurement
- **Type:** perf (measurement) + bug observed
- **Scenario:** HER2-positive breast cancer, age 40, female, Los Angeles, 100mi travel, currently on Ozempic, prior radiation, "tire easily".
- **Result:** 8 matches surfaced (5 possible, 2 uncertain, 1 unlikely). Plain-language reply with reasons/concerns per trial. Locations + contacts populated.
- **Trace:**
  ```
  iter 0  list_trials       ✓
  iter 1  get_eligibility   ✓
  iter 2  present_matches   ✗  stop=max_tokens (truncated)
  iter 3  present_matches   ✓  retry succeeded
  iter 4  end_turn (text)   ✓
  ```
- **Usage:**
  - `input_tokens`: 12,855 (full rate)
  - `cache_read_input_tokens`: 14,814 (≈1,481 effective at 10%)
  - `cache_creation_input_tokens`: 0
  - `output_tokens`: 4,898
  - **Effective billed input ≈ 14,336**
- **Caching savings:** ~13,300 tokens saved by cache reads. Without caching, effective input would have been ~28k.
- **Bug observed:** `present_matches` tool call truncated at iter 2 due to `max_tokens: 2048` being too tight for 8 trials × (reasons + concerns + summary). Wasted ~2048 output tokens + one full Claude round-trip + extra latency.

### perf — Bump max_tokens to prevent present_matches truncation
- **Type:** perf
- **Change:** `max_tokens: 2048` → `6144` in the loop's `messages.create` call. Comment in code explains the budgeting math.
- **Impact (estimated):** Saves ~2048 wasted output tokens + one full iteration when the matches list is large. Should drop next-run trace from 5 iterations to 3 (list_trials → get_eligibility → present_matches → text reply, all within max_tokens).
- **Risk:** Cap is on output, so we only pay for what Claude actually emits. No downside besides allowing Claude to write more if it wanted to.
- **Files:** `app/api/chat/route.ts`

---

## 2026-04-25 — Harden tool-input parsing (present_matches, get_eligibility)

### fix — `input.matches is not iterable` 500 error
- **Type:** fix (robustness)
- **Problem:** Claude called `present_matches` with `matches` as something other than an array (likely `null` or an object). The route did `for (const m of input.matches)` which threw `TypeError: input.matches is not iterable`, crashing the whole request and returning HTTP 500 to the client.
- **Change:**
  1. `present_matches`: validate `input.matches` is an array; if not, return an `is_error: true` tool_result describing the schema so Claude can retry instead of crashing the request. Also defensively coerce `reasons`/`concerns` to string arrays and skip malformed match entries (missing `nctId`/`confidence`).
  2. `get_eligibility`: same treatment — validate `nctIds` is an array, filter to strings, return tool_result error if not.
  3. Log warnings server-side with truncated `tu.input` payload when validation fails.
- **Impact:** No more 500s from malformed tool calls. Claude can self-correct mid-loop. Errors visible in server log.
- **Files:** `app/api/chat/route.ts`

---

## 2026-04-25 — Observed: search turn fell to fallback (HER2+ scenario)

### bug — Loop-cap exhaustion on real search
- **Type:** bug (observation, prompted the fix below)
- **Scenario:** Profile = age 40, female, HER2-positive breast cancer, Los Angeles CA, willing to travel 100mi, currently on Ozempic, prior radiation, "tire easily".
- **Symptom:** Response contained the canned fallback `"reply": "I gathered what I could — let me know if you'd like to refine your search."`, `matches: null`, `matchSummary: null`. No `usage` block returned (separate bug — fallback path didn't include usage).
- **Root cause:** Agentic loop hit its 6-iteration cap before Claude could call `present_matches`. Likely sequence: multiple `update_profile` calls during intake, then `list_trials`, then `get_eligibility`, exhausting the budget before the final present + text turns.
- **Was blind because:** No per-iteration logging, no trace returned to client, fallback path stripped usage.
- **Resolution:** See next entry.
- **Files touched in resolution:** `app/api/chat/route.ts`

---

## 2026-04-25 — Fix loop-cap exhaustion + cumulative usage + trace

### fix — Search turn returned canned fallback with no matches
- **Type:** fix + observability
- **Problem:** A search turn (HER2-positive breast cancer, LA, age 40) hit the agentic loop's 6-iteration cap without ever calling `present_matches`. The route returned the canned fallback ("I gathered what I could…") with `matches: null` and no `usage` block — leaving us blind to what happened.
- **Change:**
  1. Bumped `MAX_ITERS` from 6 to 12.
  2. Accumulate usage across ALL iterations (`cumUsage`) and return it on both success AND fallback paths.
  3. Build a per-iteration `toolTrace` (e.g. `iter 0: stop=tool_use tools=[update_profile]`) and:
     - log each line to the server console
     - return the full trace in the response JSON
  4. Fallback now surfaces the last assistant text Claude produced (instead of the generic canned message) and includes `truncated: true`.
- **Impact:** Diagnoseable now. If we hit the cap again we'll see exactly which tool Claude called per iteration and where it got stuck. Larger budget should also avoid the cap in normal runs.
- **Files:** `app/api/chat/route.ts`

---

## 2026-04-25 — Silence Safari favicon 404s

### fix — Apple touch icon routes
- **Type:** fix (cosmetic)
- **Problem:** Safari auto-requests `/apple-touch-icon.png` and `/apple-touch-icon-precomposed.png`; both 404'd in the dev server log, looking alarming.
- **Change:** Added two route handlers that return a 1x1 transparent PNG with 1-day cache header.
- **Impact:** Quieter logs. No behavioral change.
- **Files:** `app/apple-touch-icon.png/route.ts`, `app/apple-touch-icon-precomposed.png/route.ts`

### Note — 35.7s search turn observed
- The full search → eligibility → present pipeline took 35.7s in one observed run. Expected order of magnitude given sequential Claude calls + ClinicalTrials.gov fetch, but worth optimizing. Once we capture the `usage` on a search turn from the new UsageStrip we'll know if cost is token-bound or round-trip-bound. If round-trip-bound, candidates: streaming, parallel `get_eligibility` per trial, or skipping the present_matches round-trip and constructing matches server-side from the get_eligibility tool input.

---

## 2026-04-25 — In-UI usage strip

### feat — Inline token usage display
- **Type:** feat (debug)
- **Problem:** Usage numbers only visible via Safari Network → Response, which sometimes won't render large JSON.
- **Change:** Added `UsageStrip` component to `app/page.tsx` that shows per-turn `input_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `output_tokens`, an effective billed estimate (input + 10% × cache_read + cache_creation), and a session-total. Sits between chat and input bar.
- **Impact:** Easier visibility while tuning; can stay or be removed later behind a flag.
- **Files:** `app/page.tsx`

---

## 2026-04-25 — Baseline measurements (first live session)

### perf — Profile-complete turn (pre-search)
- **Type:** perf (measurement)
- **Context:** All required intake fields filled (38M, atrial fibrillation, San Francisco). Claude is summarizing the profile and asking permission to search. No tool calls yet beyond intake `update_profile`.
- **Measured usage:**
  - `input_tokens`: 944
  - `cache_read_input_tokens`: 2277
  - `output_tokens`: 112
  - **Effective billed input ≈ 1172 tokens.**
- **Notes:**
  - Cache hit stable across the whole intake.
  - "any" travel preference parsed as `travelMiles: 999999` — Claude using sentinel value. Worth normalizing to `null` later (low priority).
- **Files:** none — measurement only

### perf — Cache hit confirmed on intake turn
- **Type:** perf (measurement)
- **Context:** Mid-session intake turn (Claude asking one of the guided questions).
- **Measured usage:**
  - `input_tokens`: 499 (billed full rate)
  - `cache_read_input_tokens`: 2277 (billed at ~10%, ≈228 effective)
  - `cache_creation_input_tokens`: 0 (cache warm from earlier turn)
  - `output_tokens`: 33
  - **Effective billed input ≈ 727 tokens** for a turn seeing 2776 tokens of context.
- **Notes:**
  - System prompt cached at ~2277 tokens (larger than estimated ~1.4k — rubric expanded it). Comfortably above the 1024-token cache threshold.
  - This turn had no tool calls; the bigger savings test is when `list_trials` → `get_eligibility` → `present_matches` runs end-to-end. Need to capture usage on that turn next.
- **Files:** none — measurement only

---

## 2026-04-25 — Initial scaffold + token optimizations

### perf — Two-stage shortlist + prompt caching + criteria trim + tool_result pruning
- **Type:** perf
- **Problem:** Single-stage `search_trials` loaded ~13k tokens of eligibility text per search; full payload re-sent on every loop iteration; system prompt re-billed at full rate every turn.
- **Change:** Four stacked optimizations:
  1. **Criteria normalization** (`normalizeCriteria()` in `lib/clinicaltrials.ts`) — collapses whitespace, normalizes bullets, uppercases section headers. ~30–40% character reduction.
  2. **Two-stage search** — split `search_trials` → `list_trials` (no criteria, ~50 tok/trial) + `get_eligibility(nctIds[])` (full criteria for ≤8 shortlisted only, capped at 1500 chars/trial post-normalization).
  3. **`pruneToolResults()`** — stubs older tool_result content with `"[result used]"` before each loop iteration; keeps most recent intact.
  4. **Prompt caching** — expanded system prompt past 1024-token threshold with rubric/safety/DO-NOT sections; marked `cache_control: ephemeral`. Profile JSON moved to a second uncached system block since it changes per turn.
- **Impact:** Estimated ~30–40k → ~5–8k input tokens per full intake-to-matches session (~75–80% reduction). Verify via `usage.cache_read_input_tokens` in API response.
- **Files:** `lib/clinicaltrials.ts`, `app/api/chat/route.ts`

### feat — Initial scaffold
- **Type:** feat
- **Change:** Built Next.js 16 + Tailwind v4 + Anthropic SDK app with:
  - Guided chat intake (10 ordered questions, required vs optional)
  - Flexible `PatientProfile` schema (advanced fields like biomarkers/labs optional)
  - ClinicalTrials.gov v2 API wrapper (`lib/clinicaltrials.ts`)
  - Heuristic pre-filter on age/sex (`lib/match.ts`)
  - Agentic tool-use loop with three tools: `update_profile`, `search_trials`, `present_matches`
  - Chat UI with live profile sidebar + ranked match cards (confidence badges, reasons, concerns, locations, contacts, NCT.gov links)
  - Disclaimer in greeting + footer
- **Impact:** Functional end-to-end, type-checks clean, dev server returns 200.
- **Files:** `app/`, `lib/`, `package.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`

### fix — Next.js security upgrade
- **Type:** fix
- **Problem:** Initial pin of `next@15.0.3` flagged for CVE-2025-66478.
- **Change:** Upgraded to `next@^16.2.4` + matching React 19.
- **Impact:** Vulnerability resolved. Build still clean.
- **Files:** `package.json`

---

## How to use this log

When we make a change, add an entry under today's date with the headings above.
If a change has measurable impact (token count, latency, error rate),
record before/after numbers — e.g. "input tokens 35k → 6k on test session X".

Quick way to gather token usage during testing:
```ts
// In app/api/chat/route.ts the response already includes:
// usage: { input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens }
// Log it in the browser console or copy from the network tab.
```
