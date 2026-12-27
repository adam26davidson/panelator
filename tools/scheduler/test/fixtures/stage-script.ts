// Throwaway "harness" for runner tests: replays an events file to stdout, optionally writes a result, exits.
// argv: <eventsFile> <resultPath|-> <exitCode> [sleepMs] [resultJson]
import { readFileSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";

const [eventsFile, resultPath, exitCode, sleepMs, resultJson] = process.argv.slice(2);
for (const line of readFileSync(eventsFile, "utf8").split("\n")) if (line.trim()) process.stdout.write(line + "\n");
if (resultPath && resultPath !== "-" && resultJson) writeFileSync(resultPath, resultJson);
if (process.env.SPAWN_GRANDCHILD === "1") {
  // a grandchild that ignores SIGTERM, to prove process-group kill (AC-23)
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{}); setInterval(()=>{}, 1000)"], { stdio: "ignore" });
  writeFileSync(process.env.GRANDCHILD_PID_FILE ?? "/dev/null", String(child.pid));
}
if (process.env.ENV_DUMP_FILE) writeFileSync(process.env.ENV_DUMP_FILE, JSON.stringify({ actor: process.env.PANELATOR_ACTOR, run_id: process.env.PANELATOR_RUN_ID }));
// Spec 186 AC-6: report the PATH, whether the stage itself holds the secret, and what the wrapped child sees. Never the secret.
if (process.env.SHIM_PROBE_FILE) {
  const wrapped = spawnSync("fakecmd", ["--env"], { encoding: "utf8" }).stdout?.trim() ?? "";
  writeFileSync(process.env.SHIM_PROBE_FILE, JSON.stringify({ path: process.env.PATH, own_secret: process.env.FAKE_SECRET === undefined ? "unset" : "set", wrapped }));
}
// Spec 550 AC-4: what the stage's own environment reaches through the gh shim and the git credential helper.
if (process.env.LANE_PROBE_FILE) {
  const env = { ...process.env, PATH: (process.env.PATH ?? "").replace(":", `:${process.env.LANE_PROBE_FAKE_BIN}:`) };
  const ghRun = spawnSync("gh", ["pr", "list"], { env, encoding: "utf8" });
  const gh = ghRun.stdout || String(ghRun.stderr) + String(ghRun.error);
  const helper = spawnSync(process.execPath, [process.env.GIT_CONFIG_VALUE_1 ?? "", "get"], { env, input: "protocol=https\nhost=github.com\n\n", encoding: "utf8" }).stdout ?? "";
  writeFileSync(process.env.LANE_PROBE_FILE, JSON.stringify({ gh, helper, tokenFile: process.env.PANELATOR_TOKEN_FILE, env: Object.values(process.env) }));
}
const ms = Number(sleepMs ?? 0);
if (ms > 0) setTimeout(() => process.exit(Number(exitCode)), ms);
else process.exit(Number(exitCode));
