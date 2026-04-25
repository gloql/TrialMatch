// Patient profile schema. Kept flexible — only the basics are required.
export interface PatientProfile {
  // Demographics
  age?: number;
  sex?: "male" | "female" | "other" | "prefer_not_to_say";
  location?: string; // free text: "Brooklyn, NY" or "London, UK"
  travelMiles?: number; // willingness to travel

  // Medical
  primaryCondition?: string;       // e.g. "stage III breast cancer"
  otherConditions?: string[];      // comorbidities
  currentMedications?: string[];
  priorTreatments?: string[];      // chemo, surgery, radiation, etc.

  // Optional advanced (left blank if unknown)
  biomarkers?: string[];           // HER2+, EGFR mutation, etc.
  labValues?: Record<string, string>;
  performanceStatus?: string;      // ECOG 0-4, Karnofsky, or "I can do everything normally"

  // Free notes
  notes?: string;
}

// Ordered guided-flow questions. The chat agent asks them in order, but the
// user can answer multiple at once or say "skip" / "I don't know".
export const GUIDED_QUESTIONS: Array<{
  field: keyof PatientProfile;
  prompt: string;
  required: boolean;
}> = [
  { field: "age", prompt: "How old are you?", required: true },
  { field: "sex", prompt: "What sex were you assigned at birth? (This affects eligibility for many trials.)", required: true },
  { field: "primaryCondition", prompt: "What's the main condition you're looking for trials for? Include stage or details if you know them.", required: true },
  { field: "location", prompt: "What city and state (or country) are you in?", required: true },
  { field: "travelMiles", prompt: "How far are you willing to travel for a trial? (in miles — say \"any\" if no limit)", required: false },
  { field: "otherConditions", prompt: "Any other medical conditions we should know about?", required: false },
  { field: "currentMedications", prompt: "What medications are you currently taking?", required: false },
  { field: "priorTreatments", prompt: "What treatments have you already tried for your main condition? (Skip if none.)", required: false },
  { field: "biomarkers", prompt: "Do you know any biomarkers or genetic test results? (e.g. HER2+, EGFR mutation — totally fine to skip if you don't know.)", required: false },
  { field: "performanceStatus", prompt: "How would you describe your current activity level? (e.g. \"fully active\", \"tire easily\", \"need help with daily tasks\")", required: false },
];
