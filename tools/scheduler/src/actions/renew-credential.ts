import { exact, type ActionKind } from "./index.ts";
import { runCheck } from "../credentials/check.ts";
import { runThroughShim } from "../credentials/shims.ts";

/** Spec 099 AC-13: `renew_credential { name }`; the command runs through the entry's shim, then spec 069's `runCheck`. */
export const renewCredentialKind: ActionKind = {
  changesMode: false,
  async check(a, c) {
    exact(a, ["name"]);
    return c.credentials?.catalogue[String(a.name)] ? null : `unknown credential ${a.name}`;
  },
  async apply(a, c) {
    const cr = c.credentials!;
    const entry = cr.catalogue[String(a.name)]!;
    const fail = (reason: string): never => { cr.onRenewFailure?.(entry.name, reason); throw new Error(reason); };
    if (entry.renew === "none" || entry.renew === "manual") return fail(`${entry.name} is renewed by hand (renew: ${entry.renew})`);
    if (!cr.shim) return fail("no shim directory for this run");
    let secret: string;
    try { secret = (await cr.store.readSecret(entry.name)).trim(); } catch (e) { return fail(e instanceof Error ? e.message : String(e)); }
    const redact = (text: string) => (secret ? text.split(secret).join("<secret>") : text);
    const renewMs = cr.timeoutsMs?.renew ?? 600_000;
    const run = await runThroughShim(entry, entry.renew.command.split(/\s+/), { ...cr.shim, timeoutMs: renewMs, redact });
    if (run.code !== 0) {
      const line = (run.output.split("\n").map((l) => l.trim()).filter(Boolean).pop() ?? "").slice(0, 200);
      const head = run.timedOut ? `renew command timed out after ${renewMs / 1000} s` : `renew command failed${run.code === null ? "" : ` (exit ${run.code})`}`;
      return fail(line ? `${head}: ${line}` : head);
    }
    const result = await runCheck(entry, cr.probe);
    cr.onResult?.(entry.name, result);
    if (result.status === "failed") return fail(`check failed after renewal: ${result.reason}`);
    if (result.status === "skipped") return fail(`check skipped after renewal: ${result.reason}`);
    if (typeof entry.expiry === "object") {
      const probe = await runThroughShim(entry, entry.expiry.probe.split(/\s+/), { ...cr.shim, timeoutMs: cr.timeoutsMs?.probe ?? 60_000, redact });
      const at = probe.output.split("\n").pop()?.trim() ?? "";
      if (probe.code === 0 && !Number.isNaN(Date.parse(at))) await cr.store.writeExpiry(entry.name, new Date(at).toISOString());
    }
    return { undo: null, reason: "a rotated secret cannot be un-rotated" };
  },
};
