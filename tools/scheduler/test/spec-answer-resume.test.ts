import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { StageRun } from "../src/adapters/types.ts";
import { listClaims } from "../src/state/claims.ts";
import { writePaused } from "../src/state/paused.ts";
import { chainWorld, type ChainWorld } from "./helpers/e2e-routes.ts";
import { PARENT, specOf, repoFiles, ask, SEND, runsOf, pausedRecord, connectTelegram, holdAtVerify, specDestination } from "./helpers/e2e-chain.ts";

const question = { verdict: "question", question: ask("product", "Who should the spec serve?") };
const files = () => ({ ...repoFiles({ spec: null }), "specs/064-prev/spec.md": "# Previous\n" });
const parentWith = (path: string) => `# Product spec\n\nParent: docs/charter.md\n\n## Children\n\n- \`${path}\`\n`;

function revised(w: ChainWorld, run: StageRun, extra: Record<string, string> = {}, body = "A spec for the maintainers", invocation = 1) {
  const path = specDestination(run);
  const mark = `(maintainer answer, question #${w.questions()[0]!.id})`;
  const sha = w.push(run, {
    [path]: `${specOf()}\nFor the maintainers. ${mark}\nInvocation ${invocation}.\n`,
    [PARENT]: parentWith(path), ...extra,
  }, `spec invocation ${invocation}`);
  w.openPr(run, 12, sha, body);
  return { verdict: "revised", spec_path: path, pr_number: 12, head_sha: sha };
}

const outcomeOf = (run: { resultPath: string }) => JSON.parse(readFileSync(join(run.resultPath, "..", "outcome.json"), "utf8"));

describe("answered spec gate acceptance (spec 400 AC-4)", () => {
  it.each([0, 2])("an accepted revised spec advances even with %s spec rescues already spent", async (specRescues) => {
    let w!: ChainWorld;
    w = await chainWorld({ files: files(), issueBody: "Write a spec.", results: {
      spec: [question, (run: StageRun) => revised(w, run)], "question-check": [SEND],
    } });
    const telegram = await connectTelegram(w);
    try {
      holdAtVerify(w);
      await w.tick();
      const paused = pausedRecord(w);
      await writePaused(w.paths, { ...paused, state: { ...paused.state, specRescues } });
      w.reply("For the maintainers.");
      await w.tick();
      const runs = runsOf(w, "spec");
      expect(runs).toHaveLength(2);
      expect(runs[1]!.resume?.sessionId).toBe(runs[0]!.sessionId);
      expect(outcomeOf(runs[1]!)).toMatchObject({ outcome: "ok", resultErrors: [] });
      const [claim] = await listClaims(w.paths);
      expect(claim!.state).toMatchObject({ stage: "verify", specRescues, rescues: 0, attempt: 1 });
      expect(w.labels.has("abandoned")).toBe(false);
      expect(w.notifications.filter((n) => /abandoned/i.test(JSON.stringify(n)))).toEqual([]);
    } finally { await telegram.close(); }
  }, 120_000);

  it.each(["held", "wrong", "closing", "scope"] as const)("an ok harness result rejected for %s keeps its reason in the next prompt and abandonment", async (kind) => {
    let w!: ChainWorld;
    let invocation = 0;
    let reason = "";
    const bad = (run: StageRun) => {
      invocation++;
      const result = revised(w, run, kind === "scope" ? { "a.txt": `outside scope ${invocation}\n` } : {}, kind === "closing" ? "Closes #7" : undefined, invocation);
      const number = /specs\/(\d+)-/.exec(result.spec_path)![1];
      if (kind === "held") {
        // The competing PR appears after allocation, so the unchanged gate must reject the result.
        w.prs.set(40, { number: 40, head: "hand", sha: "0".repeat(40), body: "hand", state: "open", merged: false });
        w.addedByPr.set(40, [...(w.addedByPr.get(40) ?? []), `specs/${number}-hand/spec.md`]);
        reason ||= `result: spec number ${number} is held by PR #40`;
      } else if (kind === "wrong") {
        result.spec_path = "specs/999-wrong/spec.md";
        reason ||= `result: spec number 999 is not the reserved ${number}`;
      } else if (kind === "closing") reason = "result: spec PR body closes an issue";
      else reason = "a.txt";
      return result;
    };
    let fixes = 0;
    const badFix = (run: StageRun) => ({ head_sha: w.push(run, { "a.txt": `still outside scope ${++fixes}\n` }), addressed: [] });
    w = await chainWorld({ files: files(), issueBody: "Write a spec.", results: {
      spec: [question, ...Array.from({ length: 10 }, () => bad)],
      fix: Array.from({ length: 40 }, () => badFix), "question-check": [SEND],
    } });
    const telegram = await connectTelegram(w);
    try {
      await w.tick();
      w.reply("For the maintainers.");
      await w.tick();
      const specRuns = runsOf(w, "spec");
      expect(specRuns.length).toBeGreaterThanOrEqual(kind === "scope" ? 2 : 3);
      expect(specRuns[1]!.resume?.sessionId).toBe(specRuns[0]!.sessionId);
      expect(outcomeOf(specRuns[1]!)).toMatchObject({ outcome: "ok", resultErrors: [] });
      const next = kind === "scope" ? runsOf(w, "fix")[0]! : specRuns[2]!;
      expect(next.prompt).toContain(reason);
      if (kind === "scope") expect(next.prompt).toContain("scope");
      const notice = w.comments.find((c) => c.body.includes("spec-track rescue 2/2"));
      expect(notice).toBeDefined();
      expect(notice!.body).toContain(reason);
      expect(notice!.body.length).toBeGreaterThan(reason.length + 100);
      expect(w.labels.has("abandoned")).toBe(true);
      expect(await listClaims(w.paths)).toEqual([]);
      const notification = w.notifications.find((n) => /abandoned/i.test(JSON.stringify(n)));
      expect(notification).toMatchObject({ issue: 7, gate: "abandoned", label: "abandoned" });
      expect(notification!.text).toMatch(/^Issue #7 abandoned after the escalation path \(/);
      expect(notification!.text).toContain("spec-track rescue 2/2");
      expect(notification!.text).not.toContain(reason);
      expect(w.logs.filter((r) => r.kind === "error")).toEqual([]);
    } finally { await telegram.close(); }
  }, 180_000);
});
