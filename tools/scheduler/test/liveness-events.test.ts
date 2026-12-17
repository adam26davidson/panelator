import { describe, expect, it, vi } from "vitest";
import { statePaths } from "../src/state/paths.ts";
import { livenessReleases } from "../src/events/liveness.ts";
import { openIndex } from "../src/events/index.ts";

vi.mock("../src/events/index.ts", () => ({ openIndex: vi.fn() }));

describe("liveness event query (spec 282 AC-4)", () => {
  it("opens a read-only index, bounds the seven-day window, filters transitions, and closes it", () => {
    const all = vi.fn(() => [
      { at: "2026-10-05T12:30:00.000Z", issue: 3, payload: JSON.stringify({ event: "liveness_expired", from: "implement" }) },
      { at: "2026-10-10T12:30:00.000Z", issue: 4, payload: JSON.stringify({ event: "checks", from: "verify" }) },
      { at: "2026-10-12T12:30:00.000Z", issue: 7, payload: JSON.stringify({ event: "liveness_expired", from: "verify" }) },
    ]);
    const close = vi.fn();
    const prepare = vi.fn(() => ({ all }));
    vi.mocked(openIndex).mockReturnValue({ prepare, close } as unknown as ReturnType<typeof openIndex>);
    const paths = statePaths("/unused");
    expect(livenessReleases(paths, new Date("2026-10-12T12:30:00Z"))).toEqual([
      { at: "2026-10-05T12:30:00.000Z", issue: 3, from: "implement" },
      { at: "2026-10-12T12:30:00.000Z", issue: 7, from: "verify" },
    ]);
    expect(openIndex).toHaveBeenCalledWith(paths, { readOnly: true });
    expect(prepare).toHaveBeenCalledWith(expect.stringContaining("kind = 'chain.transition' AND at >= ? AND at <= ? ORDER BY at, rowid"));
    expect(all).toHaveBeenCalledWith("2026-10-05T12:30:00.000Z", "2026-10-12T12:30:00.000Z");
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes the index when reading fails, and propagates the error", () => {
    const close = vi.fn();
    vi.mocked(openIndex).mockReturnValue({ prepare: () => { throw new Error("unreadable index"); }, close } as unknown as ReturnType<typeof openIndex>);
    expect(() => livenessReleases(statePaths("/unused"), new Date("2026-10-12T12:30:00Z"))).toThrow("unreadable index");
    expect(close).toHaveBeenCalledOnce();
  });
});
