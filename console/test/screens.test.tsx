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
  emptySnapshot,
  fixAfterRedVerify,
  implementFailed,
  implementPending,
  LONG_PATH,
  mergeAfterFix,
  noRunningStage,
  oneStage,
  snapshot,
} from "./fixtures.ts";
import { makeNet, mount } from "./harness.tsx";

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
];

describe.each(SCREENS)("$title: every state", ({ path, title, empty, data }) => {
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
    mount(path, makeNet({ snapshot: emptySnapshot }));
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
    expect(new Set(buttons)).toEqual(new Set(["Account: @maintainer", "Sign out"]));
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
    for (const nav of screen.getAllByRole("navigation")) expect(within(nav).getAllByRole("link")).toHaveLength(6);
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
