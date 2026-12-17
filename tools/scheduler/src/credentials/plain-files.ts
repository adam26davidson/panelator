import { readFile, rm, stat, writeFile } from "node:fs/promises";
import type { Notifier } from "../notify/types.ts";
import type { CredentialStore } from "./store.ts";

export type PlainFileName = "github-app-key" | "telegram-bot";

export interface PlainFilesDeps {
  store: CredentialStore;
  paths: Partial<Record<PlainFileName, string>>;
  fromStore: ReadonlySet<string>;
  statePath: string;
  notifier: Notifier;
  now: () => Date;
  log: (rec: Record<string, unknown>) => void;
  /** Spec 282 AC-5: true on the process's first check; a file that remains with no notice due is then logged once. */
  first?: boolean;
}

/** Spec 072 AC-3 to AC-5: tell the maintainer once (spec 282 AC-5) of plain credential files the service no longer reads. Throws when the files cannot be checked. */
export async function checkPlainFiles(d: PlainFilesDeps): Promise<void> {
  const index = await d.store.readIndex();
  const named: { name: PlainFileName; path: string }[] = [];
  for (const name of ["github-app-key", "telegram-bot"] as const) {
    const path = d.paths[name];
    if (!path || !d.fromStore.has(name) || !index[name]) continue;
    try {
      if (!(await stat(path)).isDirectory()) named.push({ name, path });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    }
  }
  if (!named.length) {
    await rm(d.statePath, { force: true });
    return;
  }
  const files = named.map((n) => n.path);
  const now = d.now();
  let state: { sent_at?: string; files?: string[] } | null = null;
  try {
    state = JSON.parse(await readFile(d.statePath, "utf8"));
  } catch {
    state = null;
  }
  const due = !Array.isArray(state?.files) || files.some((f) => !state!.files!.includes(f));
  if (!due) {
    if (d.first) d.log({ kind: "plain-files-remain", files });
    return;
  }
  const text = [
    "panelator: these plaintext credential files are no longer read (the service reads them from the encrypted store) and can be deleted:",
    ...named.map((n) => `- ${n.path} (${n.name})`),
    "Delete them by hand; this notice is not repeated.",
  ].join("\n");
  let result: Awaited<ReturnType<Notifier["notify"]>>;
  try {
    result = await d.notifier.notify({ issue: 0, gate: "credential", label: "plain-files", text });
  } catch (e) {
    d.log({ kind: "plain-files-reminder-failed", error: (e as Error).message });
    return;
  }
  // Spec 150 AC-3: only a notice the chat took or will take counts as sent.
  if (result && (result.channel === "log" || result.channel === "suppressed")) {
    d.log({ kind: "plain-files-reminder-unsent", channel: result.channel });
    return;
  }
  await writeFile(d.statePath, JSON.stringify({ sent_at: now.toISOString(), files }) + "\n");
}
