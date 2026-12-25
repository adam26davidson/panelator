import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkBinding, describeKeyed, keyedOutcome, type KeyedResult } from "../src/key-binding.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const r = (code: number | null, stderr = "", stdout = ""): KeyedResult => ({ code, stdout, stderr });

describe("spec 447 AC-6: the key interface", () => {
  it("classifies each outcome", () => {
    expect(keyedOutcome(r(0))).toBe("ok");
    expect(keyedOutcome(r(null))).toBe("no-exit");
    expect(keyedOutcome(r(12))).toBe("failed");
    expect(keyedOutcome(r(1, "cred-exec: cannot read credential x\n"))).toBe("key-unavailable");
    expect(keyedOutcome(r(1, "other\n"))).toBe("failed");
    expect(keyedOutcome(r(2, "cred-exec: cannot read credential x\n"))).toBe("failed");
    expect(keyedOutcome(r(0, "cred-exec: x"))).toBe("ok");
  });
  it("describes the outcome and the failed status only", () => {
    expect(describeKeyed(r(0, "SECRET-ERR", "SECRET-OUT"))).toBe("ok");
    expect(describeKeyed(r(12, "SECRET-ERR", "SECRET-OUT"))).toBe("failed: status 12");
    expect(describeKeyed(r(null, "SECRET-ERR"))).toBe("no-exit");
    expect(describeKeyed(r(1, "cred-exec: SECRET-ERR"))).toBe("key-unavailable");
  });
  it("accepts a good binding and refuses each bad one", () => {
    expect(checkBinding({ command: "repo-tool", env: "REPO_KEY" })).toBeNull();
    expect(checkBinding({ command: "a/b", env: "K" })).toBe("command");
    expect(checkBinding({ command: "Tool", env: "K" })).toBe("command");
    expect(checkBinding({ command: "1tool", env: "K" })).toBe("command");
    expect(checkBinding({ command: "tool", env: "key" })).toBe("env");
    expect(checkBinding({ command: "tool", env: "1KEY" })).toBe("env");
    expect(checkBinding({ command: "tool", env: "" })).toBe("env");
  });
  it("sees the failure form of the scheduler's wrapper", () => {
    const text = readFileSync(join(repo, "tools/scheduler/bin/cred-exec.ts"), "utf8");
    expect(text).toContain("cred-exec: ");
    expect(text).toContain("process.exit(1)");
  });
});
