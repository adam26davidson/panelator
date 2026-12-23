import { beforeEach, describe, expect, it } from "vitest";
import type { Screen, ScreenConfig } from "@/shared/api";
import { useDraftStore } from "./store";

const config: ScreenConfig = { panel: { width: 8, height: 8 }, placements: [] };
const draft = { screenId: null, name: "n", config, revision: null };

describe("the draft store's openings (spec 378 AC-18)", () => {
  beforeEach(() => useDraftStore.getState().clear());
  it("open, openSaved and clear raise the count; edits, rename and a save leave it", () => {
    const s = useDraftStore.getState;
    const start = s().openings;
    s().open(draft);
    expect(s().openings).toBe(start + 1);
    s().rename("other");
    s().setProblems([]);
    s().saved({ id: "x", revision: 1 } as unknown as Screen);
    expect(s().openings).toBe(start + 1);
    s().openSaved({ id: "x", name: "n", config, revision: 1 } as unknown as Screen);
    expect(s().openings).toBe(start + 2);
    s().clear();
    expect(s().openings).toBe(start + 3);
  });
});
