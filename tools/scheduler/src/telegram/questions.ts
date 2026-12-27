import type { PausedRecord } from "../state/paused.ts";
import { REQUEST_BUTTONS, requestMessageLines } from "../chain/question.ts";
import type { TelegramUpdate, Keyboard } from "./client.ts";
export interface PendingSelection {
  message_id?: number;
  list_message_id: number;
  text: string;
  at: string;
  update_id?: number;
}
export const NO_OPEN_QUESTION = "No open question";
export function questionMessage(
  issue: { number: number; title: string },
  r: PausedRecord,
  commentUrl: string,
) {
  const request = r.question.request;
  const labels = request ? REQUEST_BUTTONS[request.type as keyof typeof REQUEST_BUTTONS] : undefined;
  return {
    text: [
      `#${issue.number} ${issue.title}`,
      r.question.question,
      ...(request ? [requestMessageLines(r.question).join("\n")] : []),
      ...r.question.options.map((o, i) => `${i + 1}. ${o.label} — ${o.cost}`),
      `Recommendation: ${r.question.recommendation}`,
      commentUrl,
    ].join("\n\n"),
    reply_markup: {
      // Spec 099 AC-4: a request's buttons are fixed; the stage's own options stay in the text.
      inline_keyboard: labels
        ? labels.map((label, i) => [{ text: label, callback_data: `r:${r.nonce}:${i + 1}` }])
        : r.question.options.map((o, i) => {
            const callback_data = `q:${r.nonce}:${i + 1}`;
            if (Buffer.byteLength(callback_data) > 64) throw Error("callback data too long");
            return [{ text: `${i + 1}. ${o.label}`.slice(0, 64), callback_data }];
          }),
    },
  };
}
export const followUpMessage = questionMessage;
export const reminderText = (r: PausedRecord) =>
  `Still waiting on your answer: ${r.question.question}`;
export const chosenLine = (n: number, label: string) =>
  `Chosen: ${n}. ${label}`;
export const ackText = (stage: string, issue: number, pickedUpFrom?: Date) =>
  pickedUpFrom
    ? `Picked up your reply from ${pickedUpFrom.toISOString().slice(11, 16)}; resuming ${stage} on #${issue}.`
    : `Got it, resuming ${stage} on #${issue}.`;
export const ALERT_NO_REPLY = "Alerts take no reply. Open questions:";
export const alreadyAnswered = (where: string) =>
  `That question was already answered on ${where}.`;
export function doneLine(
  kind: "settled" | "settled_no_record" | "spec_pr" | "other" | "failed",
  detail = "",
) {
  return kind === "settled"
    ? `Settled: ${detail.split("\n")[0]}; recording it next`
    : kind === "settled_no_record"
      ? "Settled: continuing with your answer"
      : kind === "spec_pr"
        ? `Done: recorded in ${detail}`
        : kind === "failed"
          ? `The ${detail} run failed; the chain retries`
          : "Done: continuing with your answer";
}
const isPriv = (r: PausedRecord): boolean => r.lane === "private";
/** Spec 558 AC-12: how a record is listed and picked: a private one as `p<n> Private fix <advisory id>` with `pick:p<n>`. */
const listLabel = (r: PausedRecord): string => (isPriv(r) ? `p${r.issue} Private fix ${r.state.advisoryId ?? "(advisory)"}` : `#${r.issue} ${r.issue_title ?? r.question.question.split("\n")[0]}`);
const pickData = (r: PausedRecord): string => `pick:${isPriv(r) ? "p" : ""}${r.issue}`;
export function openQuestionsList(records: PausedRecord[]) {
  return {
    text: records.length
      ? records
          .map(listLabel)
          .join("\n")
      : NO_OPEN_QUESTION,
    reply_markup: {
      inline_keyboard: records.map((r) => [
        {
          text: (isPriv(r) ? listLabel(r) : `#${r.issue} ${r.issue_title ?? r.question.question}`).slice(
            0,
            64,
          ),
          callback_data: pickData(r),
        },
      ]),
    } satisfies Keyboard,
  };
}
type Match =
  | {
      kind: "answer" | "pick";
      record: PausedRecord;
      text: string;
      viaCallback?: { id: string; message_id: number; n: number };
    }
  | { kind: "list"; text: string }
  | { kind: "questions" | "none" | "ignore" | "alert-reply" };
