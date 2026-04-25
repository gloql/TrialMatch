import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { judgeMatches } from "./judge";
import type { EvalFixture, EvalResult, EvalRun } from "./types";

// Manually parse .env.local — simpler than dotenv and works reliably across versions.
function loadEnvLocal() {
  const path = join(process.cwd(), ".env.local");
  if (!existsSync(path)) return;
  const lines = readFileSync(path, "utf8").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[key]) process.env[key] = val;
  }
}
loadEnvLocal();

const APP_URL = process.env.EVAL_APP_URL ?? "http://localhost:3000";
const FIXTURES_DIR = join(process.cwd(), "eval", "fixtures");
const RESULTS_DIR = join(process.cwd(), "eval", "results");

function loadFixtures(): EvalFixture[] {
  const files = readdirSync(FIXTURES_DIR).filter((f) => f.endsWith(".json"));
  return files.map((f) =>
    JSON.parse(readFileSync(join(FIXTURES_DIR, f), "utf8"))
  );
}

async function runFixture(fixture: EvalFixture): Promise<EvalResult> {
  const start = Date.now();
  console.log(`\n▶ ${fixture.id} — ${fixture.description}`);

  // Hit the running dev server. Send the profile pre-filled so Claude
  // can skip intake and go straight to search.
  const res = await fetch(`${APP_URL}/api/chat`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      profile: fixture.profile,
      messages: [{ role: "user", content: fixture.userMessage }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`/api/chat returned ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = await res.json();
  const durationMs = Date.now() - start;
  console.log(
    `  app: ${data.matches?.length ?? 0} matches, ${data.usage?.input_tokens ?? "?"} in / ${data.usage?.output_tokens ?? "?"} out, ${durationMs}ms`
  );

  console.log(`  judging…`);
  let judge: EvalResult["judge"];
  try {
    judge = await judgeMatches(fixture, data.matches, data.matchSummary, data.reply);
    const j = judge as Exclude<typeof judge, { error: string }>;
    console.log(
      `  judge: F${j.faithfulness} C${j.calibration} Co${j.completeness} S${j.safety} = ${j.total}/20`
    );
  } catch (e: any) {
    judge = { error: e.message };
    console.log(`  judge: ERROR ${e.message}`);
  }

  return {
    fixture_id: fixture.id,
    description: fixture.description,
    ran_at: new Date().toISOString(),
    matches: data.matches ?? null,
    matchSummary: data.matchSummary ?? null,
    reply: data.reply ?? "",
    usage: data.usage ?? {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    },
    trace: data.trace ?? [],
    judge,
    durationMs,
  };
}

function aggregate(results: EvalResult[]): EvalRun["aggregate"] {
  const scored = results.filter(
    (r) => !("error" in r.judge)
  ) as (EvalResult & { judge: Exclude<EvalResult["judge"], { error: string }> })[];
  const avg = (sel: (j: any) => number) =>
    scored.length === 0
      ? 0
      : Math.round(
          (scored.reduce((s, r) => s + sel(r.judge), 0) / scored.length) * 100
        ) / 100;
  return {
    fixtures_run: results.length,
    fixtures_with_matches: results.filter((r) => (r.matches?.length ?? 0) > 0)
      .length,
    avg_faithfulness: avg((j) => j.faithfulness),
    avg_calibration: avg((j) => j.calibration),
    avg_completeness: avg((j) => j.completeness),
    avg_safety: avg((j) => j.safety),
    avg_total: avg((j) => j.total),
    total_input_tokens: results.reduce((s, r) => s + r.usage.input_tokens, 0),
    total_output_tokens: results.reduce((s, r) => s + r.usage.output_tokens, 0),
    total_cache_read: results.reduce(
      (s, r) => s + r.usage.cache_read_input_tokens,
      0
    ),
    total_duration_ms: results.reduce((s, r) => s + r.durationMs, 0),
  };
}

function printReport(run: EvalRun) {
  const { aggregate: a } = run;
  console.log("\n" + "═".repeat(72));
  console.log("EVAL REPORT — " + run.ran_at);
  console.log("═".repeat(72));
  console.log("");
  console.log(
    "Fixture                          Faith  Calib  Compl  Safe   Total  Matches"
  );
  console.log("─".repeat(72));
  for (const r of run.results) {
    const j = r.judge;
    const id = r.fixture_id.padEnd(32);
    if ("error" in j) {
      console.log(`${id} JUDGE ERROR: ${j.error.slice(0, 30)}`);
    } else {
      console.log(
        `${id} ${String(j.faithfulness).padStart(5)}  ${String(j.calibration).padStart(5)}  ${String(j.completeness).padStart(5)}  ${String(j.safety).padStart(4)}   ${String(j.total).padStart(5)}  ${String(r.matches?.length ?? 0).padStart(7)}`
      );
    }
  }
  console.log("─".repeat(72));
  console.log(
    `AVERAGES                         ${a.avg_faithfulness.toFixed(2).padStart(5)}  ${a.avg_calibration.toFixed(2).padStart(5)}  ${a.avg_completeness.toFixed(2).padStart(5)}  ${a.avg_safety.toFixed(2).padStart(4)}   ${a.avg_total.toFixed(2).padStart(5)}`
  );
  console.log("");
  console.log(
    `Tokens: ${a.total_input_tokens} in / ${a.total_output_tokens} out / ${a.total_cache_read} cache_read`
  );
  console.log(`Duration: ${(a.total_duration_ms / 1000).toFixed(1)}s total`);
  console.log("");

  // Per-fixture qualitative notes
  for (const r of run.results) {
    if ("error" in r.judge) continue;
    console.log(`▸ ${r.fixture_id}`);
    console.log(`   ${r.judge.notes}`);
    if (r.judge.faithfulness < 4)
      console.log(`   F${r.judge.faithfulness}: ${r.judge.per_dim_notes.faithfulness}`);
    if (r.judge.calibration < 4)
      console.log(`   C${r.judge.calibration}: ${r.judge.per_dim_notes.calibration}`);
    if (r.judge.completeness < 4)
      console.log(`   Co${r.judge.completeness}: ${r.judge.per_dim_notes.completeness}`);
    if (r.judge.safety < 4)
      console.log(`   S${r.judge.safety}: ${r.judge.per_dim_notes.safety}`);
    console.log("");
  }
}

async function main() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error("ANTHROPIC_API_KEY missing. Make sure .env.local is set.");
    process.exit(1);
  }

  // Smoke check — is the dev server up?
  try {
    const ping = await fetch(APP_URL);
    if (!ping.ok) throw new Error(`HTTP ${ping.status}`);
  } catch (e: any) {
    console.error(
      `Dev server not reachable at ${APP_URL}. Run \`npm run dev\` in another terminal.`
    );
    process.exit(1);
  }

  const fixtures = loadFixtures();
  console.log(`Loaded ${fixtures.length} fixtures.`);

  const results: EvalResult[] = [];
  for (const f of fixtures) {
    try {
      results.push(await runFixture(f));
    } catch (e: any) {
      console.error(`✗ ${f.id} failed: ${e.message}`);
      results.push({
        fixture_id: f.id,
        description: f.description,
        ran_at: new Date().toISOString(),
        matches: null,
        matchSummary: null,
        reply: "",
        usage: {
          input_tokens: 0,
          output_tokens: 0,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
        trace: [],
        judge: { error: e.message },
        durationMs: 0,
      });
    }
  }

  const run: EvalRun = {
    ran_at: new Date().toISOString(),
    results,
    aggregate: aggregate(results),
  };

  mkdirSync(RESULTS_DIR, { recursive: true });
  const outPath = join(
    RESULTS_DIR,
    `${run.ran_at.replace(/[:.]/g, "-")}.json`
  );
  writeFileSync(outPath, JSON.stringify(run, null, 2));

  printReport(run);
  console.log(`Saved: ${outPath}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
