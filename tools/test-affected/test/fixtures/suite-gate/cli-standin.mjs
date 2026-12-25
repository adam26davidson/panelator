// Test fixture: a tiny stand-in for vitest's CLI. STANDIN is "hold" (until a "release" line on stdin, the import
// resolves at once as vitest's does), "exit" (exit code STANDIN_CODE) or "kill" (SIGKILL itself).
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const child = spawnSync(process.execPath, [fileURLToPath(new URL("./probe.mjs", import.meta.url))], { encoding: "utf8" });
console.log(
  `CLI ${JSON.stringify({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    part: process.env.PANELATOR_TEST_PART ?? null,
    marker: process.env.MARKER ?? null,
    child: JSON.parse(child.stdout),
    ownExecArgv: process.execArgv,
  })}`,
);
const mode = process.env.STANDIN ?? "exit";
if (mode === "hold") {
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (d) => {
    if (d.includes("release")) process.exit(Number(process.env.STANDIN_CODE ?? 0));
  });
} else if (mode === "kill") process.kill(process.pid, "SIGKILL");
else process.exitCode = Number(process.env.STANDIN_CODE ?? 0);
