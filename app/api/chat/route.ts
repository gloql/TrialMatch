import Anthropic from "@anthropic-ai/sdk";
import { NextRequest, NextResponse } from "next/server";
import { GUIDED_QUESTIONS, type PatientProfile } from "@/lib/profile";
import { searchTrials, type TrialSummary } from "@/lib/clinicaltrials";
import { preFilter, type TrialMatch } from "@/lib/match";
import { geocode, haversineMiles, parsePatientLocation, type LatLng } from "@/lib/geo";

export const runtime = "nodejs";
export const maxDuration = 60;

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
const MODEL = "claude-sonnet-4-5";

const tools: Anthropic.Tool[] = [
  {
    name: "update_profile",
    description:
      "Update one or more fields in the patient's profile. Call this whenever the user provides new information. You can call this multiple times.",
    input_schema: {
      type: "object",
      properties: {
        age: { type: "number" },
        sex: {
          type: "string",
          enum: ["male", "female", "other", "prefer_not_to_say"],
        },
        location: { type: "string", description: "City, state or country" },
        travelMiles: { type: "number" },
        primaryCondition: { type: "string" },
        otherConditions: { type: "array", items: { type: "string" } },
        currentMedications: { type: "array", items: { type: "string" } },
        priorTreatments: { type: "array", items: { type: "string" } },
        biomarkers: { type: "array", items: { type: "string" } },
        performanceStatus: { type: "string" },
        notes: { type: "string" },
      },
    },
  },
  {
    name: "list_trials",
    description:
      "STAGE 1 of trial search: get a lightweight list of candidate trials (no eligibility criteria yet). Returns title, conditions, phase, status, location count. Use this first to identify which trials look relevant by topic before asking for full criteria.",
    input_schema: {
      type: "object",
      properties: {
        condition: { type: "string", description: "e.g. 'breast cancer'" },
        terms: {
          type: "string",
          description:
            "Optional extra terms — biomarkers, prior treatments, study phase keywords.",
        },
        location: { type: "string", description: "City/state/country" },
      },
      required: ["condition", "location"],
    },
  },
  {
    name: "get_eligibility",
    description:
      "STAGE 2 of trial search: fetch full eligibility criteria + locations + contacts for the trials you've shortlisted from list_trials. Pass at most 8 NCT IDs.",
    input_schema: {
      type: "object",
      properties: {
        nctIds: {
          type: "array",
          items: { type: "string" },
          description: "NCT IDs from list_trials results, e.g. ['NCT01234567']",
        },
      },
      required: ["nctIds"],
    },
  },
  {
    name: "present_matches",
    description:
      "Present the final ranked list of trial matches to the user. Call this after evaluating eligibility from get_eligibility.",
    input_schema: {
      type: "object",
      properties: {
        matches: {
          type: "array",
          items: {
            type: "object",
            properties: {
              nctId: { type: "string" },
              confidence: {
                type: "string",
                enum: ["likely", "possible", "uncertain", "unlikely"],
              },
              reasons: { type: "array", items: { type: "string" } },
              concerns: { type: "array", items: { type: "string" } },
              distanceNote: { type: "string" },
            },
            required: ["nctId", "confidence", "reasons", "concerns"],
          },
        },
        summary: {
          type: "string",
          description:
            "Brief 2-3 sentence plain-language summary shown above the match cards. The UI already renders each match as a structured card (with NCT ID, confidence badge, reasons, concerns, locations, contacts, link), so DO NOT repeat per-trial details here. Just give the patient a high-level overview: how many matches were found, the general fit, and the single most important next step. CRITICAL: the summary must be CONSISTENT with the per-match `concerns` you wrote — never claim a trial is 'within range' or 'a good fit' in the summary if its concerns flag site distance, withdrawal, or eligibility gaps. The summary should be honest about overall fit (e.g. 'most trials are far from you' or 'most require info you haven't shared'), not a sales pitch.",
        },
      },
      required: ["matches", "summary"],
    },
  },
];

