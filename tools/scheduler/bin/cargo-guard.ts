#!/usr/bin/env node
// Entry of the cargo guard (spec 511 AC-2).
import { cargoTargetRefusal } from "../src/runner/cargo-guard.ts";

const msg = cargoTargetRefusal(process.argv.slice(2), process.env, process.cwd());
if (msg !== null) {
  process.stderr.write(msg + "\n");
  process.exit(101);
}
process.exit(0);
