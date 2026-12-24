// The restore drill of spec 427 AC-16: compares a private register directory
// with a restored copy and says, in fixed words and counts, whether they
// match. It writes nothing to either tree, follows no link, and names no path,
// file name or digest. It verifies no off-host copy and says so.
//
//   node tools/hardware-check/src/register-drill.ts --register <dir> --restored <dir>
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { resolve } from "node:path";
import { loadRegister, projectRegister } from "./order-register.ts";
import { isInside } from "./register-summary.ts";
import type { CommandIo } from "./register-summary.ts";

export const DRILL_MAX_FILES = 10000;

const USAGE_MESSAGE = "usage: register-drill --register <dir> --restored <dir>";
const NESTED_MESSAGE = "the register and the restored copy must be two separate directories";
const OFF_HOST_LINE = "off-host protection: not verified by this drill; a copy on the same host is not a backup";

interface Tree {
  files: Map<string, number>; // relative path -> size
  unsupported: number;
  limit: boolean;
}

function walk(root: string): Tree {
  const tree: Tree = { files: new Map(), unsupported: 0, limit: false };
  let seen = 0;
  const stack: string[] = [""];
  try {
    while (stack.length > 0) {
      const rel = stack.pop()!;
      let names: string[];
      try {
        names = readdirSync(rel === "" ? root : `${root}/${rel}`);
      } catch {
        continue;
      }
      for (const name of names) {
        if (seen >= DRILL_MAX_FILES) {
          tree.limit = true;
          return tree;
        }
        seen++;
        const r = rel === "" ? name : `${rel}/${name}`;
        let st;
        try {
          st = lstatSync(`${root}/${r}`);
        } catch {
          tree.unsupported++;
          continue;
        }
        if (st.isDirectory()) stack.push(r);
        else if (st.isFile()) tree.files.set(r, st.size);
        else tree.unsupported++;
      }
    }
  } catch {
    // a tree that cannot be walked counts as far as it was walked
  }
  return tree;
}

function digest(file: string): string | null {
  let fd: number | null = null;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    if (!fstatSync(fd).isFile()) return null;
    const h = createHash("sha256");
    const buf = Buffer.alloc(65536);
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      h.update(buf.subarray(0, n));
    }
    return h.digest("hex");
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        // nothing to report
      }
    }
  }
}

function parse(argv: string[]): { register: string; restored: string } | null {
  let register: string | null = null;
  let restored: string | null = null;
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const v = argv[i + 1];
    if (typeof v !== "string" || v === "" || v.startsWith("--")) return null;
    if (flag === "--register" && register === null) register = v;
    else if (flag === "--restored" && restored === null) restored = v;
    else return null;
  }
  return register === null || restored === null ? null : { register, restored };
}

export function runRegisterDrill(argv: string[], io: CommandIo): number {
  let args;
  try {
    args = parse(argv);
    if (args === null) {
      io.err(`${USAGE_MESSAGE}\n`);
      return 2;
    }
    if (isInside(args.register, resolve(args.restored)) || isInside(args.restored, resolve(args.register))) {
      io.err(`${NESTED_MESSAGE}\n`);
      return 2;
    }
  } catch {
    io.err(`${USAGE_MESSAGE}\n`);
    return 2;
  }

  let compared = 0;
  let matching = 0;
  let differing = 0;
  let missing = 0;
  let extra = 0;
  let unsupported = 0;
  let limit = false;
  let projection: "same" | "different" | "unreadable" = "unreadable";
  let original = false;
  try {
    const a = walk(args.register);
    const b = walk(args.restored);
    limit = a.limit || b.limit;
    unsupported = a.unsupported + b.unsupported;
    for (const [rel, size] of a.files) {
      const other = b.files.get(rel);
      if (other === undefined) {
        missing++;
        continue;
      }
      compared++;
      if (other === size) {
        const x = digest(`${args.register}/${rel}`);
        const y = digest(`${args.restored}/${rel}`);
        if (x !== null && x === y) matching++;
        else differing++;
      } else differing++;
    }
    for (const rel of b.files.keys()) if (!a.files.has(rel)) extra++;

    const now = io.now();
    const pa = projectRegister(loadRegister(args.register), undefined, now);
    const pb = projectRegister(loadRegister(args.restored), undefined, now);
    original = pa.ok;
    if (pa.ok && pb.ok) projection = JSON.stringify(pa) === JSON.stringify(pb) ? "same" : "different";
  } catch {
    original = false;
    projection = "unreadable";
    limit = true; // an unexpected error never counts as a match
  }
  const cap = (n: number) => Math.min(n, DRILL_MAX_FILES);
  const matches = compared >= 1 && matching === compared && missing === 0 && extra === 0 && unsupported === 0 && !limit && original && projection === "same";
  const lines = [
    "Register restore drill: local copy only",
    `files: ${cap(compared)} compared, ${cap(matching)} matching, ${cap(differing)} differing, ${cap(missing)} missing from the restore, ${cap(extra)} extra in the restore, ${cap(unsupported)} unsupported`,
    `register: ${projection === "same" ? "same projection" : projection === "different" ? "different projection" : "not readable"}`,
    matches ? "result: restore matches" : "result: restore does not match",
    OFF_HOST_LINE,
  ];
  io.out(`${lines.join("\n")}\n`);
  return matches ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = runRegisterDrill(process.argv.slice(2), {
    out: (t) => void process.stdout.write(t),
    err: (t) => void process.stderr.write(t),
    now: () => new Date(),
  });
}
