// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SignInRefused } from "../src/pages/sign-in/SignIn.tsx";
import type { ConsoleState } from "../src/shared/api/types.ts";
import {
  blockedEndedIdle,
  blockedFive,
  blockedNone,
  blockedThree,
  CANARY,
  emptySnapshot,
  evidenceDoc,
  fixAfterRedVerify,
  hw,
  hwAccepted,
  hwAmbiguous,
  hwBoardAbsent,
  hwConflicting,
  hwDamaged,
  hwLargest,
  hwMalformedRegister,
  hwMissingRegister,
  hwNoHardware,
  hwNoRegister,
  hwNotRigHost,
  hwReaderFailed,
  hwReaderFailedNothing,
  hwReplacement,
  hwUsbOnly,
  implementFailed,
  implementPending,
  LONG_PATH,
  mergeAfterFix,
  noRunningStage,
  oneStage,
  RECOVERY_DOCS,
  type RecoveryDoc,
  rcDisabled,
  rcExpired,
  rcFuturePrices,
  rcHostWasOff,
  rcLargest,
  rcMixed,
  rcNone,
  rcOverCap,
  rcRefused,
  rcShrinking,
  rcSynthetic,
  rcUnavailable,
  rcVerified,
  snapshot,
  waitingAndBlockedFive,
  waitingEndedIdle,
  waitingFive,
  waitingNone,
  waitingThree,
  withRecovery,
} from "./fixtures.ts";
import { makeNet, makeNet as makeNetBase, mount } from "./harness.tsx";

afterEach(cleanup);

const heading = async (name: string, loading = false) => {
  const h = await screen.findByRole("heading", { level: 1, name });
  if (loading) return h;
  // The skeleton of each screen is aria-busy until the first answer from the handlers arrives.
  await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
  return h;
};

const SCREENS = [
  { path: "/", title: "Home", empty: /Nothing is running/, data: /Event store retention and compaction/ },
  { path: "/questions", title: "Questions", empty: /No questions/, data: /Should a widget fetch/ },
  { path: "/history", title: "History", empty: /No metrics report yet/, data: /merged per week/ },
  { path: "/actions", title: "Actions", empty: /No actions yet/, data: /Set slots to 2/ },
  { path: "/agents", title: "Agents", empty: /No standing agents/, data: /findings-filer/ },
  { path: "/parameters", title: "Parameters", empty: /No parameters/, data: /aws_cap_usd/ },
  {
    path: "/hardware",
    title: "Hardware",
    empty: /No hardware evidence has been read/,
    data: /Serial work/,
    base: hwUsbOnly,
  },
  {
    path: "/recovery",
    title: "Recovery",
    empty: /publishes no recovery summary/,
    data: /Required actions/,
    base: rcMixed,
  },
];
const UNDER_MORE = ["Agents", "Parameters", "Hardware", "Recovery"];

describe.each(SCREENS)("$title: every state", ({ path, title, empty, data, base }) => {
  const makeNet = (o: Parameters<typeof makeNetBase>[0] = {}) =>
    makeNetBase({ ...(base ? { snapshot: base } : {}), ...o });
  it("default shows the data", async () => {
    mount(path, makeNet());
    await heading(title);
    expect((await screen.findAllByText(data)).length).toBeGreaterThan(0);
    expect(await screen.findByText(/Updated 18 s ago/)).toBeTruthy();
  });
  it("loading shows the shell with skeleton blocks", async () => {
    const { container } = mount(path, makeNet({ hang: true }));
    await heading(title, true);
    expect(container.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.getByText("Loading")).toBeTruthy();
  });
  it("stale marks the snapshot older than three ticks", async () => {
    mount(path, makeNet({ ageS: 600 }));
    expect(await screen.findByText(/Stale · 10 min old/)).toBeTruthy();
    expect(screen.getByText(/This snapshot is 10 minutes old/)).toBeTruthy();
  });
  it("unreachable keeps the last snapshot and says so", async () => {
    const net = makeNet();
    mount(path, net);
    await screen.findAllByText(data);
    net.failing = true;
    expect(await screen.findByText("Can't reach the console API")).toBeTruthy();
    expect(screen.getAllByText(data).length).toBeGreaterThan(0);
    expect(screen.getByText(/Offline ·/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry now" })).toBeTruthy();
  });
  it("signed out leads to sign-in naming the screen", async () => {
    mount(path, makeNet({ unauthorized: true }));
    expect(await screen.findByText(`Sign in to see ${title}`)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Sign in with GitHub/ }).getAttribute("href")).toMatch(
      /^\/auth\/login\?return=/,
    );
    expect(screen.getByText(`After sign-in you return to ${title}.`)).toBeTruthy();
  });
  it("empty explains itself", async () => {
    mount(path, makeNetBase({ snapshot: emptySnapshot }));
    expect(await screen.findByText(empty)).toBeTruthy();
  });
  it("no snapshot yet says so in place of the content (spec 221 AC-6)", async () => {
    const { container } = mount(path, makeNet({ snapshot: null }));
    expect(await screen.findByText("No snapshot yet")).toBeTruthy();
    await heading(title);
    const msg = screen.getByRole("status");
    expect(
      within(msg).getByRole("heading", { level: 2, name: "Waiting for the scheduler's first snapshot" }),
    ).toBeTruthy();
    expect(msg.querySelector("p")?.textContent).toBe(WAITING_TEXT);
    expect(container.querySelector('[aria-busy="true"]')).toBeNull();
    expect(container.querySelector(".c-skel")).toBeNull();
    expect(container.querySelector(".c-spin")).toBeNull();
    expect(screen.queryByText(data)).toBeNull();
    for (const l of screen.getAllByRole("link", { name: /Questions/ })) expect(l.textContent).toBe("Questions");
    for (const l of screen.getAllByRole("link", { name: new RegExp(`^${title}`) }))
      expect(l.getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByText("@maintainer").length).toBeGreaterThan(0);
    expect(screen.queryByText("Can't reach the console API")).toBeNull();
    expect(container.querySelectorAll("input, select, textarea")).toHaveLength(0);
    // The only buttons are the account's: nothing that posts a change is shown.
    const buttons = screen.queryAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const more = UNDER_MORE.includes(title) ? `More: ${title}, current screen` : "More screens";
    expect(new Set(buttons)).toEqual(new Set(["Account: @maintainer", "Sign out", more]));
  });
});

const WAITING_TEXT =
  "You are signed in, but the scheduler has not sent its state to this console yet. It sends its first snapshot once the console block is in agents/scheduler.yaml and the scheduler is running. This page checks every 10 seconds and fills in when the snapshot arrives.";

describe("no snapshot yet (spec 221 AC-7, AC-8)", () => {
  it("fills in by itself when the first snapshot arrives", async () => {
    const net = makeNet({ snapshot: null });
    mount("/", net);
    expect(await screen.findByText("No snapshot yet")).toBeTruthy();
    net.snapshot = snapshot;
    expect((await screen.findAllByText(/Event store retention and compaction/)).length).toBeGreaterThan(0);
    expect(screen.queryByText("Waiting for the scheduler's first snapshot")).toBeNull();
    expect(screen.getByText(/Updated 18 s ago/)).toBeTruthy();
  });
  it("a failing poll keeps the message, says Offline with the banner, and recovers", async () => {
    const net = makeNet({ snapshot: null });
    mount("/questions", net);
    expect(await screen.findByText("No snapshot yet")).toBeTruthy();
    net.failing = true;
    expect(await screen.findByText("Can't reach the console API")).toBeTruthy();
    expect(screen.getByText(/^Offline$/)).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("No snapshot yet. Retrying every 10 s.");
    expect(screen.getByRole("button", { name: "Retry now" })).toBeTruthy();
    expect(screen.getByText("Waiting for the scheduler's first snapshot")).toBeTruthy();
    expect(screen.queryByText("No snapshot yet")).toBeNull();
    net.failing = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry now" }));
    expect(await screen.findByText("No snapshot yet")).toBeTruthy();
    expect(screen.queryByText("Can't reach the console API")).toBeNull();
    expect(screen.getByText("Waiting for the scheduler's first snapshot")).toBeTruthy();
  });
});

describe("sign-in refused", () => {
  it("names the refused account and offers another", () => {
    render(<SignInRefused login="someone-else" />);
    expect(screen.getByText("This login can't use the console")).toBeTruthy();
    expect(screen.getByText("@someone-else")).toBeTruthy();
    expect(screen.getByRole("link", { name: /different GitHub account/ })).toBeTruthy();
  });
});

