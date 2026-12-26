// The rig's network file and the network configuration written to the board's NVS (spec 182 AC-17). The passphrase
// reaches only the CSV file: no argument, result or log holds it.
import { chmodSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ToolResult } from "./flasher.ts";

export interface NetFile {
  ssid: string;
  psk: string;
  host: string;
  port: number;
}

export const netFilePath = (env: Record<string, string | undefined>): string => {
  if (env.PANELATOR_HIL_NET) return env.PANELATOR_HIL_NET;
  // The rig's real network file (spec 255 AC-9): no test may reach it.
  if (process.env.VITEST) throw new Error("PANELATOR_HIL_NET is not set: under the test runner the harness refuses the home network file; set PANELATOR_HIL_NET to a file in a temporary directory");
  return join(env.HOME || homedir(), ".config", "panelator-hil", "rig-net.json");
};

const KEYS = ["ssid", "psk", "host", "port"] as const;
const bytes = (s: string): number => Buffer.byteLength(s, "utf8");
const isIpv4 = (s: string): boolean => /^(\d{1,3}\.){3}\d{1,3}$/.test(s) && s.split(".").every((part) => Number(part) <= 255);

const VALID: Record<(typeof KEYS)[number], (v: unknown) => boolean> = {
  ssid: (v) => typeof v === "string" && bytes(v) >= 1 && bytes(v) <= 32 && !v.includes("\0"),
  psk: (v) => typeof v === "string" && (v === "" || (bytes(v) >= 8 && bytes(v) <= 63)) && !v.includes("\0"),
  host: (v) => typeof v === "string" && isIpv4(v),
  port: (v) => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 65535,
};

function parseObject(path: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    // A parser's own message quotes the text, which holds the passphrase.
    const code = (e as NodeJS.ErrnoException).code;
    throw new Error(`the network file ${path} ${code ? `cannot be read (${code})` : "is not JSON"}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new Error(`the network file ${path} is not a JSON object`);
  return parsed as Record<string, unknown>;
}

/** Reads and checks the network file. Every refusal names the path and the problem, never a value. */
export function readNetFile(path: string): NetFile {
  let mode: number;
  let dirMode: number;
  try {
    mode = statSync(path).mode;
    dirMode = statSync(dirname(path)).mode;
  } catch {
    throw new Error(`the network file ${path} is missing`);
  }
  if (mode & 0o044) throw new Error(`the network file ${path} may be read by the group or others (mode ${(mode & 0o777).toString(8)}, expected 600)`);
  if (dirMode & 0o011) {
    throw new Error(`the directory of the network file ${path} may be entered by the group or others (mode ${(dirMode & 0o777).toString(8)}, expected 700)`);
  }
  const o = parseObject(path);
  const unknown = Object.keys(o).filter((k) => !(KEYS as readonly string[]).includes(k));
  // An unknown key's name is not quoted: it could be a value put in the wrong place.
  if (unknown.length) throw new Error(`the network file ${path} is malformed: it has a key other than ${KEYS.join(", ")}`);
  for (const key of KEYS) {
    if (!(key in o)) throw new Error(`the network file ${path} is malformed: key ${key} is missing`);
    if (!VALID[key](o[key])) throw new Error(`the network file ${path} is malformed: key ${key} has the wrong type or is out of range`);
  }
  return o as unknown as NetFile;
}

export interface Secrets {
  ssid: string[];
  host: string[];
  psk: string[];
}

/** Whatever of the three can be read, whether or not the file would be accepted: what must be kept out of output. */
export function secretsOf(path: string): Secrets {
  const secrets: Secrets = { ssid: [], host: [], psk: [] };
  try {
    const o = parseObject(path);
    for (const key of ["ssid", "host", "psk"] as const) {
      const value = o[key];
      if (typeof value === "string" && value !== "") secrets[key].push(value);
    }
  } catch {
    // Nothing to read: nothing the harness could have published.
  }
  return secrets;
}

/** `text` with every secret replaced. A host the board names on its net line counts too. */
export function redactor(secrets: Secrets, boardLines: string): (text: string) => string {
  const hosts = [...boardLines.matchAll(/panelator net config=ok host=(\S+)/g)].map((m) => m[1]!);
  const pairs = [
    ...secrets.psk.map((v) => [v, "<psk>"] as const),
    ...secrets.ssid.map((v) => [v, "<ssid>"] as const),
    ...[...secrets.host, ...hosts.filter((h) => !h.startsWith("<"))].map((v) => [v, "<host>"] as const),
  ].sort((a, b) => b[0].length - a[0].length);
  return (text) => pairs.reduce((t, [value, mark]) => t.split(value).join(mark), text);
}

const quoted = (value: string): string => `"${value.replace(/"/g, '""')}"`;

/** The CSV of namespace `net` for ESP-IDF's NVS partition generator; the CA is read from the file beside it. */
export function netCsv(values: { ssid: string; pass: string; url: string }, caFile: string): string {
  return [
    "key,type,encoding,value",
    "net,namespace,,",
    `ssid,data,string,${quoted(values.ssid)}`,
    `pass,data,string,${quoted(values.pass)}`,
    `url,data,string,${quoted(values.url)}`,
    `ca,file,string,${caFile}`,
    "",
  ].join("\n");
}

export interface NvsGenerator {
  /** Turns `<dir>/<csv>` into `<dir>/<bin>`, an NVS partition of `size` bytes. */
  generate(dir: string, csv: string, bin: string, size: number): Promise<ToolResult>;
}

export const NVS_CSV = "net.csv";
export const NVS_BIN = "net.bin";
const CA_COPY = "net-ca.pem";
/** The most an NVS string holds beside its terminating NUL, as the firmware checks (spec 182 AC-1). */
export const CA_MAX_BYTES = 3999;

/** Writes the NVS image into `dir` (mode 0700) and removes the CSV; the caller removes the image after the flash. */
export async function writeNvsImage(
  generator: NvsGenerator,
  dir: string,
  values: { ssid: string; pass: string; url: string; ca: string },
  size: number,
): Promise<string> {
  const caBytes = bytes(values.ca);
  if (caBytes > CA_MAX_BYTES) throw new Error(`ca.pem is ${caBytes} bytes, over the ${CA_MAX_BYTES} an NVS string holds`);
  const csv = join(dir, NVS_CSV);
  chmodSync(dir, 0o700);
  writeFileSync(join(dir, CA_COPY), values.ca, { mode: 0o600 });
  writeFileSync(csv, netCsv(values, CA_COPY), { mode: 0o600 });
  rmSync(join(dir, NVS_BIN), { force: true }); // an image left by a call that failed
  try {
    const made = await generator.generate(dir, NVS_CSV, NVS_BIN, size);
    // The generator's output is not passed on: its errors can quote a row of the CSV.
    if (!made.ok) throw new Error(`the NVS partition generator failed${made.note ? `: ${made.note}` : ""}`);
  } finally {
    rmSync(csv, { force: true });
    rmSync(join(dir, CA_COPY), { force: true });
  }
  return join(dir, NVS_BIN);
}
