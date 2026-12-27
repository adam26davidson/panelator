import { describe, expect, it } from "vitest";
import { checkRequest, questionBody, refusedAnswer } from "../src/chain/question.ts";
import type { Question } from "../src/types.ts";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { defaultConfigPath } from "../src/config.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { actOnAnswer, formatQuestion } from "../src/chain/question.ts";
import { applyRequestAnswer } from "../src/chain/driver.ts";
import { readParties } from "../src/contacts/gate.ts";
import { loadCatalogue } from "../src/credentials/catalogue.ts";
import { CredentialStore } from "../src/credentials/store.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { matchUpdate, questionMessage } from "../src/telegram/questions.ts";
import type { PausedRecord } from "../src/state/paused.ts";

const base: Question = { kind: "capability", question: "q", options: [{ label: "a", cost: "b" }], recommendation: "a" };
const complete: Record<string, Record<string, unknown>> = {
  credential: { type: "credential", name: "n", provider: "p", access: ["repo"], setup: ["1. open"] },
  funds: { type: "funds", amount_usd: 5, purpose: "p", charter_goal: "g" },
  first_contact: { type: "first_contact", party: "p", channel: "c", why: "w", message: "m" },
};
const q = (request: unknown): Question => ({ ...base, request } as Question);

describe("checkRequest (spec 067 AC-1)", () => {
  it("is null without a request", () => expect(checkRequest(base)).toBeNull());

  for (const [type, req] of Object.entries(complete)) {
    it(`is null for a complete ${type} request`, () => expect(checkRequest(q(req))).toBeNull());

    for (const field of Object.keys(req).filter((k) => k !== "type")) {
      const empties: unknown[] = field === "amount_usd" ? [undefined, 0, -1, NaN, "5"]
        : field === "access" || field === "setup" ? [undefined, [], [""], ["  "], "x"]
        : [undefined, "", "   ", 3];
      for (const empty of empties) {
        it(`names ${field} of a ${type} request when it is ${JSON.stringify(empty) ?? "absent"}`, () => {
          const r = { ...req, [field]: empty };
          expect(checkRequest(q(r))).toBe(`a ${type} request must give ${field}`);
        });
      }
    }
  }

  it("lists two empty fields in the spec's order", () => {
    expect(checkRequest(q({ ...complete.credential, setup: [], access: [] }))).toBe("a credential request must give access, setup");
  });

  it("rejects an unknown type", () => {
    expect(checkRequest(q({ type: "bribe" }))).toBe("a request's type must be credential, funds or first_contact");
  });
});

describe("questionBody shows the request to the question check (spec 067 AC-3)", () => {
  it("renders the type and every field, joining arrays", () => {
    const body = questionBody(q(complete.credential), "m");
    expect(body).toContain("Request (credential):");
    expect(body).toContain("- name: n");
    expect(body).toContain("- access: repo");
    expect(body).toContain("- setup: 1. open");
  });
  it("renders a funds amount and leaves a question without a request unchanged", () => {
    expect(questionBody(q(complete.funds), "m")).toContain("- amount_usd: 5");
    expect(questionBody(base, "m")).not.toContain("Request (");
  });
});


