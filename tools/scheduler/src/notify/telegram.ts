import { readFile } from "node:fs/promises";
import type { TelegramChannel } from "../telegram/channel.ts";
import { TelegramApiError } from "../telegram/client.ts";
import { writeJsonAtomic } from "../credentials/check.ts";
import { identity, matches } from "./rate-limit.ts";
import { isSpaceFailure } from "../runner/host-space.ts";
import type { ClearSelector, Notification, Notifier, NotifyResult } from "./types.ts";

export const ALERT_IDS_KEPT = 200;
/** Spec 102 AC-2: the outbox holds at most this many notices. */
export const OUTBOX_KEPT = 100;
/** Spec 102 AC-1: the question path sends these itself; the notifier only logs them. */
export const QUESTION_GATES = ["question", "question-reminder"];

/** Spec 206 AC-1: the Bot API refuses a `sendMessage` text longer than this many UTF-16 code units. */
export const MESSAGE_MAX = 4096;
export const CUT_SUFFIX = "\n[cut to Telegram's limit; the full text is in the service log]";

/** Spec 206 AC-1: a message that fits is sent as it is; a longer one keeps its start and ends in `CUT_SUFFIX`. */
export function fitMessage(m: string): string {
  if (m.length <= MESSAGE_MAX) return m;
  let keep = MESSAGE_MAX - CUT_SUFFIX.length;
  const last = m.charCodeAt(keep - 1);
  if (last >= 0xd800 && last <= 0xdbff) keep--;
  return m.slice(0, keep) + CUT_SUFFIX;
}

/**
 * Spec 206 AC-2: a Bot API 400 whose description does not name the chat refuses this message, not the
 * channel: it fails again for this message while the next one may pass. Every other failure is an outage.
 */
export function isRefusal(e: unknown): boolean {
  return e instanceof TelegramApiError && e.bot_api && e.error_code === 400 && !e.description.toLowerCase().includes("chat");
}

type Sent = { id: number } | { refused: Error } | null;

export interface OutboxEntry {
  identity: string;
  issue: number;
  gate: string;
  label: string;
  text: string;
  queued_at: string;
  repeats: number;
  cleared_at?: string;
}

export async function readAlertIds(path: string): Promise<number[]> {
  try {
    const v = JSON.parse(await readFile(path, "utf8")) as unknown;
    return Array.isArray(v) ? v.filter((x): x is number => typeof x === "number") : [];
  } catch {
    return [];
  }
}

export async function readOutbox(path: string): Promise<OutboxEntry[]> {
  try {
    const v = JSON.parse(await readFile(path, "utf8")) as unknown;
    return Array.isArray(v) ? v.filter((x): x is OutboxEntry => !!x && typeof x === "object" && typeof (x as OutboxEntry).identity === "string" && typeof (x as OutboxEntry).text === "string") : [];
  } catch {
    return [];
  }
}

export function alertText(n: Notification): string {
  return `${n.gate}: ${n.label}${n.issue ? ` #${n.issue}` : ""}\n\n${n.text}`;
}

function queuedText(e: OutboxEntry): string {
  const line = `queued ${e.queued_at}${e.repeats > 1 ? `, repeated ${e.repeats} times` : ""}${e.cleared_at ? `, cleared ${e.cleared_at}` : ""}`;
  return `${e.gate}: ${e.label}${e.issue ? ` #${e.issue}` : ""}\n${line}\n\n${e.text}`;
}

/**
 * Spec 099 AC-6 as amended by spec 102: every notification but the question gates goes to the chat as one
 * informational message (no buttons, no mention); one the chat cannot take waits in the outbox and is sent,
 * oldest first, by `flush` once the channel is back. A clear never removes a queued notice, it stamps it.
 */
