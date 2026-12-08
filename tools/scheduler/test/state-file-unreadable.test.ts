// Spec 132 AC-6, the acceptance test of issue #274: a NUL-filled state file is named, and the infra health input goes on.
import { expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildInfraHealthInput } from "../src/standing/infra-health-input.ts";
import { readAgentState } from "../src/standing/state.ts";
import { awsWorld } from "./helpers/aws.ts";

const NOW = new Date("2026-11-14T12:00:00Z");
const NULS = "\u0000".repeat(64);

it("builds the infra health input over NUL-filled state files, reporting each, and the strict read names an unreadable agent state", async () => {
  const w = await awsWorld({ start: NOW.toISOString() });
  const paths = w.ctx.paths;
  for (const file of [paths.diskSweep, paths.awsCost, paths.awsLedger]) writeFileSync(file, NULS);
  const logs: Record<string, unknown>[] = [];
  const input = await buildInfraHealthInput({ paths, pollIntervalS: 45, freeSpace: async () => ({ bytes: 5, inodes: null }), log: (r) => logs.push(r), aws: w.ctx }, [], null, NOW);
  const files = [paths.diskSweep, paths.awsLedger, paths.awsCost];
  expect(input.unreadable_files.map((u) => u.file)).toEqual(files);
  for (const u of input.unreadable_files) expect(u.error).toContain(u.file);
  expect(logs.filter((l) => l.kind === "state-file-unreadable").map((l) => l.file)).toEqual(files);

  const agent = join(paths.agents, "infra-health.json");
  writeFileSync(agent, NULS);
  await expect(readAgentState(paths, "infra-health")).rejects.toThrow(agent);
});