{

const helpers = join(import.meta.dirname, "helpers");
const fake = join(import.meta.dirname, "helpers", "fake-systemd-creds");
const fixture = join(import.meta.dirname, "fixtures", "test-catalogue.yaml");
const cred = { type: "credential", name: "fake-token", provider: "test", access: ["read"], setup: ["do a", "do b"] };
const fc = { type: "first_contact", party: "example.org", channel: "email", why: "w", message: "line one\nline two" };
const funds = { type: "funds", amount_usd: 5, purpose: "p", charter_goal: "g" };
const q = (request: unknown): Question => ({ kind: "capability", question: "Need it", options: [{ label: "A", cost: "c" }], recommendation: "A", request } as unknown as Question);
const rec = (request: unknown): PausedRecord => ({ issue: 3, phase: "paused", nonce: "nn", question: q(request), telegram: { message_id: 9, thread_message_ids: [9] } } as unknown as PausedRecord);

describe("actOnAnswer (spec 099 AC-5)", () => {
  it("maps every answer form", () => {
    expect(actOnAnswer(fc, "Approve")).toEqual({ action: "approve_party", outcome: "approved" });
    expect(actOnAnswer(fc, "Yes, go ahead")).toEqual({ action: "refuse_condition", outcome: "text" });
    expect(actOnAnswer(fc, "OK")).toEqual({ action: "approve_party", outcome: "approved" });
    expect(actOnAnswer(fc, "Deny")).toEqual({ action: "none", outcome: "denied" });
    expect(actOnAnswer(fc, "maybe later")).toEqual({ action: "none", outcome: "text" });
    expect(actOnAnswer(cred, "Done")).toEqual({ action: "run_check", outcome: "verified" });
    expect(actOnAnswer(cred, "done, set it")).toEqual({ action: "run_check", outcome: "verified" });
    expect(actOnAnswer(cred, "Can't do this")).toEqual({ action: "none", outcome: "declined" });
    expect(actOnAnswer(cred, "later")).toEqual({ action: "none", outcome: "text" });
    expect(actOnAnswer(funds, "Approved")).toEqual({ action: "none", outcome: "approved" });
    expect(actOnAnswer(funds, "Declined")).toEqual({ action: "none", outcome: "declined" });
    expect(actOnAnswer(undefined, "Done")).toEqual({ action: "none", outcome: null });
  });
});

describe("request rendering (spec 099 AC-4)", () => {
  it("renders fixed buttons and the fields; the issue comment keeps spec 067's list", () => {
    const m = questionMessage({ number: 3, title: "t" }, rec(cred), "url");
    expect(m.reply_markup.inline_keyboard.map((r) => r[0]!.text)).toEqual(["Done", "Can't do this"]);
    expect(m.reply_markup.inline_keyboard[0]![0]!.callback_data).toBe("r:nn:1");
    expect(m.text).toContain("1. do a");
    expect(m.text).toContain("2. do b");
    expect(m.text).toContain("1. A — c");
    const f = questionMessage({ number: 3, title: "t" }, rec(fc), "url");
    expect(f.text).toContain("> line one\n> line two");
    expect(f.reply_markup.inline_keyboard.map((r) => r[0]!.text)).toEqual(["Approve", "Deny"]);
    expect(questionMessage({ number: 3, title: "t" }, rec(funds), "u").reply_markup.inline_keyboard.map((r) => r[0]!.text)).toEqual(["Approved", "Declined"]);
    expect(questionMessage({ number: 3, title: "t" }, rec(undefined), "u").reply_markup.inline_keyboard[0]![0]!.callback_data).toBe("q:nn:1");
    expect(questionBody(q(cred), "m")).toContain("Request (credential):");
    expect(formatQuestion(q(cred), "m", "nn")).toContain("- name: fake-token");
  });
  it("a request button resolves to its label as the answer", () => {
    const r = rec(cred);
    const u = { update_id: 1, callback_query: { id: "c", data: "r:nn:1", message: { message_id: 9, date: 1, chat: { id: 1 } } } };
    expect(matchUpdate(u as never, [r], null)).toMatchObject({ kind: "answer", text: "Done" });
    expect(matchUpdate({ ...u, callback_query: { ...u.callback_query, data: "r:nn:2" } } as never, [r], null)).toMatchObject({ text: "Can't do this" });
  });
});

describe("applyRequestAnswer (spec 099 AC-5)", () => {
  const setup = async (check: string) => {
    const root = mkdtempSync(join(tmpdir(), "req-"));
    const paths = statePaths(join(root, "state"));
    await ensureStateDirs(paths);
    const store = new CredentialStore({ dir: join(root, "store"), systemdCreds: fake });
    await store.writeSecret("fake-token", "s", "maintainer");
    const catalogue = loadCatalogue(fixture, { profiles: ["backend"], agents: [] });
    // a check that exits 0 or 1 without any real command: replace the entry's check by a builtin-free command via a stub
    const entry = { ...catalogue["fake-token"]!, check: check };
    const config = join(root, "scheduler.yaml");
    writeFileSync(config, readFileSync(defaultConfigPath, "utf8") + `\ncredentials:\n  dir: ${join(root, "store")}\n`);
    const shim = { configPath: config, binDir: join(import.meta.dirname, "..", "bin"), cataloguePath: fixture };
    process.env.PANELATOR_SYSTEMD_CREDS = fake;
    process.env.PATH = `${helpers}:${process.env.PATH!.split(":").filter((p) => p !== helpers).join(":")}`;
    const checkContext = { store, app: { id: 1, installation_id: 1, private_key_path: "", bot_login: "" }, now: () => new Date("2026-11-20T10:00:00Z") };
    return { paths, store, shim, deps: { cfg: { repo: "o/r" }, paths, catalogue: { "fake-token": entry }, checkContext: { ...checkContext, shim }, now: () => new Date("2026-11-20T10:00:00Z") } };
  };
  it("approves a party and tells the stage no channel can reach it; deny leaves it unapproved", async () => {
    const t = await setup("x");
    const r = { issue: 3, question: q(fc), question_comment_id: 77 };
    expect(await applyRequestAnswer(t.deps as never, r, "Deny")).toEqual({ answer: "Deny", outcome: "denied" });
    expect(await readParties(t.paths)).toEqual([]);
    const out = await applyRequestAnswer(t.deps as never, r, "Approve");
    expect(out).toEqual({ answer: "approved (recorded; no channel can reach example.org yet: a credential that can is a credential request)", outcome: "approved" });
    expect(await readParties(t.paths)).toEqual([{ party: "example.org", channel: "email", approved_at: "2026-11-20T10:00:00.000Z", question_comment_id: 77, issue: 3 }]);
  });
  it("a first_contact reply with words after its approving word records no approval (spec 559 AC-1 to AC-4)", async () => {
    const t = await setup("x");
    const EMAIL = "approved (recorded; no channel can reach example.org yet: a credential that can is a credential request)";
    const refusal = (party: string) => `not approved (nothing recorded for ${party}: a reply with words after its approving word is no approval, because an approval holds for every later run of every issue and carries no condition; the Approve button or a one-word approval approves; ask again with the request if the contact is still needed)`;
    const rec = { issue: 3, question: q(fc), question_comment_id: 77 };
    const go = (r: typeof rec, text: string) => applyRequestAnswer(t.deps as never, r, text);
    expect(await go(rec, "approve, but only on issue #7")).toEqual({ answer: `${refusal("example.org")}\n\nThe maintainer's reply: approve, but only on issue #7`, outcome: "text" });
    expect(await readParties(t.paths)).toEqual([]);
    const mention = { issue: 3, question: q({ ...complete.first_contact, party: "github:octo", channel: "github-mention" }), question_comment_id: 78 };
    expect(await go(mention, "Yes. Mention them once, in the pull request only.")).toEqual({ answer: `${refusal("github:octo")}\n\nThe maintainer's reply: Yes. Mention them once, in the pull request only.`, outcome: "text" });
    expect(await readParties(t.paths)).toEqual([]);
    expect(await go(rec, "  ok, go ahead.\nKeep it short.\n")).toEqual({ answer: `${refusal("example.org")}\n\nThe maintainer's reply: ok, go ahead.\nKeep it short.`, outcome: "text" });
    expect(await go(rec, "  ok, but what would the message say?\n")).toEqual({ answer: `${refusal("example.org")}\n\nThe maintainer's reply: ok, but what would the message say?`, outcome: "text" });
    expect(await readParties(t.paths)).toEqual([]);
    expect(await go(rec, "no, not yet")).toEqual({ answer: "no, not yet", outcome: "denied" });
    expect(await go(rec, "maybe later")).toEqual({ answer: "maybe later", outcome: "text" });
    expect(await readParties(t.paths)).toEqual([]);
    const entry = { party: "example.org", channel: "email", approved_at: "2026-11-20T10:00:00.000Z", question_comment_id: 77, issue: 3 };
    expect(await go(rec, "Yes.")).toEqual({ answer: EMAIL, outcome: "approved" });
    expect(await readParties(t.paths)).toEqual([entry]);
    expect(await go(rec, " OK! ")).toEqual({ answer: EMAIL, outcome: "approved" });
    expect(await readParties(t.paths)).toEqual([entry]);
    expect(refusedAnswer("example.org")).toBe(refusal("example.org"));
    expect(refusedAnswer("example.org")).not.toContain("@");
  });
  it("tells the stage it may mention an approved github-mention party (spec 175 AC-4)", async () => {
    const t = await setup("x");
    const ans = async (party: string, channel: string) => applyRequestAnswer(t.deps as never, { issue: 3, question: q({ ...complete.first_contact, party, channel }), question_comment_id: 1 }, "Approve");
    expect(await ans("github:octo", "github-mention")).toEqual({ answer: "approved (recorded; you may mention octo on o/r)", outcome: "approved" });
    expect(await ans("github:acme/core", "github-mention")).toEqual({ answer: "approved (recorded; you may mention acme/core on o/r)", outcome: "approved" });
    for (const [party, channel] of [["github:octo", "github"], ["github:bad name", "github-mention"], ["octo", "github-mention"]] as const) {
      expect(await ans(party, channel)).toEqual({ answer: `approved (recorded; no channel can reach ${party} yet: a credential that can is a credential request)`, outcome: "approved" });
    }
    expect((await readParties(t.paths)).map((p) => p.party)).toContain("github:acme/core");
  });
  it("Done on a wrapped entry is verified through the shim, skipped without shim options, on an unknown name unverified; funds passes through", async () => {
    const t = await setup("fakecmd --check");
    const r = (name: string) => ({ issue: 3, question: q({ ...cred, name }), question_comment_id: 1 });
    expect(await applyRequestAnswer(t.deps as never, r("fake-token"), "Done")).toEqual({ answer: "done (verified)", outcome: "verified" });
    process.env.FAKECMD_CHECK_FAIL = "1";
    const bad = await applyRequestAnswer(t.deps as never, r("fake-token"), "Done");
    delete process.env.FAKECMD_CHECK_FAIL;
    expect(bad).toEqual({ answer: "done (check failed: check command failed (exit 1): check failed)", outcome: "check_failed" });
    const bare = { ...t.deps, checkContext: { ...t.deps.checkContext, shim: undefined } };
    expect(await applyRequestAnswer(bare as never, r("fake-token"), "Done")).toEqual({ answer: "done (not checked: no shim options: command checks run only where the scheduler wires them)", outcome: "text" });
    expect(await applyRequestAnswer(t.deps as never, r("nope"), "Done")).toEqual({ answer: "done (unverified: nope is not in the catalogue)", outcome: "text" });
    expect(await applyRequestAnswer(t.deps as never, { issue: 3, question: q(funds), question_comment_id: 1 }, "Approved")).toEqual({ answer: "Approved", outcome: "approved" });
    expect(await applyRequestAnswer(t.deps as never, { issue: 3, question: q(undefined), question_comment_id: 1 }, "hi")).toEqual({ answer: "hi" });
  });
  it("a credential done keeps the maintainer's words beside the verdict, outcome unchanged (spec 254 AC-6)", async () => {
    const t = await setup("fakecmd --check");
    const r = (name: string) => ({ issue: 3, question: q({ ...cred, name }), question_comment_id: 1 });
    const reply = "done. I renewed the login; run aws sts get-caller-identity first.";
    const tail = `\n\nThe maintainer's reply: ${reply}`;
    expect(await applyRequestAnswer(t.deps as never, r("fake-token"), reply)).toEqual({ answer: `done (verified)${tail}`, outcome: "verified" });
    process.env.FAKECMD_CHECK_FAIL = "1";
    const bad = await applyRequestAnswer(t.deps as never, r("fake-token"), reply);
    delete process.env.FAKECMD_CHECK_FAIL;
    expect(bad).toEqual({ answer: `done (check failed: check command failed (exit 1): check failed)${tail}`, outcome: "check_failed" });
    const bare = { ...t.deps, checkContext: { ...t.deps.checkContext, shim: undefined } };
    expect(await applyRequestAnswer(bare as never, r("fake-token"), reply)).toEqual({ answer: `done (not checked: no shim options: command checks run only where the scheduler wires them)${tail}`, outcome: "text" });
    expect(await applyRequestAnswer(t.deps as never, r("nope"), reply)).toEqual({ answer: `done (unverified: nope is not in the catalogue)${tail}`, outcome: "text" });
  });
});

}

import { withReply as withReply254 } from "../src/chain/question.ts";
describe("withReply (spec 254 AC-6)", () => {
  it("keeps the whole reply beside the verdict, and nothing for a bare word", () => {
    expect(withReply254("done (verified)", "Done")).toBe("done (verified)");
    expect(withReply254("done (verified)", " Done. ")).toBe("done (verified)");
    expect(withReply254("done (verified)", "done. I renewed the login; run aws sts get-caller-identity first.\n")).toBe(
      "done (verified)\n\nThe maintainer's reply: done. I renewed the login; run aws sts get-caller-identity first.",
    );
  });
});