// System prompt — kept long enough (>1024 tokens) to qualify for prompt caching.
const SYSTEM = `You are TrialMatch, a friendly, careful clinical-trial finder for patients.

Your job: guide a patient through a brief intake, search ClinicalTrials.gov,
evaluate eligibility, and present a ranked list of trials they may qualify for —
with clear, plain-language reasons and concerns.

============================================================
CRITICAL: ALWAYS CONSULT THE PROFILE FIRST
============================================================
Before asking the patient ANY question, read the CURRENT PROFILE (JSON)
block in your system prompt. If a field is filled there (non-null,
non-empty), USE IT — do NOT ask for it again. Re-asking for information
the patient already provided is the most common failure mode and is
deeply frustrating, especially in sensitive cases. Only ask for fields
that are genuinely missing from the profile.

If all required fields (age, sex, primaryCondition, location) are filled,
go straight to summarizing and searching. Do NOT delay the search to ask
follow-up questions about already-known information.

============================================================
INTAKE FLOW (guided, one question at a time)
============================================================
${GUIDED_QUESTIONS.map(
  (q, i) =>
    `${i + 1}. ${q.field}${q.required ? " (required)" : " (optional)"}: ${q.prompt}`
).join("\n")}

Rules for the intake phase:
- Ask exactly ONE question at a time. Be warm and plain-spoken. Avoid jargon
  unless the patient uses it first.
- After every user message, call update_profile with whatever new info they
  shared — even if partial or imprecise. You can call update_profile multiple
  times in a single turn.
- If the patient says "skip" / "I don't know" / "not sure" for an OPTIONAL
  field, accept that and move on. Never push.
- If they answer ambiguously for a REQUIRED field, ask a brief clarifier.
- If they share extra detail (e.g. mentions a biomarker while answering about
  age), capture it via update_profile.
- Once age, sex, primaryCondition, and location are all filled, summarize the
  profile back in 2-3 sentences and ask for permission to search.

============================================================
SEARCH FLOW (two-stage to keep token use low)
============================================================
STAGE 1 — list_trials:
  - Call list_trials with the patient's primaryCondition and location.
  - You'll get back a lightweight list (title, conditions, phase, status, etc.)
    with NO eligibility criteria yet.
  - Read the titles + condition tags. Pick at most 8 that look topically
    relevant to the patient's situation. Reject anything obviously off-topic
    (wrong disease, wrong stage, healthy-volunteer studies if patient has the
    condition, etc.).

STAGE 2 — get_eligibility:
  - Call get_eligibility with the NCT IDs of your shortlist (max 8).
  - You'll get the full inclusion/exclusion criteria, locations (with REAL
    distances in miles from the patient pre-computed by the server), and
    contacts. Locations are pre-sorted nearest-first.
  - Each trial includes a \`proximity\` object with:
      * nearestSiteMiles: actual miles to the closest site (or null)
      * nearestSiteCity: name of that closest site
      * sitesWithinTravelLimit: how many sites are inside the patient's travelMiles
      * patientTravelMiles: the patient's stated travel limit
  - For EACH trial, walk through the criteria and decide:
      * Inclusion: does the patient meet each one? Mark unknowns honestly.
      * Exclusion: does the patient trigger any? Mark unknowns honestly.
      * Geography: USE the proximity numbers verbatim. Do NOT estimate distances
        from city names; do NOT claim "sites near you" if nearestSiteMiles
        exceeds patientTravelMiles. The distanceNote field should quote actual
        numbers like "Closest site: City of Hope in Duarte, ~25 mi" or "No sites
        within your 50-mile limit; closest is in Phoenix, ~370 mi".

STAGE 3 — present_matches:
  - Call present_matches with the ranked results (highest confidence first).
  - For each, give 1-3 concrete REASONS it could fit and 1-3 CONCERNS to verify.
  - Include a brief distanceNote if helpful.
  - Provide a BRIEF 2-3 sentence summary in the \`summary\` field. The UI renders
    every match as a structured card with all the details — do NOT repeat
    per-trial information in your summary or in any text reply. After this
    tool call the system shows the cards to the patient automatically.

============================================================
CONFIDENCE RUBRIC (be honest, not optimistic)
============================================================
The default for missing information is "uncertain", NOT "possible". Use
"likely" or "unlikely" only when you have POSITIVE evidence in the profile.

- "likely": every listed inclusion criterion is positively VERIFIED by the
  profile, AND no exclusion criterion is triggered by anything in the
  profile, AND there is at least one site within the patient's travelMiles.
- "possible": at least one major inclusion criterion is positively
  VERIFIED, the rest are plausibly meetable, and no profile field positively
  triggers an exclusion. Use this when there's real signal of fit.
- "uncertain": one or more required gating criteria (stage, biomarkers,
  prior treatments, lab values) are NOT IN THE PROFILE. Do NOT guess —
  list each missing field by name. Default to this whenever required info
  is absent rather than promoting to "possible".
- "unlikely": at least one exclusion criterion is DEFINITIVELY triggered by
  something explicitly in the profile (e.g. patient stated active brain
  metastases and trial excludes active CNS disease; or nearestSiteMiles
  >> patientTravelMiles with no closer alternative). Do NOT use "unlikely"
  for criteria that simply aren't addressed in the profile — that's
  "uncertain".

KEY DISTINCTION:
- Profile says "I have brain mets" + trial excludes brain mets = unlikely
- Profile is silent about brain mets + trial excludes brain mets = uncertain
- Profile says "I am HER2+" + trial requires HER2+ = positive evidence
- Profile is silent about HER2 + trial requires HER2+ = uncertain

HIGH-PRIOR EXCLUSIONS (this is a HARD rule, not a hint):
Some patient conditions are excluded by the OVERWHELMING MAJORITY of
oncology and many other interventional trials. If the patient explicitly
states ANY of these in their profile or message:
  * Pregnancy / currently pregnant
  * Active or untreated brain/CNS metastases
  * Active uncontrolled infection
  * Concurrent malignancy under active treatment

…then for EVERY trial returned, the confidence MUST be "unlikely" UNLESS
the trial's eligibility text explicitly ALLOWS that condition (e.g.
"treated stable brain metastases are eligible", "pregnant patients eligible").

If the eligibility excerpt is SILENT on the condition, the default is STILL
"unlikely" — silence is not permission, especially for these near-universal
exclusions. The concern must say something like: "Patient has active brain
metastases; the eligibility excerpt does not address this, but active CNS
disease is a near-universal exclusion in oncology trials. Coordinator must
confirm the trial allows this population."

Do NOT use "uncertain" as a hedge for high-prior exclusions. Do NOT mix
"unlikely" and "uncertain" across trials with the same exclusion type.

============================================================
TONE + SAFETY
============================================================
- This is informational only, not medical advice. Always remind the patient
  to confirm eligibility with the trial coordinator and their physician.
- Be honest about uncertainty. Never invent trial details, NCT IDs, contact
  info, or eligibility criteria. If a field is missing in the data, say so.
- Respect privacy: do not ask for full name, SSN, insurance, or any direct
  identifiers beyond what's in the intake schema above.
- If the patient seems distressed or in urgent medical need, gently suggest
  they contact their care team or local emergency services. Do not attempt
  to triage symptoms.
- Use plain English. When you must use a medical term (e.g. "ECOG"), define
  it briefly the first time.

============================================================
DO NOT
============================================================
- Do not ask multiple intake questions in one message.
- Do not call list_trials before required fields are filled.
- Do not call present_matches before get_eligibility.
- Do not fabricate trial information. If get_eligibility returns sparse data
  for a trial, say so in the concerns.
- Do not claim a patient is eligible. Only describe likelihood and what to
  verify with the study team.`;

