import type { StatePaths } from "../state/paths.ts";
import { writeParties } from "./approve.ts";
import { readParties } from "./gate.ts";
import { appendContactLog } from "./log.ts";
import { keepDecision, readScopeRecord, utcDate, validDate, writeScopeRecord } from "./scope-decision.ts";

/** Spec 099 AC-9: `contacts list` and `contacts remove <party>`; `contacts log` is spec 083's. */
export async function contactsCommand(verb: string, party: string | undefined, deps: { paths: StatePaths; now: () => Date }): Promise<{ lines: string[]; exitCode: number }> {
  const parties = await readParties(deps.paths);
  if (verb === "list") return { lines: [JSON.stringify(parties, null, 2)], exitCode: 0 };
  if (verb === "remove") {
    const found = party ? parties.find((p) => p.party === party) : undefined;
    if (!party || !found) return { lines: [`unknown party ${party ?? ""}`.trim()], exitCode: 1 };
    await writeParties(deps.paths, parties.filter((p) => p.party !== party));
    await appendContactLog(deps.paths, { at: deps.now().toISOString(), event: "removed", actor: "maintainer", party, entry: found });
    return { lines: [JSON.stringify(found)], exitCode: 0 };
  }
  return { lines: ["usage: contacts list|remove <party>|log [--since time]"], exitCode: 1 };
}

const SCOPE_USAGE = "usage: contacts scope [keep --until <YYYY-MM-DD> | keep --until-issue <n> | clear]";

/** Spec 281 AC-6: `contacts scope`, `contacts scope keep` and `contacts scope clear`. `words` are the arguments after `scope`. They call GitHub for nothing. */
export async function scopeCommand(words: string[], deps: { paths: StatePaths; now: () => Date; log: (rec: Record<string, unknown>) => void }): Promise<{ lines: string[]; exitCode: number }> {
  const rec = await readScopeRecord(deps.paths, deps.log);
  const [verb, ...rest] = words;
  if (!verb) return { lines: [JSON.stringify(rec)], exitCode: 0 };
  if (verb === "clear" && rest.length === 0) {
    await writeScopeRecord(deps.paths, { asked: null, decision: null });
    deps.log({ kind: "contact-scope-ended", reason: "cleared" });
    return { lines: ["cleared"], exitCode: 0 };
  }
  if (verb !== "keep") return { lines: [SCOPE_USAGE], exitCode: 1 };
  const flags = new Map<string, string | undefined>();
  for (let i = 0; i < rest.length; i += 2) {
    const f = rest[i]!;
    if ((f !== "--until" && f !== "--until-issue") || flags.has(f)) return { lines: [SCOPE_USAGE], exitCode: 1 };
    flags.set(f, rest[i + 1]);
  }
  if (flags.size !== 1) return { lines: [SCOPE_USAGE], exitCode: 1 };
  const now = deps.now();
  let term: { until: string | null; until_issue: number | null };
  if (flags.has("--until")) {
    const v = flags.get("--until");
    if (!v || !validDate(v) || v < utcDate(now)) return { lines: [SCOPE_USAGE], exitCode: 1 };
    term = { until: v, until_issue: null };
  } else {
    const v = flags.get("--until-issue");
    if (!v || !/^\d+$/.test(v) || !Number.isSafeInteger(Number(v)) || Number(v) < 1) return { lines: [SCOPE_USAGE], exitCode: 1 };
    term = { until: null, until_issue: Number(v) };
  }
  if (!rec.asked) return { lines: ["no wider scope is on record; nothing to keep"], exitCode: 1 };
  const decision = keepDecision(rec.asked.found, term, "command", now);
  await writeScopeRecord(deps.paths, { asked: rec.asked, decision });
  deps.log({ kind: "contact-scope-decision", until: decision.until, until_issue: decision.until_issue, by: "command" });
  return { lines: [JSON.stringify(decision)], exitCode: 0 };
}
