import { describe, expect, it } from "vitest";
import { CHECKPOINT_PATHS, CHECKPOINT_POSITIONS } from "../../scheduler/src/recovery/checkpoint.ts";
import { mainCatalog } from "./helpers.ts";

describe("spec 457 AC-1: what a checkpoint holds", () => {
  const wc = mainCatalog().datasets.filter((d) => d.snapshot === "writer-checkpoint");
  const matches = wc.flatMap((d) => d.match.filter((m) => m.root === "scheduler-state").map((m) => m.path));

  it("names the three writer-checkpoint datasets", () => {
    expect(wc.map((d) => d.id).sort()).toEqual(["scheduler-approvals", "scheduler-notification-state", "scheduler-work-state"]);
  });

  it("CHECKPOINT_PATHS equals the scheduler-state match paths of those datasets, as a set", () => {
    expect(new Set(CHECKPOINT_PATHS)).toEqual(new Set(matches));
    expect(CHECKPOINT_PATHS.length).toBe(new Set(CHECKPOINT_PATHS).size);
  });

  it("holds the four positions, none in or under a checkpoint path", () => {
    expect([...CHECKPOINT_POSITIONS]).toEqual(["events", "questions/log.jsonl", "actions/log.jsonl", "parameters/history.jsonl"]);
    for (const pos of CHECKPOINT_POSITIONS) for (const p of CHECKPOINT_PATHS) expect(pos === p || pos.startsWith(`${p}/`), `${pos} in ${p}`).toBe(false);
  });
});
