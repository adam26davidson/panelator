// Read-only context for agents on the runner. Never open a serial port or inspect other USB devices.
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { parse } from "yaml";
import { loadConfig } from "./config.ts";
import { findPort, type PortDeps } from "./port.ts";

export function observePort(deps: PortDeps): "candidate" | "absent" | "ambiguous" | "unknown" {
  try {
    if (deps.env.PANELATOR_HIL_PORT) return findPort(deps).found ? "candidate" : "unknown";
    const names = deps.list().filter((name) => deps.prefixes.some((prefix) => name.startsWith(prefix)));
    if (!names.length) return "absent";
    if (names.length > 1) return "ambiguous";
    const port = findPort({ ...deps, list: () => names });
    return port.found && deps.exists(port.path) ? "candidate" : "unknown";
  } catch {
    return "unknown";
  }
}

if (import.meta.main) {
  const { rig } = parse(readFileSync(new URL("../../../hardware/status.yaml", import.meta.url), "utf8"));
  const serial = observePort({
    env: process.env,
    prefixes: loadConfig().port_prefixes,
    list: () => readdirSync("/dev/serial/by-id"),
    exists: (file) => /^\/dev\/tty(?:USB|ACM)\d+$/.test(realpathSync(file)) && statSync(file).isCharacterDevice(),
  });
  console.log(JSON.stringify({
    reported_wiring: rig,
    this_host: { observed_at: new Date().toISOString(), serial },
    limitation: "A serial candidate does not prove board identity, attached hardware, power or visible output.",
  }, null, 2));
}
