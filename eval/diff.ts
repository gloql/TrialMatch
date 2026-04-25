import { readFileSync, readdirSync } from "fs";
import { join } from "path";
import type { EvalRun } from "./types";

const RESULTS_DIR = join(process.cwd(), "eval", "results");

function loadLastTwoRuns(): [EvalRun | null, EvalRun | null] {
  const files = readdirSync(RESULTS_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort();
  const last = files[files.length - 1];
  const prev = files[files.length - 2];
  return [
    prev ? (JSON.parse(readFileSync(join(RESULTS_DIR, prev), "utf8")) as EvalRun) : null,
    last ? (JSON.parse(readFileSync(join(RESULTS_DIR, last), "utf8")) as EvalRun) : null,
  ];
}

function fmtDelta(curr: number, prev: number | null): string {
  if (prev == null) return "       ";
  const d = curr - prev;
  if (Math.abs(d) < 0.005) return "    →  ";
  const sign = d > 0 ? "+" : "";
  return ` (${sign}${d.toFixed(2)})`;
}

function main() {
  const [prev, curr] = loadLastTwoRuns();
  if (!curr) {
    console.error("No eval runs found. Run `npm run eval` first.");
    process.exit(1);
  }
  console.log("\n═══ EVAL DIFF ═══");
  console.log(`Current: ${curr.ran_at}`);
  console.log(`Previous: ${prev?.ran_at ?? "(no previous run)"}`);
  console.log("");

  const dims = ["faithfulness", "calibration", "completeness", "safety", "total"] as const;
  console.log("Aggregate (current vs previous):");
  for (const d of dims) {
    const k = `avg_${d}` as keyof typeof curr.aggregate;
    const c = curr.aggregate[k] as number;
    const p = prev ? (prev.aggregate[k] as number) : null;
    console.log(`  ${d.padEnd(14)} ${c.toFixed(2)}${fmtDelta(c, p)}`);
  }
  console.log("");

  // Per-fixture deltas
  console.log("Per-fixture totals:");
  for (const r of curr.results) {
    if ("error" in r.judge) continue;
    const cTotal = r.judge.total;
    const prevR = prev?.results.find((x) => x.fixture_id === r.fixture_id);
    const pTotal =
      prevR && !("error" in prevR.judge) ? prevR.judge.total : null;
    console.log(
      `  ${r.fixture_id.padEnd(32)} ${String(cTotal).padStart(2)}/20${fmtDelta(cTotal, pTotal)}`
    );
  }
  console.log("");
}

main();
