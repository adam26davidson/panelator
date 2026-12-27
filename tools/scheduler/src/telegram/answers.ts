import { readFile } from "node:fs/promises";
import type { DriverDeps } from "../chain/driver.ts";
import { listPaused, writePaused, type PausedRecord } from "../state/paused.ts";
import { answeredEntry, appendQuestionLog } from "../state/questions.ts";
import { TelegramApiError, type TelegramUpdate } from "./client.ts";
import {
  ackText,
  alreadyAnswered,
  chosenLine,
  matchUpdate,
  openQuestionsList,
  NO_OPEN_QUESTION,
  ALERT_NO_REPLY,
  type PendingSelection,
} from "./questions.ts";
import { saveJson } from "./poller.ts";
import { REQUEST_BUTTONS } from "../chain/question.ts";
import { fitMessage, readAlertIds } from "../notify/telegram.ts";
import { neutraliseMarkers } from "../github/markers.ts";
import { expectedRepos, type ScopeResult } from "../contacts/scope.ts";
import {
  BUTTON_KEEP30,
  BUTTON_NARROWED,
  USAGE_FORMS,
  judgeScope,
  keepDecision,
  parseAnswer,
  plusDays,
  readScopeRecord,
  sameScope,
  scopeKey,
  termText,
  withScopeRecord,
  writeScopeRecord,
  type ParsedAnswer,
} from "../contacts/scope-decision.ts";
interface Journal {
  ignored_issue_comments?: number[];
  selection: PendingSelection | null;
  handled: number[];
  answered: PausedRecord[];
}
export class UpdateDeferred extends Error {
  constructor() {
    super("question send still completing");
    this.name = "UpdateDeferred";
  }
}
export class TelegramAnswers {
  private d: DriverDeps;
  private wake: () => void;
  constructor(d: DriverDeps, wake: () => void) {
    this.d = d;
    this.wake = wake;
  }
  private async journal(): Promise<Journal> {
    return JSON.parse(
      await readFile(this.d.paths.telegramPending, "utf8").catch(
        () => '{"selection":null,"handled":[],"answered":[]}',
      ),
    );
  }
  async acknowledge(r: PausedRecord, u?: TelegramUpdate) {
    const tg = r.telegram;
    const channel = this.d.telegram;
    if (!tg || !channel || tg.channel !== "telegram" || tg.ack_sent) return;
    // Mark before send: delivery is at-most-once across an ambiguous network failure.
    tg.ack_sent = true;
    await writePaused(this.d.paths, r);
    const m = u?.message;
    const date = m ? new Date(m.date * 1000) : undefined;
    const id = await channel.sendReply(
      ackText(
        r.asking_stage,
        r.issue,
        date && this.d.now().getTime() - date.getTime() > 120000
          ? date
          : undefined,
      ),
      tg.thread_last_message_id ?? tg.message_id ?? undefined,
    );
    tg.thread_message_ids.push(id);
    await writePaused(this.d.paths, r);
  }
  async archive(r: PausedRecord) {
    const j = await this.journal();
    j.answered = j.answered.filter((a) => a.nonce !== r.nonce);
    j.answered.push({ ...r, phase: "resuming" });
    j.answered = j.answered.slice(-1000);
    await saveJson(this.d.paths.telegramPending, j);
  }
  /** Audit late issue answers while their resumed chain is active; never forward their text. */
  async auditLateIssueReplies(issues: number[]) {
    if (!this.d.telegram) return;
    const journal = await this.journal();
    const paused = await listPaused(this.d.paths);
    let changed = false;
    for (const issue of new Set(issues)) {
      if (paused.some((r) => r.issue === issue && r.phase !== "resuming"))
        continue;
      const latest = journal.answered
        .filter((r) => r.issue === issue)
        .sort(
          (a, b) => (b.question_comment_id ?? 0) - (a.question_comment_id ?? 0),
        )[0];
      if (latest?.telegram?.channel !== "telegram") continue;
      const comments = await this.d.gh.listComments(issue);
      for (const c of comments) {
        if (
          c.author !== this.d.cfg.maintainer ||
          c.id <= (latest.question_comment_id ?? 0) ||
          journal.ignored_issue_comments?.includes(c.id)
        )
          continue;
        this.d.log({
          kind: "issue-answer-ignored",
          issue,
          comment_id: c.id,
          answered_on: "telegram",
        });
        journal.ignored_issue_comments = [
          ...(journal.ignored_issue_comments ?? []),
          c.id,
        ].slice(-1000);
        changed = true;
      }
    }
    if (changed) await saveJson(this.d.paths.telegramPending, journal);
  }
  async handle(u: TelegramUpdate) {
    const d = this.d;
    const channel = d.telegram;
    if (!channel) return;
    const journal = await this.journal();
    if (journal.handled.includes(u.update_id)) return;
    // Spec 281 AC-5: a scope answer is handled before any paused record is read or matched.
    const scopeRec = await readScopeRecord(d.paths, d.log);
    const data = u.callback_query?.data;
    const replyTo = u.message?.reply_to_message?.message_id;
    if (data?.startsWith("scope:") || (replyTo !== undefined && scopeRec.asked?.message_id === replyTo)) {
      await this.scopeAnswer(u, scopeRec.asked);
      journal.handled.push(u.update_id);
      journal.handled = journal.handled.slice(-1000);
      journal.answered = journal.answered.slice(-1000);
      await saveJson(d.paths.telegramPending, journal);
      return;
    }
    const records = await listPaused(d.paths);
    // Delivery can be clicked before completePause finishes its GitHub bookkeeping.
    // Leave the update unconfirmed until that record is committed, rather than
    // letting the completing pause overwrite an answer or replying 'No open question'.
    if (records.some((r) => r.phase === "pausing"))
      throw new UpdateDeferred();
    const match = matchUpdate(
      u,
      [
        ...records,
        ...journal.answered.filter(
          (a) => !records.some((r) => r.nonce === a.nonce),
        ),
      ],
      journal.selection,
      await readAlertIds(d.paths.telegramAlerts),
    );
    if (match.kind === "answer" || match.kind === "pick") {
      let r = records.find((r) => r.nonce === match.record.nonce);
      if (
        !r ||
        (r.phase === "resuming" && r.telegram?.answer_update_id !== u.update_id)
      ) {
        d.log({
          kind: "telegram-answer-ignored",
          issue: match.record.issue,
          channel: match.record.telegram?.channel ?? "issue",
          update_id: u.update_id,
        });
        if (u.callback_query) await channel.answerCallback(u.callback_query.id);
        await channel.sendReply(
          alreadyAnswered(match.record.telegram?.channel ?? "the issue"),
          u.message?.message_id,
        );
      } else if (r.telegram) {
        if (r.phase !== "resuming") {
          // The nonce permits adoption after a crash between GitHub delivery and local persistence.
          const marker = `<!-- panelator-telegram-answer:${u.update_id} -->`;
          const comments = await d.gh.listComments(r.issue);
          const existing = comments.find(
            (c) => c.author === d.cfg.app.bot_login && c.body.includes(marker),
          );
          const posted =
            existing ??
            (await d.gh.comment(
              r.issue,
              `${neutraliseMarkers(`Answer from the maintainer (Telegram)\n\n${match.text
                .split("\n")
                .map((l) => "> " + l)
                .join("\n")}`)}\n\n${marker}`,
            ));
          r = {
            ...r,
            phase: "resuming",
            answer: match.text,
            reply_comment_id: posted.id,
            telegram: {
              ...r.telegram,
              answer_update_id: u.update_id,
              channel: "telegram",
              thread_last_message_id:
                u.message?.message_id ??
                (match.kind === "pick"
                  ? journal.selection?.message_id
                  : undefined) ??
                u.callback_query?.message?.message_id ??
                r.telegram.message_id,
            },
          };
          await writePaused(d.paths, r);
        }
        // Spec 099 AC-5: a request's answer is logged by the resume, after the scheduler has acted on it.
        if (!r.question.request && !(await answeredEntry(d.paths, r.question_comment_id!)))
          await appendQuestionLog(d.paths, {
            issue: r.issue,
            at: d.now().toISOString(),
            event: "answered",
            asking_stage: r.asking_stage,
            question_comment_id: r.question_comment_id!,
            reply_comment_id: r.reply_comment_id!,
            answer: r.answer!,
            question: r.question,
            channel: "telegram",
            telegram_message_id:
              u.message?.message_id ?? u.callback_query?.message?.message_id,
          });
        if (!journal.answered.some((a) => a.nonce === r!.nonce))
          journal.answered.push(r);
        if (match.kind === "pick") journal.selection = null;
      }
    } else if (match.kind === "list" || match.kind === "questions") {
      const open = records.filter(
        (r) => r.phase === "paused" && r.telegram?.message_id,
      );
      const list = openQuestionsList(open);
      const id = await channel.sendReply(
        list.text,
        u.message?.message_id,
        list.reply_markup,
      );
      if (match.kind === "list")
        journal.selection = {
          list_message_id: id,
          message_id: u.message?.message_id,
          text: match.text,
          at: d.now().toISOString(),
          update_id: u.update_id,
        };
    } else if (match.kind === "alert-reply") {
      const open = records.filter((r) => r.phase === "paused" && r.telegram?.message_id);
      await channel.sendReply(`${ALERT_NO_REPLY}\n${openQuestionsList(open).text}`, u.message?.message_id);
    } else if (match.kind === "none")
      await channel.sendReply(NO_OPEN_QUESTION, u.message?.message_id);
    if (match.kind === "ignore" && u.callback_query)
      await channel.answerCallback(u.callback_query.id);
    journal.handled.push(u.update_id);
    journal.handled = journal.handled.slice(-1000);
    journal.answered = journal.answered.slice(-1000);
    await saveJson(d.paths.telegramPending, journal);
  }
  /** Spec 281 AC-5: the maintainer's answer to the wider-scope question, by button or by reply. */
  private async scopeAnswer(u: TelegramUpdate, asked: { found: import("../contacts/scope.ts").ScopeFound; message_id: number | null } | null) {
    const d = this.d;
    const channel = d.telegram!;
    const cb = u.callback_query;
    const replyTo = u.message?.message_id;
    const reply = (text: string) => channel.sendReply(fitMessage(text), replyTo);
    if (cb) {
      try {
        await channel.answerCallback(cb.id);
      } catch (e) {
        // Queued buttons can outlive Telegram's acknowledgement window. The
        // answer is still valid input; only this permanent expiry is harmless.
        if (!(e instanceof TelegramApiError && e.bot_api && e.error_code === 400 &&
          /query is too old|query id is invalid/i.test(e.description))) throw e;
      }
    }
    const latest = await readScopeRecord(d.paths, d.log);
    if (!asked || !latest.asked || !sameScope(asked.found, latest.asked.found)) {
      await reply("That question is about an earlier scope; nothing was recorded.");
      return;
    }
    const data = cb?.data ?? "";
    let parsed: ParsedAnswer;
    let label: string = BUTTON_NARROWED;
    if (cb) {
      const [, action, key] = data.split(":");
      if (!asked || key !== scopeKey(asked.found)) {
        await reply("That question is about an earlier scope; nothing was recorded.");
        return;
      }
      parsed = action === "narrowed" ? { kind: "narrowed" } : action === "keep30" ? { kind: "keep", until: plusDays(d.now(), 30), until_issue: null } : { kind: "invalid" };
      label = action === "keep30" ? BUTTON_KEEP30 : BUTTON_NARROWED;
    } else {
      if (!asked) {
        await reply("That question is about an earlier scope; nothing was recorded.");
        return;
      }
      parsed = parseAnswer(u.message?.text ?? "", d.now());
    }
    const messageId = cb?.message?.message_id ?? asked.message_id ?? undefined;
    const chosen = async (text: string) => {
      if (messageId === undefined) return;
      try {
        await channel.replaceKeyboard(messageId, { inline_keyboard: [[{ text: `Chosen: ${text}`.slice(0, 64), callback_data: "answered" }]] });
      } catch (e) {
        // Repeating a valid answer may select the keyboard already on display.
        if (!(e instanceof TelegramApiError && e.bot_api && e.error_code === 400 &&
          /message is not modified/i.test(e.description))) throw e;
      }
    };
    const judgeDeps = { paths: d.paths, repo: d.cfg.repo, expected: expectedRepos(d.cfg), telegram: channel, telegramConfigured: true, notifier: d.notifier, gh: d.gh, now: () => d.now(), log: d.log };
    if (parsed.kind === "narrowed") {
      const result: ScopeResult = d.scope
        ? await d.scope().catch((e): ScopeResult => ({ status: "failed", reason: `scope check failed: ${(e as Error).message}` }))
        : { status: "failed", reason: "scope check failed: no scope check wired" };
      if (result.status === "failed" && result.found && sameScope(result.found, asked.found)) {
        await reply(`Not narrowed yet: ${result.reason}`);
        return;
      }
      await judgeScope(result, judgeDeps);
      if (result.status === "ok") {
        await reply(d.cfg.private_lane ? `The installation reaches no repository but ${d.cfg.repo} and ${d.cfg.private_lane.repo}.` : `The installation reaches ${d.cfg.repo} only.`);
        await chosen(label);
      } else if (result.found) await reply("The scope changed; see the new question.");
      else await reply(`Could not check: ${result.reason}`);
    } else if (parsed.kind === "keep") {
      const term = { until: parsed.until, until_issue: parsed.until_issue };
      const recorded = await withScopeRecord(async () => {
        const rec = await readScopeRecord(d.paths, d.log);
        // A start-up or pre-run judgement may have superseded the question while
        // this answer was being handled. Never attach the old decision to it.
        if (!rec.asked || !sameScope(rec.asked.found, asked.found)) return false;
        await writeScopeRecord(d.paths, { asked: rec.asked, decision: keepDecision(asked.found, term, "telegram", d.now()) });
        d.log({ kind: "contact-scope-decision", until: term.until, until_issue: term.until_issue, by: "telegram" });
        return true;
      });
      if (!recorded) {
        await reply("That question is about an earlier scope; nothing was recorded.");
        return;
      }
      await reply(`Recorded: this scope is kept ${termText(term)}.\nIt is asked about again when the scope changes or the term ends.`);
      await chosen(cb ? label : `keep ${termText(term)}`);
    } else await reply(USAGE_FORMS);
  }
  async confirmed(u: TelegramUpdate) {
    const records = await listPaused(this.d.paths);
    const r = records.find((r) => r.telegram?.answer_update_id === u.update_id);
    if (r) {
      await this.acknowledge(r, u);
      this.wake();
      if (u.callback_query) {
        await this.d.telegram!.answerCallback(u.callback_query.id);
        if (u.callback_query.data?.startsWith("r:")) {
          const n = Number(u.callback_query.data.split(":")[2]);
          const label = r.question.request ? REQUEST_BUTTONS[r.question.request.type as keyof typeof REQUEST_BUTTONS]?.[n - 1] : undefined;
          await this.d.telegram!.replaceKeyboard(u.callback_query.message!.message_id, { inline_keyboard: [[{ text: `Chosen: ${label ?? ""}`.slice(0, 64), callback_data: "answered" }]] });
        }
        if (u.callback_query.data?.startsWith("q:")) {
          const n = Number(u.callback_query.data.split(":")[2]);
          await this.d.telegram!.replaceKeyboard(
            u.callback_query.message!.message_id,
            {
              inline_keyboard: [
                [
                  {
                    text: chosenLine(
                      n,
                      r.question.options[n - 1]?.label ?? "",
                    ).slice(0, 64),
                    callback_data: "answered",
                  },
                ],
              ],
            },
          );
        }
      }
    }
  }
}
