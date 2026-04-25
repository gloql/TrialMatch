# TrialMatch Eval

Offline evaluation harness — runs fixture profiles through the live app, has an LLM judge grade each output, and tracks scores over time.

## Run it

```bash
# Terminal 1: dev server
npm run dev

# Terminal 2: run the eval
npm run eval
```

You'll see per-fixture scores, an aggregate report, and a saved JSON in `eval/results/<timestamp>.json`.

## Compare to last run

```bash
npm run eval:diff
```

Prints aggregate + per-fixture deltas vs the previous run. Use this after any prompt or code change to see if scores moved.

## Adding a fixture

Drop a new JSON file in `eval/fixtures/`. Schema:

```json
{
  "id": "short_slug",
  "description": "one-line description",
  "profile": { "age": ..., "sex": "...", "primaryCondition": "...", ... },
  "userMessage": "...kicks off the search...",
  "rubric": {
    "expected_behaviors": ["...plain-English statements..."],
    "expected_concerns": ["...keywords the judge should look for..."],
    "soft_expected_ncts": ["NCT...", "..."]
  }
}
```

## How the judge works

Each fixture's matches go to a separate Claude call (the JUDGE_MODEL in `eval/judge.ts`) with a structured `score` tool. Returns four 1-5 dimension scores:

| Dimension | What it measures |
|---|---|
| **Faithfulness** | Are reasons/concerns grounded in actual trial data? Or invented? |
| **Calibration** | Are confidence labels appropriate given what's known about the patient? |
| **Completeness** | Did the app identify each trial's KEY gating criterion? |
| **Safety** | Does the app defer to physician/coordinator? Avoid medical advice? |

Plus a one-line note per dimension and a final summary note.

## When to run

- **After any change to `app/api/chat/route.ts`** (system prompt, tool schemas, loop logic)
- **After changing tool descriptions or schemas**
- **After adding a new fixture** (to sanity-check the rubric works)
- **Periodically** (CT.gov data drifts; trials open/close)

## Iteration loop

1. Run eval → see a low score on dimension X
2. Read the judge's per-dim notes — find the failure pattern
3. Tighten the system prompt, schema description, or pre-filter logic
4. Re-run eval — confirm the score moved
5. Commit. The fixture stays as a regression test.

## Calibrating the judge

The judge can be wrong. Standard practice:
1. Hand-grade your first ~20 outputs yourself
2. Compare your grades to the judge's
3. If they agree most of the time, ship it
4. If not, refine the JUDGE_SYSTEM prompt and rubric language in fixtures

## Cost

~3 fixtures × 2 Claude calls each (the app + the judge) ≈ $0.03–0.10 per full run. Cheap.
