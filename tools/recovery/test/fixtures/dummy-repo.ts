// A stand-in for a repository tool, used only by the package's tests (spec 447 AC-7). It seals a directory into a
// repository directory and opens it again with AES-256-GCM. A repository has key slots: each slot wraps a random master
// key under a key derived from a user key, so a key can be added beside another and removed. The tool takes its key only
// from the environment variable DUMMY_REPO_KEY and a key to add only from a file named by an argument. It holds no
// real secret and nothing else uses it.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const ENV = "DUMMY_REPO_KEY";
interface Box { iv: string; tag: string; ct: string }
interface Slot { salt: string; box: Box }

const kek = (key: string, salt: string): Buffer => createHash("sha256").update("slot\0").update(salt).update("\0").update(key).digest();
function seal(k: Buffer, data: Buffer): Box {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", k, iv);
  const ct = Buffer.concat([c.update(data), c.final()]);
  return { iv: iv.toString("hex"), tag: c.getAuthTag().toString("hex"), ct: ct.toString("hex") };
}
function unseal(k: Buffer, b: Box): Buffer | null {
  try {
    const d = createDecipheriv("aes-256-gcm", k, Buffer.from(b.iv, "hex"));
    d.setAuthTag(Buffer.from(b.tag, "hex"));
    return Buffer.concat([d.update(Buffer.from(b.ct, "hex")), d.final()]);
  } catch { return null; }
}
const newSlot = (key: string, master: Buffer): Slot => { const salt = randomBytes(16).toString("hex"); return { salt, box: seal(kek(key, salt), master) }; };
function openMaster(slots: Slot[], key: string): Buffer | null {
  for (const s of slots) { const m = unseal(kek(key, s.salt), s.box); if (m) return m; }
  return null;
}
function files(root: string, rel = ""): string[] {
  const out: string[] = [];
  for (const n of readdirSync(join(root, rel)).sort()) {
    const r = rel ? `${rel}/${n}` : n;
    if (statSync(join(root, r)).isDirectory()) out.push(...files(root, r)); else out.push(r);
  }
  return out;
}
const readSlots = (repo: string): Slot[] => JSON.parse(readFileSync(join(repo, "slots.json"), "utf8"));
const writeSlots = (repo: string, s: Slot[]): void => writeFileSync(join(repo, "slots.json"), JSON.stringify(s));

const argv = process.argv.slice(2);
const at = argv.indexOf("--record");
if (at >= 0) {
  const file = argv[at + 1]!;
  argv.splice(at, 2);
  writeFileSync(file, JSON.stringify(argv));
}
const [cmd, a, b] = argv;
const key = process.env[ENV];
const NO_SLOT = 12;
const fail = (code: number, msg: string): never => { process.stderr.write(`dummy-repo: ${msg}\n`); process.exit(code); };

if (cmd === "env") {
  process.stdout.write(JSON.stringify({ env: Object.keys(process.env).sort(), args: argv }) + "\n");
} else if (cmd === "leak") {
  process.stdout.write(`${key}\n`);
  process.stderr.write(`${key}\n`);
} else if (key === undefined) {
  fail(2, "no key");
} else if (cmd === "seal" && a && b) {
  const tree: Record<string, string> = {};
  for (const f of files(a)) tree[f] = readFileSync(join(a, f)).toString("base64");
  const master = randomBytes(32);
  mkdirSync(b, { recursive: true });
  writeFileSync(join(b, "data.enc"), JSON.stringify(seal(master, Buffer.from(JSON.stringify(tree)))));
  writeSlots(b, [newSlot(key, master)]);
  process.stdout.write("sealed\n");
} else if (cmd === "open" && a && b) {
  const master = openMaster(readSlots(a), key);
  if (!master) fail(NO_SLOT, "no key slot opens");
  const plain = unseal(master!, JSON.parse(readFileSync(join(a, "data.enc"), "utf8")));
  if (!plain) fail(3, "damaged");
  const tree = JSON.parse(plain!.toString()) as Record<string, string>;
  for (const [f, v] of Object.entries(tree)) {
    const p = join(b, f);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, Buffer.from(v, "base64"));
  }
  process.stdout.write("opened\n");
} else if (cmd === "add" && a && b) {
  const slots = readSlots(a);
  const master = openMaster(slots, key);
  if (!master) fail(NO_SLOT, "no key slot opens");
  if (!existsSync(b)) fail(2, "no key file");
  writeSlots(a, [...slots, newSlot(readFileSync(b, "utf8").trim(), master!)]);
  process.stdout.write("added\n");
} else if (cmd === "prune" && a) {
  const slots = readSlots(a);
  if (!openMaster(slots, key)) fail(NO_SLOT, "no key slot opens");
  writeSlots(a, slots.filter((s) => unseal(kek(key, s.salt), s.box) !== null));
  process.stdout.write("pruned\n");
} else {
  fail(2, "usage");
}
