// The one command of the private S3 plan (spec 456 AC-17): it reads the files it is given and prints. It writes nothing,
// starts nothing and calls no network, and nothing it prints authorizes anything.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { ceilCent, estimate, type Estimate } from "./s3-cost.ts";
import { loadOptions, loadPrices } from "./s3-options.ts";

export interface Outcome { status: 0 | 2; stdout: string; stderr: string }
export interface Env { read: (path: string) => string; now: () => Date; pricesPath: string; optionsPath: string }

const EMITS = ["estimate", "options", "checklist"];
const FLAGS = ["--emit", "--inputs", "--prices", "--options", "--now"];

const fail = (...codes: string[]): Outcome => ({ status: 2, stdout: "", stderr: `${codes.join("\n")}\n` });

function parseArgs(args: string[]): Record<string, string> | null {
  const out: Record<string, string> = {};
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i]!, value = args[i + 1];
    if (!FLAGS.includes(flag) || value === undefined || flag in out) return null;
    out[flag] = value;
  }
  return out;
}

function rounded(e: Estimate): Estimate {
  return {
    ...e,
    months: e.months.map((m) => ({ ...m, low: ceilCent(m.low), expected: ceilCent(m.expected), high: ceilCent(m.high), lines: m.lines.map((l) => ({ ...l, usd: ceilCent(l.usd) })) })),
    locked_exposure_usd_per_gb: e.locked_exposure_usd_per_gb === null ? null : ceilCent(e.locked_exposure_usd_per_gb),
    inputs: { ...e.inputs, cap_usd: ceilCent(e.inputs.cap_usd), committed_usd: ceilCent(e.inputs.committed_usd) },
  };
}

export function run(args: string[], env: Env): Outcome {
  const a = parseArgs(args);
  if (a === null) return fail("bad-argument");
  const emit = a["--emit"];
  if (emit === undefined || !EMITS.includes(emit)) return fail("bad-argument");
  let now = env.now();
  if (a["--now"] !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/.test(a["--now"]) || Number.isNaN(Date.parse(a["--now"]))) return fail("bad-argument");
    now = new Date(a["--now"]);
  }
  const read = (path: string): string | null => { try { return env.read(path); } catch { return null; } };

  if (emit === "estimate") {
    if (a["--inputs"] === undefined) return fail("bad-argument");
    const inputsText = read(a["--inputs"]);
    const pricesText = read(a["--prices"] ?? env.pricesPath);
    if (inputsText === null || pricesText === null) return fail("unreadable-file");
    let inputs: unknown;
    try { inputs = parse(inputsText); } catch { return fail("inputs-file"); }
    const prices = loadPrices(pricesText);
    if (!prices.ok) return fail(...prices.problems);
    const result = estimate(inputs, prices.prices, now);
    if ("problems" in result) return fail(...result.problems);
    return { status: 0, stdout: `${JSON.stringify(rounded(result), null, 2)}\n`, stderr: "" };
  }

  const optionsText = read(a["--options"] ?? env.optionsPath);
  if (optionsText === null) return fail("unreadable-file");
  const loaded = loadOptions(optionsText);
  if (!loaded.ok) return fail(...loaded.problems);
  const o = loaded.options;
  if (emit === "options") {
    return { status: 0, stdout: `${JSON.stringify({ regions: o.regions, protection: o.protection, copy: o.copy, noncurrent_expiry: o.noncurrent_expiry }, null, 2)}\n`, stderr: "" };
  }
  const items = o.preflight.map((i) => ({ ...i, state: "open" }));
  return { status: 0, stdout: `${JSON.stringify({ items }, null, 2)}\nauthorizes: nothing\n`, stderr: "" };
}

if (import.meta.main) {
  const r = run(process.argv.slice(2), {
    read: (p) => readFileSync(p, "utf8"), now: () => new Date(),
    pricesPath: fileURLToPath(new URL("../s3-prices.yaml", import.meta.url)), optionsPath: fileURLToPath(new URL("../s3-options.yaml", import.meta.url)),
  });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  process.exitCode = r.status;
}
