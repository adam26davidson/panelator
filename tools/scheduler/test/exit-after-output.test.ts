import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const helper = fileURLToPath(new URL("../src/service/exit-after-output.ts", import.meta.url));

function run(script: string): Promise<{ out: number; err: number; code: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", script], { stdio: ["ignore", "pipe", "pipe"] });
    let out = 0, err = 0;
    child.stdout.on("data", (b: Buffer) => { out += b.length; });
    child.stderr.on("data", (b: Buffer) => { err += b.length; });
    child.on("error", reject);
    child.on("close", (code) => resolve({ out, err, code }));
  });
}

describe("exitAfterOutput (spec 527 AC-1, AC-4)", () => {
  it("delivers large output on both pipes and exits with the code", async () => {
    const r = await run(`import { exitAfterOutput } from ${JSON.stringify(helper)};
console.log("x".repeat(1048576)); console.error("y".repeat(262144)); await exitAfterOutput(3);`);
    expect(r).toEqual({ out: 1048577, err: 262145, code: 3 });
  }, 30_000);
  it("exits with 0 when nothing was written", async () => {
    const r = await run(`import { exitAfterOutput } from ${JSON.stringify(helper)}; await exitAfterOutput(0);`);
    expect(r).toEqual({ out: 0, err: 0, code: 0 });
  }, 30_000);
});