export function TelegramNotifier(inner: Notifier, deps: { telegram: () => TelegramChannel | null; alertsPath: string; outboxPath: string; now: () => Date; log: (rec: Record<string, unknown>) => void }): Notifier {
  let failing = false;
  const undelivered = new Set<string>();
  /** Spec 207 AC-1: entries sent or refused whose removal from the outbox file has not yet been written. */
  const handled = new Set<string>();
  let unwritten = false;
  const key = (e: OutboxEntry) => `${e.identity}\u0000${e.queued_at}`;
  /** Spec 207 AC-1, AC-2: the file's entries without the handled ones; records the file no longer holds are forgotten. */
  async function readView(): Promise<{ file: OutboxEntry[]; view: OutboxEntry[] }> {
    const file = await readOutbox(deps.outboxPath);
    if (handled.size > 0) {
      const held = new Set(file.map(key));
      for (const k of handled) if (!held.has(k)) handled.delete(k);
    }
    return { file, view: file.filter((e) => !handled.has(key(e))) };
  }
  /** Spec 207 AC-2: writes the view; a success forgets the handled records, a failure keeps them and throws. */
  async function writeView(view: OutboxEntry[]): Promise<void> {
    await writeJsonAtomic(deps.outboxPath, view);
    handled.clear();
    unwritten = false;
  }
  /** Spec 207 AC-1: a failed removal is logged once per episode, never thrown. */
  async function tryWriteView(view: OutboxEntry[], id: string): Promise<void> {
    try {
      await writeView(view);
    } catch (err) {
      if (!unwritten) deps.log({ kind: "telegram-outbox-unwritten", identity: id, error: (err as Error).message });
      unwritten = true;
    }
  }
  /** The inner line; its failure is written through `deps.log` (the service log never throws), not raised. */
  const line = async (n: Notification, channel: "telegram" | "log" | "queued"): Promise<void> => {
    try {
      await inner.notify(n, { channel });
    } catch {
      deps.log({ kind: "notify", at: deps.now().toISOString(), ...n, channel });
    }
  };
  let chain: Promise<unknown> = Promise.resolve();
  const locked = <T>(fn: () => Promise<T>): Promise<T> => {
    const r = chain.then(fn, fn);
    chain = r.catch(() => {});
    return r;
  };

  /** Sends `text` cut to the limit; a refusal (spec 206) leaves `failing` and the outage log alone. */
  async function sendText(channel: TelegramChannel, text: string): Promise<Sent> {
    try {
      const id = await channel.sendReply(fitMessage(text));
      failing = false;
      await writeJsonAtomic(deps.alertsPath, [...(await readAlertIds(deps.alertsPath)), id].slice(-ALERT_IDS_KEPT)).catch(() => {});
      return { id };
    } catch (e) {
      if (isRefusal(e)) return { refused: e as Error };
      if (!failing) deps.log({ kind: "telegram-send-failed", what: "alert", error: (e as Error).message });
      failing = true;
      return null;
    }
  }

  async function flushLocked(channel: TelegramChannel): Promise<number> {
    let sent = 0;
    for (;;) {
      const { file, view } = await readView();
      const e = view[0];
      if (!e) {
        if (file.length > 0) await tryWriteView([], file[0]!.identity);
        return sent;
      }
      const r = await sendText(channel, queuedText(e));
      if (r === null) return sent;
      handled.add(key(e));
      await tryWriteView(view.slice(1), e.identity);
      if ("refused" in r) {
        deps.log({ kind: "telegram-outbox-refused", identity: e.identity, queued_at: e.queued_at, repeats: e.repeats, error: r.refused.message, text: e.text });
        continue;
      }
      sent++;
      deps.log({ kind: "telegram-outbox-sent", identity: e.identity, queued_at: e.queued_at, message_id: r.id });
    }
  }

  async function queue(n: Notification): Promise<void> {
    const box = (await readView()).view;
    const id = identity(n);
    const at = box.findIndex((e) => e.identity === id);
    if (at >= 0) {
      const { cleared_at: _c, ...rest } = box[at]!;
      box[at] = { ...rest, text: n.text, repeats: box[at]!.repeats + 1 };
    } else {
      box.push({ identity: id, issue: n.issue, gate: n.gate, label: n.label, text: n.text, queued_at: deps.now().toISOString(), repeats: 1 });
      while (box.length > OUTBOX_KEPT) {
        const dropped = box.shift()!;
        deps.log({ kind: "telegram-outbox-dropped", identity: dropped.identity, queued_at: dropped.queued_at });
      }
    }
    await writeView(box);
  }

  return {
    notify: (n: Notification): Promise<NotifyResult> =>
      locked(async () => {
        if (QUESTION_GATES.includes(n.gate)) {
          await line(n, "log");
          return { channel: "log" };
        }
        const channel = deps.telegram();
        if (channel) {
          if ((await readView()).view.length > 0) await flushLocked(channel).catch((e) => deps.log({ kind: "error", error: `notify flush: ${(e as Error).message}` }));
          if ((await readView()).view.length === 0) {
            const r = await sendText(channel, alertText(n));
            if (r !== null) {
              undelivered.delete(identity(n));
              if ("refused" in r) {
                // Spec 206 AC-3: the message itself is refused; queuing it would hold back every later notice.
                deps.log({ kind: "telegram-send-refused", identity: identity(n), error: r.refused.message });
                await line(n, "log");
                return { channel: "log" };
              }
              await line(n, "telegram");
              return { channel: "telegram" };
            }
          }
        }
        try {
          await queue(n);
        } catch (e) {
          if (isSpaceFailure(e)) {
            // Spec 114 AC-5: neither sent nor queued, so nothing holds the notice: the caller must try again.
            const id = identity(n);
            if (!undelivered.has(id)) {
              undelivered.add(id);
              deps.log({ kind: "error", error: `notify undelivered: ${id}: ${(e as Error).message}` });
            }
            throw e;
          }
          deps.log({ kind: "error", error: `notify outbox: ${(e as Error).message}` });
          await line(n, "log");
          return { channel: "log" };
        }
        undelivered.delete(identity(n));
        await line(n, "queued");
        return { channel: "queued" };
      }),
    flush: () =>
      locked(async () => {
        const channel = deps.telegram();
        if (!channel) return 0;
        return flushLocked(channel);
      }),
    clear: (sel: ClearSelector) =>
      locked(async () => {
        const { view: box } = await readView();
        let changed = false;
        for (const e of box) if (!e.cleared_at && matches(e.identity, sel)) { e.cleared_at = deps.now().toISOString(); changed = true; }
        if (changed) await writeView(box);
      }),
  };
}
