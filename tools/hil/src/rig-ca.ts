// The rig's CA (spec 309 AC-2): a key kept on the runner's host, its public certificate committed as tools/hil/rig-ca.pem,
// and the backend's server certificate each run issues from it. The key is never printed or copied.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { realRun, type Run } from "./portal.ts";

export const RIG_CA_COMMAND = "pnpm -F @panelator/hil run rig-ca";
export const COMMITTED_CA = new URL("../rig-ca.pem", import.meta.url).pathname;

export const rigCaDir = (env: Record<string, string | undefined>): string => join(env.HOME || homedir(), ".config", "panelator-hil", "rig-ca");

const ok = async (run: Run, args: string[], what: string): Promise<string> => {
  const r = await run("openssl", args);
  if (r.code !== 0) throw new Error(`openssl failed to ${what}`);
  return r.stdout;
};

const P256 = ["genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"];

/** Creates the CA key and certificate when absent; returns the certificate (public). */
export async function ensureRigCa(run: Run, dir: string): Promise<string> {
  const key = join(dir, "ca.key");
  const pem = join(dir, "ca.pem");
  if (existsSync(key) && existsSync(pem)) return readFileSync(pem, "utf8");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  // A key that exists is never made again: the committed certificate is its certificate.
  if (!existsSync(key)) await ok(run, [...P256, "-out", key], "create the rig CA's key");
  chmodSync(key, 0o600);
  await ok(
    run,
    ["req", "-x509", "-new", "-key", key, "-sha256", "-days", "3650", "-subj", "/CN=panelator-hil-rig-ca", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign", "-out", pem],
    "create the rig CA's certificate",
  );
  return readFileSync(pem, "utf8");
}

const publicKeyOfCert = async (run: Run, file: string): Promise<string> => (await ok(run, ["x509", "-in", file, "-noout", "-pubkey"], "read the certificate's public key")).trim();

/** The key's public point must be the committed certificate's; else the error names the command. */
export async function checkRigCa(run: Run, dir: string, committed = COMMITTED_CA): Promise<void> {
  const key = join(dir, "ca.key");
  const fail = (why: string): Error => new Error(`the rig CA ${why}: run \`${RIG_CA_COMMAND}\` and commit tools/hil/rig-ca.pem`);
  if (!existsSync(key)) throw fail("key is missing");
  let mine: string;
  let theirs: string;
  try {
    mine = (await ok(run, ["pkey", "-in", key, "-pubout"], "read the CA key")).trim();
    theirs = await publicKeyOfCert(run, committed);
  } catch {
    throw fail("could not be read");
  }
  if (mine !== theirs) throw fail("key is not the committed certificate's");
}

/** Issues the backend's server certificate for the IP address `host`, valid for one day, into `outDir`: server.pem and server.key, mode 0600. */
export async function issueServerCert(run: Run, caDir: string, outDir: string, host: string): Promise<{ cert: string; key: string }> {
  mkdirSync(outDir, { recursive: true, mode: 0o700 });
  const key = join(outDir, "server.key");
  const csr = join(outDir, "server.csr");
  const ext = join(outDir, "server.ext");
  const cert = join(outDir, "server.pem");
  // Each file openssl writes is made first, empty and 0600, whatever the caller's umask: openssl keeps an existing file's mode.
  for (const file of [key, csr, cert]) writeFileSync(file, "", { mode: 0o600 });
  await ok(run, [...P256, "-out", key], "create the server key");
  writeFileSync(ext, `subjectAltName=IP:${host}\nbasicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\n`, { mode: 0o600 });
  await ok(run, ["req", "-new", "-key", key, "-subj", `/CN=${host}`, "-out", csr], "create the server certificate request");
  await ok(
    run,
    ["x509", "-req", "-in", csr, "-CA", join(caDir, "ca.pem"), "-CAkey", join(caDir, "ca.key"), "-set_serial", `0x${randomBytes(16).toString("hex")}`, "-days", "1", "-sha256", "-extfile", ext, "-out", cert],
    "issue the server certificate",
  );
  return { cert, key };
}

// `pnpm -F @panelator/hil run rig-ca`: the certificate is printed, the key never.
if (import.meta.main) {
  ensureRigCa(realRun, rigCaDir(process.env)).then(
    (pem) => process.stdout.write(pem),
    (e) => {
      console.error(e instanceof Error ? e.message : String(e));
      process.exit(1);
    },
  );
}
