// Test fixture (spec 460 AC-5): takes the gate under a test-only name, reports each step on stdout, and leaves on a
// "release" line. argv: <name> <exit code>. Never uses the production name.
import { acquireGate } from "../../../src/suite-gate.ts";

const [name, code = "0"] = process.argv.slice(2);
const r = await acquireGate({ name, pollMs: 50 });
if (r.status !== "admitted") {
  console.log(`NOT-ADMITTED ${r.status}`);
  process.exit(r.status === "cancelled" ? 143 : 1);
}
console.log(`ENTERED ${Date.now()}`);
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d: string) => {
  if (d.includes("release")) {
    console.log(`LEFT ${Date.now()}`);
    process.exit(Number(code));
  }
});
// stdin keeps this process alive; the unreferenced gate socket must not be what does
