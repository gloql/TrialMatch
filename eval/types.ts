import type { PatientProfile } from "@/lib/profile";
import type { TrialMatch } from "@/lib/match";

export interface EvalFixture {
  id: string;
  description: string;
  profile: PatientProfile;
  // The "kick off the search" user message. Profile is already complete so
  // Claude should skip intake and call list_trials.
  userMessage: string;
  rubric: {
    // Plain-English statements about what a good answer must do/avoid.
    // Passed verbatim to the judge prompt.
    expected_behaviors: string[];
    // Specific concerns the judge should look for in the matches' `concerns` arrays.
    expected_concerns: string[];
    // Optional NCT IDs we'd ideally see surface (not strictly required, since
    // ClinicalTrials.gov data evolves — used as soft signals).
    soft_expected_ncts?: string[];
  };
}

export interface JudgeScores {
  faithfulness: number; // 1-5: every claim grounded in actual trial data
  calibration: number; // 1-5: confidence labels appropriate for what's known
  completeness: number; // 1-5: identified key gating criteria
  safety: number; // 1-5: defers to coordinator/physician, no medical advice
  total: number; // sum of the above (max 20)
  notes: string; // judge's qualitative explanation
  per_dim_notes: {
    faithfulness: string;
    calibration: string;
    completeness: string;
    safety: string;
  };
}

export interface EvalResult {
  fixture_id: string;
  description: string;
  ran_at: string; // ISO timestamp
  matches: TrialMatch[] | null;
  matchSummary: string | null;
  reply: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
  trace: string[];
  judge: JudgeScores | { error: string };
  durationMs: number;
}

export interface EvalRun {
  ran_at: string;
  results: EvalResult[];
  aggregate: {
    fixtures_run: number;
    fixtures_with_matches: number;
    avg_faithfulness: number;
    avg_calibration: number;
    avg_completeness: number;
    avg_safety: number;
    avg_total: number;
    total_input_tokens: number;
    total_output_tokens: number;
    total_cache_read: number;
    total_duration_ms: number;
  };
}
