// Spec 513 AC-1, AC-2, AC-5: the check run's external_id and the command that completes an abandoned one.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { main, type CliDeps } from "../src/cli.ts";
import { schemaErrors } from "../src/result.ts";
import { FakeClock, SHA } from "./fakes.ts";

interface Req { method: string; url: string; body: any }
type Run = { id: number; name: string; status: string; external_id?: string | null };

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function setup(pages: Run[][] = [], env: Record<string, string> = {}, opts: { readFails?: boolean; patches?: Array<number> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "hil-abandoned-"));
  dirs.push(dir);
  const reqs: Req[] = [];
  const out: string[] = [];
  const total = pages.flat().length;
  const patches = [...(opts.patches ?? [])];
  const fakeFetch = (async (url: string, init: RequestInit) => {
    reqs.push({ method: init.method!, url, body: init.body ? JSON.parse(init.body as string) : undefined });
    if (init.method === "GET") {
      if (opts.readFails) return new Response("boom", { status: 500 });
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      return new Response(JSON.stringify({ total_count: total, check_runs: pages[page - 1] ?? [] }), { status: 200 });
    }
    if (init.method === "PATCH" && patches.length > 0) return new Response("nope", { status: patches.shift()! });
    return new Response(JSON.stringify({ id: 4242 }), { status: 200 });
  }) as unknown as typeof fetch;
  const deps: CliDeps = {
    env: { GITHUB_REPOSITORY: "o/r", GITHUB_TOKEN: "tok", GITHUB_RUN_ID: "77", GITHUB_EVENT_NAME: "pull_request", GITHUB_REF: "refs/pull/1/merge", ...env },
    fetch: fakeFetch, hardware: {} as CliDeps["hardware"], clock: new FakeClock(), out: (l) => out.push(l),
  };
  return { dir, deps, reqs, out };
}

describe("the check run carries its workflow run's id (spec 513 AC-1)", () => {
  it("sends external_id as a string beside details_url", async () => {
    const t = setup([], { GITHUB_SERVER_URL: "https://github.com" });
    const state = join(t.dir, "s.json");
    expect(await main(["start", "--sha", SHA, "--state", state], t.deps)).toBe(0);
    expect(t.reqs[0]!.body).toMatchObject({ name: "hil", head_sha: SHA, status: "in_progress", external_id: "77", details_url: "https://github.com/o/r/actions/runs/77" });
  });
  it.each(["", undefined])("leaves it out when GITHUB_RUN_ID is %j", async (v) => {
    const t = setup([], { GITHUB_RUN_ID: v as string });
    expect(await main(["start", "--sha", SHA, "--state", join(t.dir, "s.json")], t.deps)).toBe(0);
    expect(t.reqs[0]!.body).not.toHaveProperty("external_id");
  });
  it("complete-failed without a state file creates the check with it", async () => {
    const t = setup();
    await main(["complete-failed", "--sha", SHA, "--state", join(t.dir, "s.json"), "--result", join(t.dir, "r.json")], t.deps);
    expect(t.reqs[0]!.body.external_id).toBe("77");
  });
});

describe("complete-abandoned (spec 513 AC-2, AC-5)", () => {
  const args = (dir: string) => ["complete-abandoned", "--sha", SHA, "--board-result", "cancelled", "--state", join(dir, "s.json"), "--result", join(dir, "r.json")];
  const mixed: Run[][] = [
    [
      { id: 1, name: "hil", status: "in_progress", external_id: "77" },
      { id: 2, name: "hil", status: "in_progress", external_id: "78" },
      { id: 3, name: "hil", status: "in_progress" },
      { id: 4, name: "hil", status: "completed", external_id: "77" },
    ],
    [
      { id: 5, name: "hil-aot", status: "queued", external_id: "77" },
      { id: 6, name: "build", status: "in_progress", external_id: "77" },
      { id: 7, name: "hilton", status: "in_progress", external_id: "77" },
    ],
  ];

  it("reads every page and completes only this run's open HIL check runs, in order", async () => {
    const t = setup(mixed);
    expect(await main(args(t.dir), t.deps)).toBe(0);
    const gets = t.reqs.filter((r) => r.method === "GET");
    expect(gets).toHaveLength(2);
    expect(gets[0]!.url).toContain(`/repos/o/r/commits/${SHA}/check-runs?filter=all&per_page=100`);
    const patches = t.reqs.filter((r) => r.method === "PATCH");
    expect(patches.map((p) => p.url.split("/").pop())).toEqual(["1", "5"]);
    expect(t.out).toEqual(["hil: completed abandoned check run 1 (hil)", "hil: completed abandoned check run 5 (hil-aot)"]);
    expect(t.reqs.some((r) => r.method === "POST")).toBe(false);
    expect(existsSync(join(t.dir, "s.json"))).toBe(false);
    expect(existsSync(join(t.dir, "r.json"))).toBe(false);
  });

  it("posts a valid harness failure", async () => {
    const t = setup(mixed);
    await main(args(t.dir), t.deps);
    const body = t.reqs.find((r) => r.method === "PATCH")!.body;
    expect(body).toMatchObject({ status: "completed", conclusion: "failure", output: { title: "hil: fail" } });
    const result = JSON.parse(body.output.text);
    expect(schemaErrors(result)).toBeNull();
    expect(result).toMatchObject({ outcome: "fail", sha: SHA, run_id: 77 });
    expect(result.tests).toHaveLength(1);
    expect(result.tests[0]).toMatchObject({ name: "harness", status: "fail" });
    expect(result.tests[0].message).toBe("the board job ended (cancelled) without completing this check run: its runner stopped or lost the job");
  });

  it("says so when none is left", async () => {
    const t = setup([[{ id: 4, name: "hil", status: "completed", external_id: "77" }]]);
    expect(await main(args(t.dir), t.deps)).toBe(0);
    expect(t.out).toEqual(["hil: no check run of this workflow run was left in progress"]);
    expect(t.reqs.some((r) => r.method === "PATCH")).toBe(false);
  });

  it.each(["", undefined])("exits 2 with no request when GITHUB_RUN_ID is %j", async (v) => {
    const t = setup(mixed, { GITHUB_RUN_ID: v as string });
    expect(await main(args(t.dir), t.deps)).toBe(2);
    expect(t.out).toEqual(["GITHUB_RUN_ID is not set"]);
    expect(t.reqs).toHaveLength(0);
  });

  it("exits 1 when the read fails", async () => {
    const t = setup(mixed, {}, { readFails: true });
    expect(await main(args(t.dir), t.deps)).toBe(1);
    expect(t.out[0]).toMatch(new RegExp(`^hil: the check runs of ${SHA} could not be read: GET .*500`));
    expect(t.reqs.some((r) => r.method === "PATCH")).toBe(false);
  });

  it("goes on after a completion that failed, and exits 1", async () => {
    const t = setup(mixed, {}, { patches: [403] });
    expect(await main(args(t.dir), t.deps)).toBe(1);
    expect(t.out[0]).toMatch(/^hil: check run 1 was not completed: PATCH .*403/);
    expect(t.out[1]).toBe("hil: completed abandoned check run 5 (hil-aot)");
  });
});