export function matchUpdate(
  u: TelegramUpdate,
  records: PausedRecord[],
  pending: PendingSelection | null,
  alertIds: number[] = [],
): Match {
  if (u.edited_message) return { kind: "ignore" };
  const m = u.message;
  const cb = u.callback_query;
  const open = records.filter(
    (r) => r.phase === "paused" && r.telegram?.message_id,
  );
  if (m?.text === "/questions") return { kind: "questions" };
  // Spec 099 AC-7: a reply to a message the notifier sent is matched to no question.
  if (m?.reply_to_message && alertIds.includes(m.reply_to_message.message_id)) return { kind: "alert-reply" };
  if (cb?.data?.startsWith("q:")) {
    const [, nonce, option] = cb.data.split(":");
    const r = records.find((r) => r.nonce === nonce);
    const n = Number(option);
    const o = r?.question.options[n - 1];
    if (!r || !o) return { kind: "ignore" };
    return {
      kind: "answer",
      record: r,
      text: `${n}. ${o.label}`,
      viaCallback: { id: cb.id, message_id: cb.message?.message_id ?? 0, n },
    };
  }
  if (cb?.data?.startsWith("r:")) {
    const [, nonce, option] = cb.data.split(":");
    const r = records.find((r) => r.nonce === nonce);
    const label = r?.question.request ? REQUEST_BUTTONS[r.question.request.type as keyof typeof REQUEST_BUTTONS]?.[Number(option) - 1] : undefined;
    if (!r || !label) return { kind: "ignore" };
    return { kind: "answer", record: r, text: label, viaCallback: { id: cb.id, message_id: cb.message?.message_id ?? 0, n: Number(option) } };
  }
  if (pending) {
    // Spec 558 AC-12: a private record is picked by `pick:p<n>` or a reply naming `p<n>`, a public one by `pick:<n>` or `<n>` / `#<n>`; never across lanes.
    let picked = NaN, priv = false;
    if (cb?.data?.startsWith("pick:")) {
      const d = cb.data.slice(5);
      priv = d.startsWith("p");
      picked = Number(priv ? d.slice(1) : d);
    } else if (m?.reply_to_message?.message_id === pending.list_message_id) {
      const pm = m.text?.match(/\bp(\d+)\b/i);
      priv = !!pm;
      picked = Number(pm ? pm[1] : m.text?.match(/#?(\d+)/)?.[1]);
    }
    const r = open.find((r) => r.issue === picked && isPriv(r) === priv);
    if (r) return { kind: "pick", record: r, text: pending.text };
  }
  if (!m?.text) return { kind: "ignore" };
  const r = m.reply_to_message
    ? records.find((r) =>
        [
          r.telegram?.message_id,
          r.telegram?.reminder_message_id,
          ...(r.telegram?.thread_message_ids ?? []),
        ].includes(m.reply_to_message!.message_id),
      )
    : open.length === 1
      ? open[0]
      : undefined;
  if (r) {
    // Telegram dates have second resolution; a reply in the send's second is not stale.
    if (
      m.date <
      Math.floor(Date.parse(r.telegram?.sent_at ?? r.asked_at ?? "") / 1000)
    )
      return { kind: "ignore" };
    return { kind: "answer", record: r, text: m.text };
  }
  if (m.reply_to_message) return { kind: "ignore" };
  return open.length > 1 ? { kind: "list", text: m.text } : { kind: "none" };
}
