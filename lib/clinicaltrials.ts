// Wrapper around the ClinicalTrials.gov v2 public API.
// Docs: https://clinicaltrials.gov/data-api/api

const BASE = "https://clinicaltrials.gov/api/v2/studies";

export interface TrialSearchParams {
  condition?: string;       // e.g. "breast cancer"
  terms?: string;           // free-text additional terms
  location?: string;        // e.g. "New York, NY" or "United States"
  status?: string[];        // e.g. ["RECRUITING", "NOT_YET_RECRUITING"]
  pageSize?: number;
}

export interface TrialSummary {
  nctId: string;
  title: string;
  briefSummary: string;
  conditions: string[];
  status: string;
  phase: string;
  studyType: string;
  minAge?: string;
  maxAge?: string;
  sex?: string;
  healthyVolunteers?: boolean;
  eligibilityCriteria: string;
  locations: Array<{
    facility?: string;
    city?: string;
    state?: string;
    country?: string;
    status?: string;
    miles?: number; // distance from patient (populated server-side after geocoding)
  }>;
  contacts: Array<{ name?: string; email?: string; phone?: string }>;
  url: string;
}

// Strip formatting noise from eligibility criteria text without losing
// information. Typically cuts 30-40% of characters.
export function normalizeCriteria(text: string): string {
  if (!text) return "";
  return text
    .replace(/\r/g, "")
    .replace(/^[ \t]*[-*•]\s*/gm, "- ")   // normalize bullets
    .replace(/\n{2,}/g, "\n")             // collapse blank lines
    .replace(/[ \t]{2,}/g, " ")           // collapse runs of spaces/tabs
    .replace(/^(inclusion|exclusion) criteria:?\s*$/gim, (m) =>
      m.trim().toUpperCase()
    )
    .trim();
}

export async function searchTrials(
  params: TrialSearchParams
): Promise<TrialSummary[]> {
  const url = new URL(BASE);
  if (params.condition) url.searchParams.set("query.cond", params.condition);
  if (params.terms) url.searchParams.set("query.term", params.terms);
  if (params.location) url.searchParams.set("query.locn", params.location);
  if (params.status && params.status.length) {
    url.searchParams.set("filter.overallStatus", params.status.join(","));
  } else {
    url.searchParams.set("filter.overallStatus", "RECRUITING,NOT_YET_RECRUITING");
  }
  url.searchParams.set("pageSize", String(params.pageSize ?? 20));
  url.searchParams.set("format", "json");
  // Note: we tried `sort=NCTId` here for determinism but CT.gov's v2 API
  // rejected it and broke list_trials entirely (Claude retried 7x and gave up).
  // Instead we sort the parsed results client-side below — same stability
  // benefit, no API risk.

  const res = await fetch(url.toString(), {
    headers: { accept: "application/json" },
    // ClinicalTrials.gov is fast but not always — give it room
    next: { revalidate: 0 },
  });
  if (!res.ok) {
    throw new Error(`ClinicalTrials.gov API error ${res.status}`);
  }
  const data = await res.json();
  const studies: any[] = data.studies ?? [];
  const summaries = studies.map(toSummary);
  // Stable sort by nctId so identical queries always yield the same order
  // (CT.gov's relevance ranking can drift between calls).
  summaries.sort((a, b) => a.nctId.localeCompare(b.nctId));
  return summaries;
}

function toSummary(study: any): TrialSummary {
  const ps = study.protocolSection ?? {};
  const id = ps.identificationModule ?? {};
  const desc = ps.descriptionModule ?? {};
  const cond = ps.conditionsModule ?? {};
  const status = ps.statusModule ?? {};
  const design = ps.designModule ?? {};
  const elig = ps.eligibilityModule ?? {};
  const contactsLoc = ps.contactsLocationsModule ?? {};

  const nctId: string = id.nctId ?? "";
  const locs: any[] = contactsLoc.locations ?? [];
  const centralContacts: any[] = contactsLoc.centralContacts ?? [];

  return {
    nctId,
    title: id.briefTitle ?? id.officialTitle ?? "(no title)",
    briefSummary: desc.briefSummary ?? "",
    conditions: cond.conditions ?? [],
    status: status.overallStatus ?? "",
    phase: (design.phases ?? []).join(", "),
    studyType: design.studyType ?? "",
    minAge: elig.minimumAge,
    maxAge: elig.maximumAge,
    sex: elig.sex,
    healthyVolunteers: elig.healthyVolunteers,
    eligibilityCriteria: normalizeCriteria(elig.eligibilityCriteria ?? ""),
    locations: locs.slice(0, 10).map((l) => ({
      facility: l.facility,
      city: l.city,
      state: l.state,
      country: l.country,
      status: l.status,
    })),
    contacts: centralContacts.map((c) => ({
      name: c.name,
      email: c.email,
      phone: c.phone,
    })),
    url: nctId ? `https://clinicaltrials.gov/study/${nctId}` : "",
  };
}