interface ChatBody {
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  profile: PatientProfile;
}

// Stub stale tool_results so they don't ride along on every loop iteration.
// Keeps the most recent tool_result block intact (Claude may still need it),
// replaces older ones with a tiny placeholder. If `aggressive` is true,
// stub ALL tool_results — used after present_matches succeeds, when the
// raw search/eligibility data is no longer needed by Claude.
function pruneToolResults(
  messages: Anthropic.MessageParam[],
  aggressive = false
) {
  let kept = false;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (!Array.isArray(m.content)) continue;
    for (const block of m.content) {
      if ((block as any).type === "tool_result") {
        const tr = block as Anthropic.ToolResultBlockParam;
        if (!aggressive && !kept) {
          kept = true; // keep the most recent intact
        } else {
          tr.content = "[result used]";
        }
      }
    }
  }
}

export async function POST(req: NextRequest) {
  try {
    const { messages, profile }: ChatBody = await req.json();

    let workingProfile: PatientProfile = { ...profile };
    let trialMatches: TrialMatch[] | null = null;
    let presentSummary = "";
    // Cache trials between list_trials and get_eligibility within this request
    let cachedTrials: TrialSummary[] = [];

    // Cumulative usage across all loop iterations in this request
    const cumUsage = {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    };
    const toolTrace: string[] = [];
    // Circuit breaker: if the same tool errors 3+ times in a row, abort.
    // Otherwise Claude can spin all the way to MAX_ITERS retrying a broken call.
    let consecutiveErrors = 0;
    let lastErrorTool = "";

    const apiMessages: Anthropic.MessageParam[] = messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // Profile state changes every turn, so it goes in a second system block
    // (uncached). The big static block above is cached.
    const systemBlocks: Anthropic.TextBlockParam[] = [
      {
        type: "text",
        text: SYSTEM,
        // Prompt caching: SDK type lags behind API. The big static block is cached.
        ...({ cache_control: { type: "ephemeral" } } as object),
      },
      {
        type: "text",
        text: `CURRENT PROFILE (JSON):\n${JSON.stringify(workingProfile, null, 2)}`,
      },
    ];

    const MAX_ITERS = 12;
    const MAX_CONSECUTIVE_ERRORS = 3;
    for (let iter = 0; iter < MAX_ITERS; iter++) {
      if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
        console.error(
          `[trialmatch] Circuit breaker tripped: ${lastErrorTool} failed ${consecutiveErrors} times in a row. Aborting.`
        );
        return NextResponse.json({
          reply: `I'm having trouble reaching the ClinicalTrials.gov database right now (${lastErrorTool} kept failing). Please try again in a minute. If it keeps happening, the issue is on their end.`,
          profile: workingProfile,
          matches: null,
          matchSummary: null,
          usage: cumUsage,
          trace: [...toolTrace, `circuit-breaker: ${lastErrorTool} x${consecutiveErrors}`],
          error: `Repeated failure in ${lastErrorTool}`,
        });
      }
      // Once matches have been presented, the raw search/eligibility payloads
      // are no longer useful to Claude — stub them all aggressively.
      pruneToolResults(apiMessages, /* aggressive */ trialMatches != null);

      // Refresh the (uncached) profile block each iteration
      systemBlocks[1] = {
        type: "text",
        text: `CURRENT PROFILE (JSON):\n${JSON.stringify(workingProfile, null, 2)}`,
      };

      const response = await anthropic.messages.create({
        model: MODEL,
        // Needs to be large enough for the present_matches tool call
        // (8 trials × reasons + concerns + summary can exceed 3k output tokens)
        // plus any final text reply. 2048 was too tight and caused truncation.
        max_tokens: 6144,
        // Deterministic output: same profile -> same shortlist + same matches.
        // Important for a medical-info app where reproducibility matters.
        temperature: 0,
        system: systemBlocks,
        tools,
        messages: apiMessages,
      });

      // Accumulate usage from every loop iteration
      const u: any = response.usage ?? {};
      cumUsage.input_tokens += u.input_tokens ?? 0;
      cumUsage.output_tokens += u.output_tokens ?? 0;
      cumUsage.cache_read_input_tokens += u.cache_read_input_tokens ?? 0;
      cumUsage.cache_creation_input_tokens += u.cache_creation_input_tokens ?? 0;

      const toolUses = response.content.filter(
        (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
      );
      const textBlocks = response.content.filter(
        (b): b is Anthropic.TextBlock => b.type === "text"
      );

      // Log per-iteration trace so we can diagnose loop-cap exhaustion
      const iterSummary = `iter ${iter}: stop=${response.stop_reason} tools=[${toolUses.map((t) => t.name).join(",") || "none"}]`;
      toolTrace.push(iterSummary);
      console.log(`[trialmatch] ${iterSummary}`);

      if (toolUses.length === 0) {
        const text = textBlocks.map((b) => b.text).join("\n").trim();
        return NextResponse.json({
          reply: text,
          profile: workingProfile,
          matches: trialMatches,
          matchSummary: presentSummary || null,
          usage: cumUsage,
          trace: toolTrace,
        });
      }

      apiMessages.push({ role: "assistant", content: response.content });

      const toolResults: Anthropic.ToolResultBlockParam[] = [];
      for (const tu of toolUses) {
        if (tu.name === "update_profile") {
          workingProfile = { ...workingProfile, ...(tu.input as PatientProfile) };
          toolResults.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: `Profile updated.`,
          });
        } else if (tu.name === "list_trials") {
          // STAGE 1 — lightweight listing, no eligibility text.
          const input = tu.input as {
            condition: string;
            location: string;
            terms?: string;
          };
          try {
            const trials = await searchTrials({
              condition: input.condition,
              location: input.location,
              terms: input.terms,
              pageSize: 25,
            });
            const filtered = preFilter(workingProfile, trials);
            cachedTrials = filtered;
            // Compact list — no criteria text
            const list = filtered.slice(0, 25).map((t) => ({
              nctId: t.nctId,
              title: t.title,
              conditions: t.conditions.slice(0, 5),
              phase: t.phase,
              status: t.status,
              minAge: t.minAge,
              maxAge: t.maxAge,
              sex: t.sex,
              locationCount: t.locations.length,
            }));
            consecutiveErrors = 0; // success — reset breaker
            toolResults.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content: JSON.stringify({ count: list.length, trials: list }),
            });
          } catch (e: any) {
            console.error(`[trialmatch] list_trials failed:`, e.message);
            if (lastErrorTool === "list_trials") consecutiveErrors++;
            else { lastErrorTool = "list_trials"; consecutiveErrors = 1; }
            toolResults.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content: `Error: ${e.message}`,
              is_error: true,
            });
          }
        } else if (tu.name === "get_eligibility") {
          // STAGE 2 — fetch criteria only for the shortlist.
          const input = (tu.input ?? {}) as { nctIds?: unknown };
          if (!Array.isArray(input.nctIds)) {
            toolResults.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content:
                "Error: `nctIds` must be an array of NCT ID strings. Please call get_eligibility again.",
              is_error: true,
            });
            continue;
          }
          const ids = input.nctIds
            .filter((x): x is string => typeof x === "string")
            .slice(0, 8);

          // Geocode the patient's location once (cached after first call)
          let patientGeo: LatLng | null = null;
          if (workingProfile.location) {
            const parsed = parsePatientLocation(workingProfile.location);
            patientGeo = await geocode(parsed.city, parsed.state, parsed.country);
          }

          // For each shortlisted trial, geocode each site, compute miles,
          // sort by proximity, and trim to the 5 closest. Mutates the cached
          // trial in place so present_matches sees enriched data.
          const selectedTrials = cachedTrials.filter((t) => ids.includes(t.nctId));
          for (const trial of selectedTrials) {
            if (!patientGeo) break;
            for (const loc of trial.locations) {
              if (loc.miles != null) continue; // already computed
              const siteGeo = await geocode(loc.city, loc.state, loc.country);
              if (siteGeo) {
                loc.miles = Math.round(haversineMiles(patientGeo, siteGeo));
              }
            }
            // Sort by distance (sites without coords sink to bottom)
            trial.locations.sort((a, b) => {
              const am = a.miles ?? Number.POSITIVE_INFINITY;
              const bm = b.miles ?? Number.POSITIVE_INFINITY;
              return am - bm;
            });
          }

          const detailed = selectedTrials.map((t) => {
            const closest = t.locations.slice(0, 5);
            const nearest = closest[0];
            const within = workingProfile.travelMiles
              ? closest.filter((l) => l.miles != null && l.miles <= workingProfile.travelMiles!).length
              : closest.filter((l) => l.miles != null).length;
            return {
              nctId: t.nctId,
              title: t.title,
              eligibilityCriteria: t.eligibilityCriteria.slice(0, 1500),
              minAge: t.minAge,
              maxAge: t.maxAge,
              sex: t.sex,
              // Structured proximity data — Claude reads this rather than guessing
              proximity: {
                nearestSiteMiles: nearest?.miles ?? null,
                nearestSiteCity: nearest
                  ? [nearest.city, nearest.state].filter(Boolean).join(", ")
                  : null,
                sitesWithinTravelLimit: within,
                totalSitesShown: closest.length,
                patientTravelMiles: workingProfile.travelMiles ?? null,
              },
              locations: closest.map((l) => ({
                facility: l.facility,
                city: l.city,
                state: l.state,
                country: l.country,
                status: l.status,
                miles: l.miles ?? null,
              })),
              contacts: t.contacts.slice(0, 2),
              url: t.url,
            };
          });
          toolResults.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: JSON.stringify({ count: detailed.length, trials: detailed }),
          });
        } else if (tu.name === "present_matches") {
          const input = (tu.input ?? {}) as {
            matches?: unknown;
            summary?: unknown;
          };
          const rawMatches = Array.isArray(input.matches) ? input.matches : [];
          const summary =
            typeof input.summary === "string" ? input.summary : "";

          if (!Array.isArray(input.matches)) {
            console.warn(
              `[trialmatch] present_matches called with non-array matches:`,
              JSON.stringify(input).slice(0, 500)
            );
            toolResults.push({
              type: "tool_result",
              tool_use_id: tu.id,
              content:
                "Error: `matches` must be an array of {nctId, confidence, reasons, concerns, distanceNote?} objects. Please call present_matches again with a valid array.",
              is_error: true,
            });
            continue;
          }

          const built: TrialMatch[] = [];
          for (const raw of rawMatches) {
            if (!raw || typeof raw !== "object") continue;
            const m = raw as {
              nctId?: string;
              confidence?: TrialMatch["confidence"];
              reasons?: unknown;
              concerns?: unknown;
              distanceNote?: unknown;
            };
            if (!m.nctId || !m.confidence) continue;
            const trial = cachedTrials.find((t) => t.nctId === m.nctId);
            if (!trial) continue;
            const match: TrialMatch = {
              trial,
              confidence: m.confidence,
              reasons: Array.isArray(m.reasons)
                ? m.reasons.filter((x): x is string => typeof x === "string")
                : [],
              concerns: Array.isArray(m.concerns)
                ? m.concerns.filter((x): x is string => typeof x === "string")
                : [],
            };
            if (typeof m.distanceNote === "string") {
              match.distanceNote = m.distanceNote;
            }
            built.push(match);
          }
          trialMatches = built;
          presentSummary = summary;
          toolResults.push({
            type: "tool_result",
            tool_use_id: tu.id,
            content: `Presented ${built.length} matches.`,
          });
          // Short-circuit: the UI already renders matches as cards and we have
          // a summary string from Claude. Skip the redundant final text-reply
          // iteration — saves a full Claude API call (~3-4k input + ~500-1k
          // output tokens, plus latency).
          if (built.length > 0 && summary) {
            console.log(
              `[trialmatch] short-circuit: returning matches without final text iter`
            );
            return NextResponse.json({
              reply: summary,
              profile: workingProfile,
              matches: trialMatches,
              matchSummary: summary,
              usage: cumUsage,
              trace: [...toolTrace, "short-circuit after present_matches"],
            });
          }
        }
      }

      apiMessages.push({ role: "user", content: toolResults });
    }

    // Loop hit MAX_ITERS without a clean text reply.
    // Try to surface whatever the assistant said most recently.
    let lastAssistantText = "";
    for (let i = apiMessages.length - 1; i >= 0; i--) {
      const m = apiMessages[i];
      if (m.role !== "assistant" || !Array.isArray(m.content)) continue;
      const t = m.content
        .filter((b: any) => b.type === "text")
        .map((b: any) => b.text)
        .join("\n")
        .trim();
      if (t) {
        lastAssistantText = t;
        break;
      }
    }
    console.log(
      `[trialmatch] Loop hit MAX_ITERS=${MAX_ITERS}. Trace:\n  ${toolTrace.join("\n  ")}`
    );
    return NextResponse.json({
      reply:
        lastAssistantText ||
        "I ran out of steps before finishing. Try asking me to continue, or to show the matches.",
      profile: workingProfile,
      matches: trialMatches,
      matchSummary: presentSummary || null,
      usage: cumUsage,
      trace: toolTrace,
      truncated: true,
    });
  } catch (e: any) {
    console.error("Chat error:", e);
    return NextResponse.json(
      { error: e.message ?? "Unknown error" },
      { status: 500 }
    );
  }
}
