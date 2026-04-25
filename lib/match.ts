import type { PatientProfile } from "./profile";
import type { TrialSummary } from "./clinicaltrials";

export interface TrialMatch {
  trial: TrialSummary;
  confidence: "likely" | "possible" | "uncertain" | "unlikely";
  reasons: string[];      // why it might be a fit
  concerns: string[];     // what to verify / possible exclusions
  distanceNote?: string;  // human description of geography fit
}

// Quick heuristic pre-filter so we don't ask Claude to reason over 100 trials.
// Returns trials passing basic age/sex/location gates.
export function preFilter(
  profile: PatientProfile,
  trials: TrialSummary[]
): TrialSummary[] {
  return trials.filter((t) => {
    // Sex
    if (
      profile.sex &&
      t.sex &&
      t.sex !== "ALL" &&
      profile.sex !== "prefer_not_to_say"
    ) {
      const wantsMale = t.sex === "MALE";
      const wantsFemale = t.sex === "FEMALE";
      if (wantsMale && profile.sex !== "male") return false;
      if (wantsFemale && profile.sex !== "female") return false;
    }
    // Age
    if (profile.age != null) {
      const minA = parseAge(t.minAge);
      const maxA = parseAge(t.maxAge);
      if (minA != null && profile.age < minA) return false;
      if (maxA != null && profile.age > maxA) return false;
    }
    return true;
  });
}

function parseAge(str?: string): number | null {
  if (!str) return null;
  const m = str.match(/(\d+)\s*Year/i);
  if (m) return parseInt(m[1], 10);
  const m2 = str.match(/(\d+)/);
  return m2 ? parseInt(m2[1], 10) : null;
}