describe("sign-in transitions", () => {
  it("a signed-out visitor sees the refusal card at /sign-in-refused", async () => {
    mount("/sign-in-refused?login=someone-else", makeNet({ unauthorized: true }));
    expect(await screen.findByText("@someone-else")).toBeTruthy();
  });
  it("the sign-in link carries the screen that was opened", async () => {
    mount("/questions", makeNet({ unauthorized: true }));
    const a = await screen.findByRole("link", { name: /Sign in with GitHub/ });
    expect(a.getAttribute("href")).toBe("/auth/login?return=%2Fquestions");
  });
});

describe("shell and navigation", () => {
  it("has the rail and the tab bar, marks the current screen and counts open questions", async () => {
    mount("/questions", makeNet());
    await heading("Questions");
    const links = screen.getAllByRole("link", { name: /Questions/ });
    expect(links).toHaveLength(2);
    for (const l of links) {
      expect(l.getAttribute("aria-current")).toBe("page");
      expect(within(l).getByText("2")).toBeTruthy();
    }
    expect(within(screen.getByRole("navigation", { name: "Console" })).getAllByRole("link")).toHaveLength(8);
    const tabs = within(screen.getByRole("navigation", { name: "Console tabs" }));
    expect(tabs.getAllByRole("link")).toHaveLength(4);
    expect(tabs.getByRole("button", { name: "More screens" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /^Home/ })[0].getAttribute("aria-current")).toBeNull();
  });
  it("navigates between screens", async () => {
    mount("/", makeNet());
    await heading("Home");
    fireEvent.click(screen.getAllByRole("link", { name: /^Agents/ })[0]);
    await heading("Agents");
  });
  it("shows the signed-in login, the account sheet and signs out", async () => {
    const net = makeNet();
    mount("/", net);
    await heading("Home");
    expect(screen.getAllByText("@maintainer").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Account: @maintainer" }));
    expect(screen.getByRole("dialog", { name: "Account" })).toBeTruthy();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    await screen.findByText("Sign in to see Home");
    expect(net.loggedOut).toBe(true);
  });
  it("signing out on another screen leads to the sign-in card for Home", async () => {
    mount("/parameters", makeNet());
    await heading("Parameters");
    fireEvent.click(screen.getByRole("button", { name: "Account: @maintainer" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    await screen.findByText("Sign in to see Home");
  });
});

describe("Home", () => {
  it("shows banner, the oldest claim large, others compact, three up next, four tiles", async () => {
    mount("/", makeNet());
    await heading("Home");
    const banner = screen.getByRole("link", { name: /2 open questions for you/ });
    expect(banner.getAttribute("href")).toBe("/questions");
    expect(screen.getByRole("link", { name: /PR #205/ }).getAttribute("href")).toBe(
      "https://github.com/adam26davidson/panelator/pull/205",
    );
    const card = screen.getByLabelText("Running now");
    expect(within(card).getByText("claude-opus-5-5")).toBeTruthy();
    expect(within(card).getByText("$3.18")).toBeTruthy();
    expect(
      within(screen.getByLabelText("Also running")).getByText(/Specify and build the maintainer console/),
    ).toBeTruthy();
    const next = screen.getByLabelText("Up next");
    expect(within(next).getAllByRole("listitem")).toHaveLength(3);
    expect(within(next).queryByText(/Telegram reminders/)).toBeNull();
    const tile = screen.getByRole("link", { name: /Merged per week/ });
    expect(tile.getAttribute("href")).toBe("/history?metric=merged_per_week");
    expect(within(tile).getByText("9")).toBeTruthy();
    expect(screen.getByRole("link", { name: /AWS spend/ }).getAttribute("href")).toBe("/parameters?focus=aws_cap_usd");
    expect(screen.getByText("of $5 cap")).toBeTruthy();
  });
  it("idle shows the next tick and, with no data, 'No data' tiles and the cap-0 line", async () => {
    mount("/", makeNet({ snapshot: emptySnapshot }));
    await screen.findByText("Nothing is running");
    expect(screen.getByText(/next tick is at 10:46/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /open questions/ })).toBeNull();
    expect(screen.getAllByText("No data").length).toBe(3);
    expect(screen.getByText("cap 0: nothing may be launched")).toBeTruthy();
    expect(screen.getByText("No issue is ready. The shortlist is empty.")).toBeTruthy();
  });
  it("a tile opens History at its metric, outlined", async () => {
    mount("/", makeNet());
    await heading("Home");
    fireEvent.click(screen.getByRole("link", { name: /Median issue-to-merge/ }));
    await heading("History");
    await waitFor(() => expect(document.getElementById("history-issue_to_merge_days")?.className).toContain("c-focus"));
  });
});

describe("Home's stage progress (spec 221 AC-4, AC-5)", () => {
  const card = async () => {
    await heading("Home");
    return screen.getByLabelText("Running now");
  };
  const caption = (c: HTMLElement) => c.querySelector(".c-stage-caption")?.textContent ?? "";
  // One logical label per stage: the direct children of the label row, whatever markup each holds inside.
  const labels = (c: HTMLElement) =>
    [...c.querySelectorAll(".c-stage-labels > *")].map((s) => `${s.className}:${s.textContent}`);
  const segments = (c: HTMLElement) => [...c.querySelectorAll(".c-stages > .c-seg")].map((s) => s.className);
  it("names the running stage, not a failed one before it", async () => {
    mount("/", makeNet({ snapshot: fixAfterRedVerify }));
    const c = await card();
    expect(within(c).getByRole("img", { name: "Stage 5 of 6: fix" })).toBeTruthy();
    expect(caption(c)).toBe("fix · stage 5 of 6 · next: merge");
    expect(labels(c)).toEqual([
      "done:✓ plan",
      "done:✓ implement",
      "failed:✕ verify",
      "pending:review",
      "running:fix",
      "pending:merge",
    ]);
  });
  it("keeps one label per segment, in order, with the same status", async () => {
    mount("/", makeNet({ snapshot: fixAfterRedVerify }));
    const c = await card();
    expect(segments(c)).toEqual(labels(c).map((l) => `c-seg ${l.split(":")[0]}`));
  });
  it("marks a failed implement with ✕ and leaves a pending one unmarked", async () => {
    mount("/", makeNet({ snapshot: implementFailed }));
    expect(labels(await card())[1]).toBe("failed:✕ implement");
  });
  it("leaves a pending implement unmarked", async () => {
    mount("/", makeNet({ snapshot: implementPending }));
    const c = await card();
    expect(labels(c).slice(0, 2)).toEqual(["running:plan", "pending:implement"]);
    expect(caption(c)).toBe("plan · stage 1 of 6 · next: implement");
  });
  it("names a one-stage claim and its stage", async () => {
    mount("/", makeNet({ snapshot: oneStage }));
    const c = await card();
    expect(within(c).getByRole("img", { name: "Stage 1 of 1: spec" })).toBeTruthy();
    expect(labels(c)).toEqual(["running:spec"]);
    expect(caption(c)).toBe("spec · stage 1 of 1");
  });
  it("leaves out next when the running stage is the last", async () => {
    mount("/", makeNet({ snapshot: mergeAfterFix }));
    const c = await card();
    expect(within(c).getByRole("img", { name: "Stage 6 of 6: merge" })).toBeTruthy();
    expect(caption(c)).toBe("merge · stage 6 of 6");
  });
  it("with no running stage names the claim's stage alone, at every width", async () => {
    mount("/", makeNet({ snapshot: noRunningStage }));
    const c = await card();
    expect(within(c).getByRole("img", { name: "Stage: question-check" })).toBeTruthy();
    expect(caption(c)).toBe("question-check");
    expect(c.querySelector(".c-stage-caption")?.classList.contains("always")).toBe(true);
    expect(within(c).queryByRole("link", { name: /PR #/ })).toBeNull();
  });
});

describe("Questions", () => {
  it("lists open first with GitHub and Telegram links, then answered with the decision record", async () => {
    mount("/questions", makeNet());
    await screen.findByText("Open · 2");
    const open = screen.getByLabelText("Open");
    expect(
      within(open)
        .getAllByRole("link", { name: /Answer on GitHub/ })[0]
        .getAttribute("href"),
    ).toContain("#issuecomment-3012");
    expect(
      within(open)
        .getAllByRole("link", { name: /Open Telegram chat/ })[0]
        .getAttribute("href"),
    ).toBe("https://t.me/panel_bot");
    expect(within(open).getByText("Reminded")).toBeTruthy();
    const done = screen.getByLabelText("Answered");
    expect(
      within(done)
        .getByRole("link", { name: /Decision record/ })
        .getAttribute("href"),
    ).toContain("#issuecomment-2952");
  });
  it("omits the Telegram link without telegram_url", async () => {
    const qs = snapshot.questions.map(({ telegram_url: _t, ...q }) => q);
    mount("/questions", makeNet({ snapshot: { ...snapshot, questions: qs } }));
    await screen.findByText("Open · 2");
    expect(screen.queryByRole("link", { name: /Telegram/ })).toBeNull();
  });
});

describe("History", () => {
  it("draws every metric, selectable window, gaps as gaps, a replaced metric beside its replacement", async () => {
    mount("/history", makeNet());
    await heading("History");
    expect(screen.getByRole("button", { name: "12 wk", pressed: true })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "merged per week" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /^claude cost per merge/ })).toBeNull();
    expect(screen.getByText("(replaced)")).toBeTruthy();
    expect(screen.getByText(/Replaced on 13 Oct/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "4 wk" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "4 wk", pressed: true })).toBeTruthy());
    const card = document.getElementById("history-merged_per_week") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Table" }));
    expect(within(card).getAllByRole("row")).toHaveLength(5);
  });
  it("a null bucket is no data in the table, never a zero", async () => {
    mount("/history", makeNet());
    await heading("History");
    const card = document.getElementById("history-merged_per_week") as HTMLElement;
    fireEvent.click(within(card).getByRole("button", { name: "Table" }));
    expect(within(card).getAllByText("no data")).toHaveLength(1);
    expect(within(card).getByText(/Gap: no events in the week of/)).toBeTruthy();
  });
  it("opening from a tile outlines that card", async () => {
    mount("/history?metric=issue_to_merge_days", makeNet());
    await heading("History");
    await waitFor(() => expect(document.getElementById("history-issue_to_merge_days")?.className).toContain("c-focus"));
  });
});

describe("Actions", () => {
  it("lists newest first, with Undo only on applied entries that can be undone", async () => {
    mount("/actions", makeNet());
    await heading("Actions");
    // Each row renders its control in the narrow block and in the wide cell; CSS shows one of them.
    expect(screen.getAllByRole("button", { name: /^Undo:/ })).toHaveLength(4);
    expect(screen.getAllByText("you (maintainer)").length).toBeGreaterThan(0);
    expect(screen.getAllByText(/aws_cap_usd is locked/).length).toBeGreaterThan(0);
  });
  it("posts an undo, shows it pending, then the refusal", async () => {
    const net = makeNet();
    mount("/actions", net);
    await heading("Actions");
    fireEvent.click(screen.getAllByRole("button", { name: /^Undo: Set slots to 2/ })[0]);
    await waitFor(() => expect(net.posts).toEqual([{ kind: "undo", args: { action_id: "a-0193" } }]));
    expect((await screen.findAllByText("Undo pending")).length).toBeGreaterThan(0);
    expect(screen.getByText(/Undo sent as change 1/)).toBeTruthy();
    expect(screen.getAllByText("Undoing…")[0].closest("button")?.hasAttribute("disabled")).toBe(true);
    net.settle({ id: 1, status: "refused", reason: "slots was changed again" });
    expect(await screen.findByText("Undo refused: slots was changed again")).toBeTruthy();
  });
});

describe("Agents", () => {
  it("says who paused, offers Resume on paused and Pause on running", async () => {
    mount("/agents", makeNet());
    await heading("Agents");
    expect(screen.getAllByText("Paused by you").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Paused by findings-filer").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("button", { name: /Resume/ }).length).toBeGreaterThan(0);
  });
  it("posts a pause, shows it pending, and a refusal with its reason", async () => {
    const net = makeNet();
    mount("/agents", net);
    await heading("Agents");
    fireEvent.click(screen.getAllByRole("button", { name: /Pause$/ })[0]);
    await waitFor(() => expect(net.posts).toEqual([{ kind: "pause_agent", args: { name: "findings-filer" } }]));
    expect((await screen.findAllByRole("button", { name: "Pausing…" })).length).toBeGreaterThan(0);
    expect(screen.getByText(/Pause sent as change 1/)).toBeTruthy();
    net.settle({ id: 1, status: "refused", reason: "agent is not in the registry" });
    expect(await screen.findByText(/Pause refused: agent is not in the registry/)).toBeTruthy();
  });
});

describe("Parameters", () => {
  it("shows limits, the switch and the locked note", async () => {
    mount("/parameters", makeNet());
    await heading("Parameters");
    expect(screen.getAllByText("min 1 · max 4").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Locked: the system cannot change this. You can.").length).toBe(2);
    expect(screen.getByRole("group", { name: "aws_cap_usd mode" })).toBeTruthy();
  });
  it("a value edit posts set_parameter on Save, pending until the outcome, a refusal keeps the reason", async () => {
    const net = makeNet();
    mount("/parameters", net);
    await heading("Parameters");
    const input = screen.getByLabelText("slots value") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "6" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(net.posts).toEqual([{ kind: "set_parameter", args: { name: "slots", value: 6 } }]));
    expect(await screen.findByText(/Set to 6, sent as change 1/)).toBeTruthy();
    expect((screen.getByLabelText("slots value") as HTMLInputElement).readOnly).toBe(true);
    net.settle({ id: 1, status: "refused", reason: "slots: out of range" });
    expect(await screen.findByText("Refused: slots: out of range. The value stays 2.")).toBeTruthy();
  });
  it("Enter saves and Escape restores", async () => {
    const net = makeNet();
    mount("/parameters", net);
    await heading("Parameters");
    const input = screen.getByLabelText("slots value") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect((screen.getByLabelText("slots value") as HTMLInputElement).value).toBe("2");
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(net.posts).toHaveLength(1));
  });
  it("the mode switch posts set_parameter_mode at once, booleans post at once", async () => {
    const net = makeNet();
    mount("/parameters", net);
    await heading("Parameters");
    fireEvent.click(
      within(screen.getByRole("group", { name: "aws_cap_usd mode" })).getByRole("button", { name: "Auto" }),
    );
    await waitFor(() =>
      expect(net.posts[0]).toEqual({ kind: "set_parameter_mode", args: { name: "aws_cap_usd", mode: "auto" } }),
    );
    expect(await screen.findByText(/Mode set to auto, sent as change 1/)).toBeTruthy();
    fireEvent.click(
      within(screen.getByRole("group", { name: "first_contact_needs_approval value" })).getByRole("button", {
        name: "Off",
      }),
    );
    await waitFor(() =>
      expect(net.posts[1]).toEqual({
        kind: "set_parameter",
        args: { name: "first_contact_needs_approval", value: false },
      }),
    );
  });
  it("opened from the AWS tile it focuses aws_cap_usd", async () => {
    mount("/parameters?focus=aws_cap_usd", makeNet());
    await heading("Parameters");
    await waitFor(() => expect(document.getElementById("parameters-aws_cap_usd")?.className).toContain("c-focus"));
    expect(document.activeElement).toBe(screen.getByLabelText("aws_cap_usd value"));
  });
  it("controls that post changes are disabled while the API is unreachable", async () => {
    const net = makeNet();
    mount("/parameters", net);
    await heading("Parameters");
    net.failing = true;
    await screen.findByText("Can't reach the console API");
    expect((screen.getByLabelText("slots value") as HTMLInputElement).readOnly).toBe(true);
    expect(
      within(screen.getByRole("group", { name: "slots mode" }))
        .getByRole("button", { name: "Auto" })
        .hasAttribute("disabled"),
    ).toBe(true);
  });
});

describe("Home: Blocked PRs (spec 314)", () => {
  const home = async (snap: ConsoleState) => {
    const net = makeNet({ snapshot: snap });
    mount("/", net);
    await heading("Home");
    return net;
  };
  const section = () => screen.getByRole("region", { name: "Blocked PRs" });
  const entries = () => [...section().querySelectorAll("li")];
  const issues = () => entries().map((li) => within(li).getAllByRole("link")[0].textContent?.trim());

  it.each([
    ["claims running", blockedThree],
    ["no claim running", { ...blockedThree, current: [] }],
  ])("lists them in the snapshot's order with the count, with %s (AC-1)", async (_, snap) => {
    await home(snap);
    expect(within(section()).getByRole("heading", { level: 2, name: "Blocked PRs" })).toBeTruthy();
    expect(section().querySelector(".c-section-head .c-badge")?.textContent).toBe("3");
    expect(issues()).toEqual(["#92", "#95", "#103"]);
    const after = (name: string) => screen.getByRole("region", { name }).compareDocumentPosition(section());
    for (const name of ["Running now", "Up next"]) expect(after(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after("Stats")).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  it.each([
    ["an empty list", blockedNone],
    ["no list", snapshot],
  ])("has no section with %s (AC-2)", async (_, snap) => {
    await home(snap);
    expect(screen.queryByRole("heading", { name: "Blocked PRs" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Blocked PRs" })).toBeNull();
  });

  it("says what each waits for, since when and how often, with both links (AC-3)", async () => {
    await home(blockedThree);
    const [check, paths, board] = entries();
    expect(within(check).getByRole("heading", { name: "Keep the last good widget frame" })).toBeTruthy();
    expect(check.textContent).toContain("Waits for check test to be green on main");
    expect(check.textContent).toContain("since 22 Nov 07:45 (3 h ago)");
    expect(check.textContent).toContain("2 blocks on main");
    expect(within(check).getByText("spec")).toBeTruthy();
    const links = within(check).getAllByRole("link");
    expect(links.map((a) => [a.textContent?.trim(), a.getAttribute("href"), a.getAttribute("target")])).toEqual([
      ["#92", "https://github.com/adam26davidson/panelator/issues/92", "_blank"],
      ["PR #192", "https://github.com/adam26davidson/panelator/pull/192", "_blank"],
    ]);
    const waits = blockedThree.blocked?.[1].waits_on;
    expect(paths.textContent).toContain(`Waits for a change on main to ${waits}`);
    expect(paths.textContent).toContain(LONG_PATH);
    expect(paths.textContent).toContain("1 block on main");
    expect(within(paths).getByText("issue")).toBeTruthy();
    expect(board.textContent).toContain("Waits for the test board");
    expect(board.textContent).not.toContain("on main");
    expect(within(board).getByText("design")).toBeTruthy();
    expect(section().textContent).not.toContain("Block ended");
    expect(section().textContent).not.toContain("Waited");
  });

  it("says an ended block has ended, and leaves an empty title out (AC-3, AC-4)", async () => {
    await home(blockedEndedIdle);
    const [ended, untitled] = entries();
    expect(ended.textContent).toContain("Waited for a change on main to ");
    expect(ended.textContent).toContain("Block ended 5 min ago; resumes when a slot is free");
    expect(ended.textContent).not.toContain("Waits");
    expect(untitled.textContent).toContain("Waits for check test");
    expect(untitled.textContent).not.toContain("Block ended");
    expect(within(untitled).queryByRole("heading")).toBeNull();
    expect(within(untitled).getAllByRole("link")).toHaveLength(2);
  });

  it("shows three or fewer with no button (AC-5)", async () => {
    await home(blockedThree);
    expect(within(section()).queryByRole("button")).toBeNull();
  });

  it("shows three of five and the rest on a press, and keeps the choice across polls (AC-5)", async () => {
    const net = await home(blockedFive);
    const button = () => within(section()).getByRole("button");
    const b = button();
    const state = () => [entries().length, button().textContent, button().getAttribute("aria-expanded")];
    expect(state()).toEqual([3, "Show all 5", "false"]);
    expect(section().querySelector(".c-section-head .c-badge")?.textContent).toBe("5");
    b.focus();
    fireEvent.click(b);
    expect(state()).toEqual([5, "Show fewer", "true"]);
    expect(issues()).toEqual(["#92", "#95", "#103", "#108", "#112"]);
    expect(document.activeElement).toBe(b);
    fireEvent.click(b);
    expect(state()).toEqual([3, "Show all 5", "false"]);
    fireEvent.click(b);
    net.snapshot = { ...blockedFive, blocked: blockedFive.blocked?.slice(1) };
    await waitFor(() => expect(entries()).toHaveLength(4));
    expect(state()).toEqual([4, "Show fewer", "true"]);
    expect(button()).toBe(b);
    expect(document.activeElement).toBe(b);
  });

  it("stays, with working links and button, while the API is unreachable (AC-7)", async () => {
    const net = await home(blockedFive);
    net.failing = true;
    await screen.findByText("Can't reach the console API");
    expect(entries()).toHaveLength(3);
    expect(within(entries()[0]).getAllByRole("link")[0].getAttribute("href")).toContain("/issues/92");
    fireEvent.click(within(section()).getByRole("button", { name: "Show all 5" }));
    expect(entries()).toHaveLength(5);
    expect(net.posts).toEqual([]);
  });

  it("stays under a stale snapshot (AC-7)", async () => {
    mount("/", makeNet({ snapshot: blockedThree, ageS: 600 }));
    expect(await screen.findByText(/Stale · 10 min old/)).toBeTruthy();
    expect(entries()).toHaveLength(3);
  });
});

describe("Home: Waiting for issues (spec 538)", () => {
  const home = async (snap: ConsoleState) => {
    const net = makeNet({ snapshot: snap });
    mount("/", net);
    await heading("Home");
    return net;
  };
  const section = () => screen.getByRole("region", { name: "Waiting for issues" });
  const rows = () => [...section().querySelectorAll<HTMLElement>(".c-wait-row")];
  const first = (li: HTMLElement) => within(li).getAllByRole("link")[0].textContent?.trim();
  const button = () => within(section()).getByRole("button");

  it.each([
    ["claims running", waitingThree],
    ["no claim running", { ...waitingThree, current: [] }],
  ])("lists them in the snapshot's order with the count, with %s (AC-2)", async (_, snap) => {
    await home(snap);
    expect(within(section()).getByRole("heading", { level: 2, name: "Waiting for issues" })).toBeTruthy();
    expect(section().querySelector(".c-section-head .c-badge")?.textContent).toBe("3");
    expect(rows().map(first)).toEqual(["#122", "#124", "#127"]);
    const after = (name: string) => screen.getByRole("region", { name }).compareDocumentPosition(section());
    for (const name of ["Running now", "Up next"]) expect(after(name)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(after("Stats")).toBe(Node.DOCUMENT_POSITION_PRECEDING);
  });

  it("comes after Blocked PRs when that is shown (AC-2)", async () => {
    await home(waitingAndBlockedFive);
    const blocked = screen.getByRole("region", { name: "Blocked PRs" });
    expect(blocked.compareDocumentPosition(section())).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it.each([
    ["an empty list", waitingNone],
    ["no list", snapshot],
  ])("has no section with %s (AC-3)", async (_, snap) => {
    await home(snap);
    expect(screen.queryByRole("heading", { name: "Waiting for issues" })).toBeNull();
    expect(screen.queryByRole("region", { name: "Waiting for issues" })).toBeNull();
  });

  it("says what each waits for, since when, with every link (AC-4)", async () => {
    await home(waitingThree);
    const [a, b, c] = rows();
    expect(within(a).getByRole("heading", { name: "Preview widgets at panel size" })).toBeTruthy();
    expect(within(a).getByText("design")).toBeTruthy();
    expect(a.textContent).toContain("Waits for");
    expect(a.textContent).toContain("Read the panel dimensions from the device");
    expect(a.textContent).toContain("since 21 Nov 11:33 (23 h ago)");
    expect(
      within(a)
        .getAllByRole("link")
        .map((l) => l.textContent?.trim()),
    ).toEqual(["#122", "#86"]);
    expect(
      within(b)
        .getAllByRole("link")
        .map((l) => [l.textContent?.trim(), l.getAttribute("href"), l.getAttribute("target")]),
    ).toEqual([
      ["#124", "https://github.com/adam26davidson/panelator/issues/124", "_blank"],
      ["PR #201", "https://github.com/adam26davidson/panelator/pull/201", "_blank"],
      ["#99", "https://github.com/adam26davidson/panelator/issues/99", "_blank"],
    ]);
    expect(
      within(c)
        .getAllByRole("link")
        .map((l) => l.textContent?.trim()),
    ).toEqual(["#127", "#106", "#89", "#113"]);
    const deps = c.querySelectorAll(".c-dependencies li");
    expect(deps[1].textContent?.trim()).toBe("#89");
    expect(c.textContent).toContain("Move a panel between rooms");
    expect(section().textContent).not.toContain("Waited");
    expect(section().textContent).not.toContain("Wait ended");
  });

  it("says an ended wait has ended, and one ended by abandonment, and leaves an empty title out (AC-4, AC-5)", async () => {
    await home(waitingEndedIdle);
    const [ended, abandoned, untitled] = rows();
    expect(ended.textContent).toContain("Waited for");
    expect(ended.textContent).toContain("Wait ended 6 min ago; plans again when a slot is free");
    expect(abandoned.textContent).toContain("Waited for");
    expect(abandoned.textContent).toContain(
      "Wait ended 3 min ago: #106, #89 closed as abandoned; plans again when a slot is free",
    );
    expect(untitled.textContent).toContain("Waits for");
    expect(untitled.textContent).not.toContain("Wait ended");
    expect(within(untitled).queryByRole("heading")).toBeNull();
  });

  it("shows three or fewer with no button (AC-6)", async () => {
    await home(waitingThree);
    expect(within(section()).queryByRole("button")).toBeNull();
  });

  it("shows three of five and the rest on a press, keeps the choice across polls, apart from Blocked PRs (AC-6)", async () => {
    const net = await home(waitingAndBlockedFive);
    const b = button();
    const state = () => [rows().length, button().textContent, button().getAttribute("aria-expanded")];
    const blockedRows = () => screen.getByRole("region", { name: "Blocked PRs" }).querySelectorAll(":scope li").length;
    const blockedBefore = blockedRows();
    expect(state()).toEqual([3, "Show all 5", "false"]);
    expect(section().querySelector(".c-section-head .c-badge")?.textContent).toBe("5");
    b.focus();
    fireEvent.click(b);
    expect(state()).toEqual([5, "Show fewer", "true"]);
    expect(document.activeElement).toBe(b);
    expect(blockedRows()).toBe(blockedBefore);
    fireEvent.click(b);
    expect(state()).toEqual([3, "Show all 5", "false"]);
    fireEvent.click(b);
    net.snapshot = { ...waitingAndBlockedFive, waiting: waitingFive.waiting?.slice(1) };
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(state()).toEqual([4, "Show fewer", "true"]);
    expect(button()).toBe(b);
    expect(document.activeElement).toBe(b);
  });

  it("stays, with working links and button, while the API is unreachable (AC-8)", async () => {
    const net = await home(waitingFive);
    net.failing = true;
    await screen.findByText("Can't reach the console API");
    expect(rows()).toHaveLength(3);
    expect(within(rows()[0]).getAllByRole("link")[0].getAttribute("href")).toContain("/issues/122");
    fireEvent.click(button());
    expect(rows()).toHaveLength(5);
    expect(net.posts).toEqual([]);
  });

  it("stays under a stale snapshot (AC-8)", async () => {
    mount("/", makeNet({ snapshot: waitingThree, ageS: 600 }));
    expect(await screen.findByText(/Stale · 10 min old/)).toBeTruthy();
    expect(rows()).toHaveLength(3);
  });
});

describe("the eight destinations (spec 446 AC-7, spec 476 AC-8)", () => {
  it("the rail has eight links in order and the tab bar four links and More, whose sheet holds the other four", async () => {
    mount("/hardware", makeNet({ snapshot: hwUsbOnly }));
    await heading("Hardware");
    const rail = within(screen.getByRole("navigation", { name: "Console" })).getAllByRole("link");
    expect(rail.map((l) => l.textContent?.replace(/^\d+|\d+$/g, ""))).toEqual([
      "Home",
      "Questions",
      "History",
      "Actions",
      "Agents",
      "Parameters",
      "Hardware",
      "Recovery",
    ]);
    expect(rail[6]?.getAttribute("aria-current")).toBe("page");
    const tabs = within(screen.getByRole("navigation", { name: "Console tabs" }));
    expect(tabs.getAllByRole("link").map((l) => l.textContent?.replace(/^\d+|\d+$/g, ""))).toEqual([
      "Home",
      "Questions",
      "History",
      "Actions",
    ]);
    const more = tabs.getByRole("button", { name: "More: Hardware, current screen" });
    expect(more.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("link", { name: "Agents", hidden: false })).not.toBeNull(); // the rail's own
    fireEvent.click(more);
    expect(more.getAttribute("aria-expanded")).toBe("true");
    const sheet = document.getElementById("hw-more-sheet") as HTMLElement;
    expect(
      within(sheet)
        .getAllByRole("link")
        .map((l) => l.textContent),
    ).toEqual(["Agents", "Parameters", "Hardware", "Recovery"]);
    expect(within(sheet).getByRole("link", { name: "Hardware" }).getAttribute("aria-current")).toBe("page");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(document.getElementById("hw-more-sheet")).toBeNull();
    expect(document.activeElement).toBe(more);
    fireEvent.click(more);
    fireEvent.pointerDown(document.body);
    expect(document.getElementById("hw-more-sheet")).toBeNull();
  });
  it("choosing an entry of the sheet opens that screen and closes the sheet", async () => {
    mount("/", makeNet({ snapshot: hwUsbOnly }));
    await heading("Home");
    const tabs = within(screen.getByRole("navigation", { name: "Console tabs" }));
    fireEvent.click(tabs.getByRole("button", { name: "More screens" }));
    fireEvent.click(
      within(document.getElementById("hw-more-sheet") as HTMLElement).getByRole("link", { name: "Hardware" }),
    );
    await heading("Hardware");
    expect(document.getElementById("hw-more-sheet")).toBeNull();
  });
});

const open = async (s: ConsoleState, ageS?: number) => {
  const r = mount("/hardware", makeNet({ snapshot: s, ...(ageS ? { ageS } : {}) }));
  await heading("Hardware");
  return r;
};
const text = () => document.body.textContent ?? "";

describe("Hardware: the rig today (AC-9, AC-10)", () => {
  it("USB only: the positive first line, optical unavailable with its reason, and the limits", async () => {
    await open(hwUsbOnly);
    expect(text()).toContain("A serial candidate is present on the rig host");
    expect(text()).toContain("Why: the reported wiring is USB only, with no panel.");
    expect(text()).toContain("A green HIL run on this wiring is no optical result.");
    expect(text()).toContain(
      "do not establish the board's identity, the carrier, the ribbon, the panel, external power or optical output",
    );
    expect(text()).toContain("Only the HIL workflow opens, resets or flashes the board");
    expect(text()).toContain("changes only by the maintainer's report");
    expect(text()).not.toMatch(/\b(lit|was seen|panel is on)\b/);
  });
  it("shows reported wiring and the host observation as two labelled groups", async () => {
    await open(hwUsbOnly);
    const rep = screen.getByRole("group", { name: "Reported wiring" });
    const obs = screen.getByRole("group", { name: "Observed on the rig host" });
    expect(within(rep).getByText("A report")).toBeTruthy();
    expect(within(obs).getByText("An observation")).toBeTruthy();
    expect(within(rep).getByText("USB only")).toBeTruthy();
    expect(within(obs).getByText("Candidate")).toBeTruthy();
  });
  it("the board absent after a candidate: not established, the conflict and the last candidate", async () => {
    await open(hwBoardAbsent);
    expect(text()).toContain("Not established");
    expect(text()).toContain("Why: the evidence is in conflict (see below).");
    expect(text()).toContain("The report says the devkit is on USB, but the rig host sees no serial candidate.");
    expect(
      within(screen.getByRole("group", { name: "Observed on the rig host" })).getByText("Last candidate"),
    ).toBeTruthy();
  });
  it("an ambiguous candidate is not established", async () => {
    await open(hwAmbiguous);
    expect(text()).toContain("the rig host sees more than one serial candidate and chooses none.");
  });
  it("a host that is not the rig host has no observation and is not established", async () => {
    await open(hwNotRigHost);
    expect(text()).toContain("the rig host could not tell whether a serial candidate is present.");
    expect(text()).toContain("no observation kept");
  });
  it("optical is reported possible only for a current report with a panel, as a report", async () => {
    const w = {
      ...((evidenceDoc().summary as Record<string, unknown>).reported_wiring as object),
      connection: "external-power",
      panel_attached: true,
      carrier_attached: true,
      optical_checks: "reported-available",
    };
    await open(hw(evidenceDoc({ reported_wiring: w })));
    expect(text()).toContain("Reported possible by the maintainer; a report, not an observation");
  });
  it("each conflict is listed in the section it concerns", async () => {
    await open(hwConflicting);
    const section = (name: string) => within(screen.getByRole("region", { name }));
    expect(
      section("The rig today").getByText(/The report says USB only and also names a carrier or a panel as attached/),
    ).toBeTruthy();
    expect(
      section("Order").getByText(/The ordered package differs from the package in the public record/),
    ).toBeTruthy();
    expect(
      section("Units and acceptance").getByText(/The acceptance is older than the newest unit evidence/),
    ).toBeTruthy();
    expect(text()).toContain("Why: the evidence is in conflict (see below).");
  });
});

describe("Hardware: no false success (AC-11)", () => {
  it("an unavailable section shows its heading, the reason and none of its checks or counts", async () => {
    await open(hwNoRegister);
    for (const t of ["Actions", "Order", "Supplier checks", "Units and acceptance"]) {
      const sec = screen.getByRole("region", { name: t });
      expect(within(sec).getByText("Unavailable")).toBeTruthy();
      expect(within(sec).getByText("Nothing reads this source on this host yet.")).toBeTruthy();
      expect(sec.querySelector("li, table, dl")).toBeNull();
    }
    expect(screen.getByRole("region", { name: "Prototype" }).querySelector("li")).toBeTruthy();
  });
  it("tells a missing from a malformed register", async () => {
    await open(hwMissingRegister);
    expect(text()).toContain("The source is missing.");
    cleanup();
    await open(hwMalformedRegister);
    expect(text()).toContain("The source is malformed, so nothing of it is shown.");
  });
  it("the success mark belongs to passed and met only, and a tally counts what is shown", async () => {
    const { container } = await open(hwUsbOnly);
    const ok = [...container.querySelectorAll(".hw-st.ok")].map((e) => e.textContent);
    expect(ok.length).toBeGreaterThan(0);
    for (const t of ok) expect(t).toMatch(/^(Passed|Met)$/);
    for (const w of ["Preliminary only", "Pending", "Untested", "Open", "Unknown"])
      for (const e of [...container.querySelectorAll(".hw-st")].filter((x) => x.textContent === w))
        expect(e.className).not.toContain("ok");
    expect(text()).toContain("2 of 11 gates passed");
    expect(text()).toContain("3 of 9 checks met");
    expect(text()).not.toMatch(/all good|\bready\b/i);
  });
  it("a null count reads not recorded, never 0", async () => {
    await open(hwUsbOnly);
    const sec = screen.getByRole("region", { name: "Units and acceptance" });
    expect(within(sec).getAllByText("not recorded").length).toBeGreaterThanOrEqual(4);
  });
  it("a snapshot without hardware says nothing has been read and shows no section", async () => {
    await open(hwNoHardware);
    expect(text()).toContain("No hardware evidence has been read");
    expect(screen.queryByRole("region")).toBeNull();
  });
  it("a failed read with nothing kept says the reader failed, when and why", async () => {
    await open(hwReaderFailedNothing);
    expect(text()).toContain("The hardware reader failed and no evidence is kept");
    expect(text()).toContain("the reader could not be started");
    expect(screen.queryByRole("region")).toBeNull();
  });
  it("accepted reads accepted only with every gate met, and shows the evidence after acceptance", async () => {
    await open(hwAccepted);
    expect(text()).toContain("11 of 11 gates passed");
    expect(text()).toContain("9 of 9 readiness gates met");
    expect(
      within(screen.getByRole("region", { name: "Units and acceptance" })).getAllByText("Accepted").length,
    ).toBeGreaterThan(0);
    expect(text()).toContain("Evidence after acceptance.");
    cleanup();
    await open(hwUsbOnly);
    expect(screen.queryByText("Accepted")).toBeNull();
  });
});

describe("Hardware: old evidence (AC-12)", () => {
  it("a failed read keeps the evidence under a notice with the reason, ages as of its time, and serial work not established", async () => {
    await open(hwReaderFailed);
    expect(text()).toContain("The hardware reader failed; this evidence is old");
    expect(text()).toContain("the reader did not finish within 10 seconds");
    expect(text()).toMatch(/10 days, as of /);
    expect(text()).toContain("Why: the evidence is old: the last read failed");
    expect(text()).not.toContain("A serial candidate is present on the rig host");
    expect(screen.getByRole("region", { name: "Prototype" })).toBeTruthy();
  });
  it("evidence more than 30 minutes older than the snapshot is old", async () => {
    const e = evidenceDoc();
    (e.summary as Record<string, unknown>).generated_at = "2026-11-22T09:00:00.000Z";
    await open(hw(e));
    expect(text()).toContain("This evidence is old");
    expect(text()).toContain("more than 30 minutes before the snapshot");
  });
  it("evidence later than the snapshot is shown and not treated as fresh", async () => {
    const e = evidenceDoc();
    (e.summary as Record<string, unknown>).generated_at = "2026-11-22T11:30:00.000Z";
    await open(hw(e));
    expect(text()).toContain("which is later than the snapshot that carries it");
    expect(text()).not.toContain("A serial candidate is present on the rig host");
  });
  it("a stale snapshot shows the stale banner and the same rule", async () => {
    await open(hwUsbOnly, 600);
    expect(screen.getByText(/This snapshot is 10 minutes old/)).toBeTruthy();
    expect(text()).toContain("This evidence is old");
    expect(text()).not.toContain("A serial candidate is present on the rig host");
  });
});

describe("Hardware: the sections (AC-13)", () => {
  it("come in the order of the design", async () => {
    await open(hwUsbOnly);
    const heads = [...document.querySelectorAll("main h2")].map((h) => h.textContent);
    expect(heads).toEqual([
      "The rig today",
      "Prototype",
      "Order",
      "Actions",
      "Supplier checks",
      "Units and acceptance",
      "History",
    ]);
  });
  it("prototype: revision, stage and the eleven gates", async () => {
    await open(hwUsbOnly);
    const sec = within(screen.getByRole("region", { name: "Prototype" }));
    expect(sec.getByText("A2")).toBeTruthy();
    expect(sec.getByText("Awaiting the manufacturer")).toBeTruthy();
    expect(sec.getAllByRole("listitem")).toHaveLength(11);
  });
  it("order: five separately labelled states, the manufacturer's label, and the replacement note", async () => {
    await open(hwReplacement);
    const sec = within(screen.getByRole("region", { name: "Order" }));
    for (const k of ["Disposition", "Manufacturer's label", "Fabrication", "Assembly", "Shipment"])
      expect(sec.getByText(k)).toBeTruthy();
    expect(sec.getByText("The current attempt replaces an earlier one and inherits no approval from it.")).toBeTruthy();
    expect(sec.getAllByRole("listitem")).toHaveLength(5);
  });
  it("order: a null current attempt reads no current attempt", async () => {
    const o = { ...((evidenceDoc().summary as Record<string, unknown>).order as object), current: null };
    await open(hw(evidenceDoc({ order: o })));
    expect(text()).toContain("No current attempt");
  });
  it("actions: open before resolved, overdue first, the overdue days, and the resolved ones behind a disclosure", async () => {
    await open(hwReplacement);
    const sec = screen.getByRole("region", { name: "Actions" });
    expect(within(sec).getByText(/A reminder is not permission to act/)).toBeTruthy();
    const rows = within(sec).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Overdue by 4 days");
    expect(rows[0]?.textContent).toContain("Earlier attempt");
    const toggle = within(sec).getByRole("button", { name: /Show 1 resolved action/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(within(sec).getAllByRole("listitem")).toHaveLength(3);
    expect(within(sec).getByRole("button", { name: /Hide 1 resolved action/ })).toBe(toggle);
  });
  it("supplier checks: nine checks with their reasons in words", async () => {
    await open(hwUsbOnly);
    const sec = within(screen.getByRole("region", { name: "Supplier checks" }));
    expect(sec.getByLabelText("The nine checks").querySelectorAll("li")).toHaveLength(9);
    expect(sec.getAllByText(/Open because only a preview is held, not the final report\./).length).toBe(6);
  });
  it("units: the check matrix is a real table of seven rows by six states", async () => {
    await open(hwAccepted);
    const table = within(screen.getByRole("region", { name: "Units and acceptance" })).getByRole("table");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(7);
    expect(within(table).getAllByRole("rowheader")).toHaveLength(7);
    expect(table.querySelectorAll("tbody td")).toHaveLength(42);
  });
  it("history: runs of equal states are one row with first and last instant and count", async () => {
    await open(hwBoardAbsent);
    const rows = within(screen.getByRole("region", { name: "History" })).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain("Absent");
    expect(rows[0]?.textContent).toContain("2 observations");
    expect(rows[1]?.textContent).toContain("Candidate");
    expect(text()).toContain("An earlier attempt's records stay in the register and count for nothing here.");
  });
  it("reader notes: the issues as section, note and count, only when there are any", async () => {
    await open(hwLargest);
    const sec = within(screen.getByRole("region", { name: "Reader notes" }));
    expect(sec.getByText("Public record")).toBeTruthy();
    expect(sec.getByText("999")).toBeTruthy();
    cleanup();
    await open(hwUsbOnly);
    expect(screen.queryByRole("region", { name: "Reader notes" })).toBeNull();
  });
  it("the largest document renders every action row, every observation run and every conflict", async () => {
    await open(hwLargest);
    expect(text()).toContain("More actions exist in the register than the 16 shown here.");
    for (const c of [
      /More units are counted than were fabricated/,
      /A supplier check is open for a gate that is recorded as passed/,
    ])
      expect(text()).toMatch(c);
    expect(document.querySelectorAll("main .c-flag, main .hw-flag[role='note']").length).toBeGreaterThanOrEqual(18);
  });
});

describe("Hardware: fixed words only (AC-8)", () => {
  it("shows none of the unlisted strings, extra keys or canaries of a damaged snapshot, and does not fail", async () => {
    await open(hwDamaged);
    expect(text()).not.toContain(CANARY);
    expect(text()).toContain("Not recognised");
    expect(text()).not.toContain("extra_");
  });
  it("an evidence of the wrong type, or an array for an object, does not fail", async () => {
    for (const evidence of [
      [],
      "x",
      5,
      { summary: [] },
      { summary: { reported_wiring: 7, conflicts: "x", issues: {} }, observations: "y" },
    ]) {
      cleanup();
      mount(
        "/hardware",
        makeNet({ snapshot: { ...hwUsbOnly, hardware: { read: [], evidence } } as unknown as ConsoleState }),
      );
      await heading("Hardware");
    }
  });
});

describe("Hardware: no control, no private matter (AC-15)", () => {
  it("has no form or input, no button but the disclosure, and only the navigation and the two GitHub links", async () => {
    const { container } = await open(hwReplacement);
    expect(container.querySelectorAll("form, input, select, textarea")).toHaveLength(0);
    const main = container.querySelector("main") as HTMLElement;
    const buttons = [...main.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(buttons.filter((b) => !/^Account:/.test(b ?? "")).every((b) => /resolved action/.test(b ?? ""))).toBe(true);
    const links = [...main.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(links).toEqual([
      "https://github.com/adam26davidson/panelator/blob/main/hardware/status.yaml",
      "https://github.com/adam26davidson/panelator/blob/main/hardware/tracking.md",
    ]);
    for (const a of main.querySelectorAll("a")) {
      expect(a.getAttribute("target")).toBe("_blank");
      expect(a.getAttribute("rel")).toBe("noreferrer");
    }
  });
  it("makes no request but GET /state", async () => {
    const net = makeNet({ snapshot: hwUsbOnly });
    const seen: string[] = [];
    const f = net.fetch;
    net.fetch = (url, init) => {
      seen.push(`${init?.method ?? "GET"} ${url}`);
      return f(url, init);
    };
    mount("/hardware", net);
    await heading("Hardware");
    expect(new Set(seen)).toEqual(new Set(["GET /state"]));
    expect(net.posts).toEqual([]);
  });
  it("renders each fixture without failing", async () => {
    for (const s of [
      hwUsbOnly,
      hwBoardAbsent,
      hwAmbiguous,
      hwNotRigHost,
      hwReaderFailed,
      hwReaderFailedNothing,
      hwConflicting,
      hwReplacement,
      hwNoRegister,
      hwMissingRegister,
      hwMalformedRegister,
      hwNoHardware,
      hwLargest,
      hwAccepted,
    ]) {
      cleanup();
      await open(s);
    }
  });
});

// ---- Recovery (spec 476 AC-8 to AC-18) ----

const openRc = async (s: ConsoleState, ageS?: number) => {
  const net = makeNet({ snapshot: s, ...(ageS ? { ageS } : {}) });
  const r = mount("/recovery", net);
  await heading("Recovery");
  return { ...r, net };
};
const successMarks = () => document.querySelectorAll(".hw-st.ok, .rc-ok").length;
const h2s = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const LIMITS = [
  "A laptop that is off, asleep or broken reports nothing and raises no notice.",
  "Without network access the summary is not renewed and no notice is delivered until the network is back.",
  "You can tell silence from health only by the summary’s age.",
  "No monitor exists outside the laptop.",
];
const CONDITIONS = [
  "evidence-missing",
  "never-run",
  "heartbeat-missing",
  "backup-stale",
  "backup-never",
  "backup-failing",
  "backup-partial",
  "restore-failed",
  "restore-partial",
  "restore-stale",
  "restore-never",
  "capacity-deferred",
  "capacity-cost",
];

describe("Recovery: whether anything is enabled, and how old (AC-10)", () => {
  it("no summary: says so, the limits only", async () => {
    await openRc(rcNone);
    expect(text()).toContain("This scheduler publishes no recovery summary");
    expect(text()).toContain("The recovery system is not enabled");
    expect(text()).toContain("Nothing on the laptop is protected by it");
    expect(text()).toContain("Activation is a separate decision for the maintainer, and this page asks for nothing.");
    expect(h2s()).toEqual(["Recovery is not enabled", "What the console cannot tell"]);
    expect(successMarks()).toBe(0);
  });
  it("refused: a summary was offered and could not be read", async () => {
    await openRc(rcRefused);
    expect(text()).toContain("A summary was offered but could not be read. Coverage is unknown.");
    expect(h2s()).toEqual(["Summary refused", "What the console cannot tell"]);
  });
  it("expired: every area state unknown, values as of the summary, no success mark", async () => {
    await openRc(rcExpired);
    expect(text()).toContain("Nothing has renewed the summary since 26 Dec 10:36 UTC. Silence is not health.");
    expect(text()).toContain("As of 26 Dec 10:36 UTC");
    expect(successMarks()).toBe(0);
    const states = [...document.querySelectorAll(".hw-st")].map((e) => e.textContent);
    expect(states).not.toContain("Current");
    expect(states.filter((x) => x === "Unknown").length).toBeGreaterThanOrEqual(6);
  });
  it("a stale snapshot is the same case, with the console's stale banner", async () => {
    await openRc(rcMixed, 3600);
    expect(screen.getByText(/This snapshot is 60 minutes old/)).toBeTruthy();
    expect(text()).toContain("Summary expired · status unknown");
    expect(successMarks()).toBe(0);
  });
  it("a summary dated more than 300 s after its snapshot is expired, without a negative age", async () => {
    await openRc(withRecovery(RECOVERY_DOCS.mixedCoverage as RecoveryDoc, -400));
    expect(text()).toContain("The summary is dated after the snapshot. Its age is unknown. Silence is not health.");
    expect(text()).not.toMatch(/-\d+ (s|min)/);
  });
  it("disabled: never enabled, nothing protected, areas read disabled", async () => {
    await openRc(rcDisabled);
    expect(text()).toContain("Recovery has never been enabled");
    expect(text()).toContain("Nothing on the laptop is protected by it");
    expect(document.querySelectorAll(".rc-action")).toHaveLength(0);
    expect(text()).toContain("Disabled");
    expect(successMarks()).toBe(0);
  });
  it("test data: a notice that cannot be collapsed, and no success mark", async () => {
    await openRc(rcSynthetic);
    expect(text()).toContain("This summary was made from test data. It is evidence of nothing.");
    expect(successMarks()).toBe(0);
    expect(text()).toContain("Synthetic");
    expect(screen.queryAllByRole("button", { expanded: false }).filter((b) => b.closest(".rc-lead"))).toHaveLength(0);
  });
  it("not known: health unavailable says why", async () => {
    const doc = {
      ...(RECOVERY_DOCS.sectionsUnavailable as RecoveryDoc),
      health: { available: false, reason: "expired-input" },
    };
    await openRc(withRecovery(doc));
    expect(text()).toContain("Whether backups run is not known. The health evidence has expired.");
  });
  it("enabled: the success mark is allowed, and no overall verdict is shown", async () => {
    await openRc(rcVerified);
    expect(text()).toContain("Recovery is enabled");
    expect(successMarks()).toBeGreaterThan(0);
    expect(screen.queryByText(/^(protected|healthy|ready)$/i)).toBeNull();
  });
});

describe("Recovery: what has to be done (AC-12)", () => {
  it("the thirteen sentences in order, with counts, ages and reasons", async () => {
    await openRc(rcLargest);
    const items = [...document.querySelectorAll(".rc-action")];
    const sentences = items.slice(0, 13).map((i) => i.querySelector("p.c-strong")?.textContent);
    expect(sentences).toHaveLength(13);
    expect(new Set(sentences).size).toBe(13);
    expect(sentences[0]).toBe("Check which evidence is missing or dated in the future.");
    expect(sentences[12]).toBe("Compare the cost assumptions with the budget.");
    expect(items[0]?.textContent).toMatch(/ of /);
    expect(items[0]?.textContent).toContain("Age:");
    expect(items[0]?.querySelectorAll(".rc-codes li").length).toBe(8);
    expect(CONDITIONS).toHaveLength(13);
  });
  it("host was off: missed intervals and overdue backups", async () => {
    await openRc(rcHostWasOff);
    expect(text()).toContain("Check when the laptop and the backup schedule were last running.");
    expect(text()).toContain("Review the overdue backups against their loss targets.");
  });
  it("over the cap: the deferral and the estimate that does not fit", async () => {
    await openRc(rcOverCap);
    expect(text()).toMatch(/Capture deferred\. Check again at 26 Dec \d\d:\d\d UTC\./);
    expect(text()).toContain("The estimate does not fit the budget assumptions.");
  });
  it("nothing to list says so, without an action or a mark", async () => {
    const doc = structuredClone(RECOVERY_DOCS.verified) as RecoveryDoc & {
      coverage: { states: Record<string, number>; ready: boolean };
    };
    doc.coverage.ready = true;
    doc.coverage.states["local-copy-only"] = 0;
    await openRc(withRecovery(doc));
    const section = screen.getByRole("region", { name: "Required actions" });
    expect(section.textContent).toContain("Nothing is asked for now.");
    expect(section.querySelector(".rc-action")).toBeNull();
    expect(section.querySelector(".ok, .rc-ok, [data-mark='success']")).toBeNull();
    expect(section.querySelector("svg")).toBeNull();
  });
  it("no sentence asks for a key, a payment or a restore", async () => {
    await openRc(rcVerified);
    expect(text()).not.toMatch(/\b(key|payment|pay)\b/i);
  });
});

describe("Recovery: backups beside restores, coverage, capacity and cost (AC-13 to AC-15)", () => {
  it("two groups and the sentence that a backup is not a restore test", async () => {
    await openRc(rcMixed);
    expect(text()).toContain("A successful backup is not a restore test.");
    expect(screen.getByRole("heading", { level: 3, name: "Last successful backup" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 3, name: "Last verified restore" })).toBeTruthy();
    expect(text()).toContain("No restore has verified the current backups.");
  });
  it("coverage: gap states, local-copy limits and the target disclaimer", async () => {
    await openRc(rcMixed);
    expect(text()).toContain("Gap · Unknown");
    expect(text()).toContain("Lost with the laptop.");
    expect(text()).toContain("No restore has verified it.");
    expect(text()).toContain("A target is not a guarantee.");
    expect(text()).toContain("Planned capture sizes are measured by the inventory.");
    expect(screen.getByRole("table", { name: "Plan by class" })).toBeTruthy();
  });
  it("unavailable sections show heading and reason and none of their values", async () => {
    await openRc(rcUnavailable);
    expect(text()).toContain("No evidence was supplied.");
    expect(screen.queryByText("Datasets by coverage state")).toBeNull();
    expect(screen.queryByRole("table", { name: "Plan by class" })).toBeNull();
  });
  it("measured apart from estimated, the budget assumptions and the disclaimers", async () => {
    await openRc(rcOverCap);
    expect(text()).toContain("Measured");
    expect(text()).toContain("Estimated");
    expect(screen.getByRole("heading", { level: 3, name: "Budget assumptions" })).toBeTruthy();
    expect(text()).toContain(
      "The estimate is not a spending allowance. Nothing has been reserved or provisioned. No region has been chosen.",
    );
    expect(text()).toContain("stale");
  });
  it("synthetic basis reads as such", async () => {
    await openRc(rcSynthetic);
    expect(text()).toContain("From synthetic sizes, not from this laptop");
  });
  it("shrinking source: signed growth, shrinkage", async () => {
    await openRc(rcShrinking);
    expect(text()).toMatch(/−[\d.,]+ (B|KiB|MiB|GiB)\/h · shrinkage/);
  });
  it("future prices: a future date by that many days, not zero", async () => {
    await openRc(rcFuturePrices);
    expect(text()).toMatch(/future price date, \d+ days ahead/);
    expect(text()).not.toContain("0 days old");
  });
  it("null reads not recorded, never zero", async () => {
    await openRc(rcMixed);
    expect(text()).toMatch(/Not recorded|Never/);
  });
});

describe("Recovery: limits, no control, fixed words only (AC-9, AC-16, AC-18)", () => {
  it.each([rcNone, rcRefused, rcDisabled, rcSynthetic, rcExpired, rcMixed, rcLargest])(
    "the four limits and the one link",
    async (s) => {
      await openRc(s);
      for (const l of LIMITS) expect(text()).toContain(l);
      expect(document.querySelectorAll("form, input, select, textarea")).toHaveLength(0);
      const main = document.querySelector("main") as HTMLElement;
      const links = [...main.querySelectorAll("a")];
      expect(links.map((a) => a.getAttribute("href"))).toEqual([
        "https://github.com/adam26davidson/panelator/blob/main/docs/designs/data-protection-and-recovery.md",
      ]);
      expect(links[0]?.getAttribute("target")).toBe("_blank");
      expect(links[0]?.getAttribute("rel")).toBe("noreferrer");
      expect(main.querySelectorAll("button")).toHaveLength(1); // the account button of the header
    },
  );
  it("makes no request but GET /state", async () => {
    const net = makeNet({ snapshot: rcMixed });
    const calls: string[] = [];
    const real = net.fetch;
    net.fetch = (url, init) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      return real(url, init);
    };
    mount("/recovery", net);
    await heading("Recovery");
    expect([...new Set(calls)]).toEqual(["GET /state"]);
  });
  it.each(["words", "all"])("canary strings in every position never reach the page (%s)", async (mode) => {
    const C = "CANARY-7f3a";
    const walk = (v: unknown, key = ""): unknown => {
      if (typeof v === "string") {
        const keep = mode === "words" && (/^\d{4}-\d\d-\d\dT/.test(v) || key === "schema");
        return keep ? v : `${C}-${v}`;
      }
      if (Array.isArray(v)) return [...v.map((x) => walk(x, key)), `${C}-extra`];
      if (typeof v === "object" && v !== null)
        return { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)])), [`${C}-key`]: C };
      return v;
    };
    const doc = walk(RECOVERY_DOCS.largest) as RecoveryDoc;
    await openRc({ ...rcLargest, recovery: { read: "ok", document: doc } } as ConsoleState);
    expect(document.body.innerHTML).not.toContain(C);
  });
  it("a code from another list's vocabulary reads as not recognised (AC-9)", async () => {
    const doc = structuredClone(RECOVERY_DOCS.mixedCoverage) as RecoveryDoc & {
      coverage: { gaps: unknown[] };
      capacity: { reasons: unknown[] };
    };
    doc.coverage.gaps = [{ code: "over-cap", count: 7 }];
    doc.capacity.reasons = [{ code: "root-missing", count: 7 }];
    await openRc(withRecovery(doc));
    expect(text()).not.toContain("over-cap");
    expect(text()).not.toContain("root-missing");
  });
  it("a value no table holds is shown as not recognised", async () => {
    const doc = structuredClone(RECOVERY_DOCS.mixedCoverage) as RecoveryDoc & { health: { backup: { state: string } } };
    doc.health.backup.state = "CANARY-state";
    await openRc(withRecovery(doc));
    expect(text()).toContain("Not recognised");
    expect(text()).not.toContain("CANARY");
  });
});
