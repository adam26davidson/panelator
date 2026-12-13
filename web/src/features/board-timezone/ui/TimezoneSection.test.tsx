import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TimezoneSection } from "./TimezoneSection";

const ZONES = [
  { name: "America/New_York", utc_offset_s: -18000 },
  { name: "America/North_Dakota/New_Salem", utc_offset_s: -21600 },
  { name: "Asia/Kolkata", utc_offset_s: 19800 },
  { name: "Canada/Newfoundland", utc_offset_s: -12600 },
  { name: "Europe/Berlin", utc_offset_s: 3600 },
  { name: "UTC", utc_offset_s: 0 },
];
const BOARD = { id: "b1", name: "kitchen", connected: true };
const NOW = Date.UTC(2026, 11, 13, 13, 5, 10);

type Answer = { status: number; body: unknown } | (() => Promise<{ status: number; body: unknown }>);
const ok = (body: unknown): Answer => ({ status: 200, body });
const fail = (status: number, error: string, message: string, extra: object = {}): Answer => ({
  status,
  body: { error, message, ...extra },
});

let routes: Record<string, Answer>;
let calls: { key: string; body: unknown }[];

function stubFetch() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
      const key = `${init?.method ?? "GET"} ${path}`;
      calls.push({ key, body: init?.body ? JSON.parse(init.body) : undefined });
      const answer = routes[key];
      if (!answer) throw new Error(`no route ${key}`);
      const { status, body } = typeof answer === "function" ? await answer() : answer;
      return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    }),
  );
}
const sent = (key: string) => calls.filter((c) => c.key === key);

function setup(timezone = "UTC", browser = "Europe/Berlin", board = BOARD, client?: QueryClient) {
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone: browser } as never);
  routes = {
    "GET /api/v0/boards/b1/timezone": ok({ timezone }),
    "GET /api/v0/timezones": ok({ zones: ZONES }),
    ...routes,
  };
  const queryClient = client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <TimezoneSection board={board} />
    </QueryClientProvider>,
  );
  return { ...view, queryClient };
}

beforeEach(() => {
  routes = {};
  calls = [];
  stubFetch();
  // `Intl` stays real: the browser's zone is set by spying on it.
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    shouldAdvanceTime: true,
  });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
const input = () => screen.getByRole("combobox", { name: "Timezone" }) as HTMLInputElement;
const ready = () => screen.findByRole("combobox", { name: "Timezone" });
const factOf = (term: string) => screen.getByText(term).nextElementSibling?.textContent;

describe("the reads (AC-1)", () => {
  it("shows a placeholder while a read is pending", async () => {
    routes["GET /api/v0/timezones"] = () => new Promise(() => undefined);
    const { container } = setup();
    expect(container.querySelector("[aria-busy=true]")).not.toBeNull();
    expect(screen.getByRole("heading", { name: "Timezone" })).toBeTruthy();
  });

  it("shows the failure and `Load again`, which reads again only the read that failed", async () => {
    routes["GET /api/v0/timezones"] = fail(503, "unavailable", "the database is not answering");
    setup();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("The list of timezones could not be loaded");
    expect(alert.textContent).toContain("unavailable: the database is not answering");
    routes["GET /api/v0/timezones"] = ok({ zones: ZONES });
    await user().click(screen.getByRole("button", { name: "Load again" }));
    await ready();
    expect(sent("GET /api/v0/timezones")).toHaveLength(2);
    expect(sent("GET /api/v0/boards/b1/timezone")).toHaveLength(1);
  });

  it("shows a failure of the board's timezone read", async () => {
    routes["GET /api/v0/boards/b1/timezone"] = fail(502, "unreachable", "502 Bad Gateway");
    setup();
    expect((await screen.findByRole("alert")).textContent).toContain("This board's timezone could not be loaded");
  });
});

describe("the section (AC-2)", () => {
  it("shows the board's zone, its offset and its clock, and the minute update", async () => {
    setup("Europe/Berlin");
    await ready();
    expect(factOf("Board's timezone")).toBe("Europe/BerlinUTC+01:00");
    expect(factOf("Its clock shows now")).toBe("14:05, Sun 13 Dec");
    expect(input().value).toBe("Europe/Berlin");
    // The browser's clock reaches 13:06:00 in 50 seconds.
    await act(async () => {
      vi.advanceTimersByTime(50_000);
    });
    expect(factOf("Its clock shows now")).toBe("14:06, Sun 13 Dec");
  });

  it("writes UTC once", async () => {
    setup("UTC", "UTC");
    await ready();
    expect(factOf("Board's timezone")).toBe("UTC");
  });

  it("says an offline board takes a new timezone when it next connects", async () => {
    setup("Europe/Berlin", "Europe/Berlin", { ...BOARD, connected: false });
    await ready();
    expect(screen.getByText(/takes a new timezone when it next connects/)).toBeTruthy();
  });

  it("names a zone that is not in the list, still lets another be picked", async () => {
    setup("America/Godthab");
    await ready();
    expect(factOf("Board's timezone")).toContain("not in this backend's list");
    expect(screen.queryByText("Its clock shows now")).toBeNull();
    await user().type(input(), "{Backspace}");
    expect(screen.getByRole("listbox")).toBeTruthy();
  });
});

describe("the hint (AC-3)", () => {
  it("offers the browser's zone while the board is on UTC", async () => {
    setup();
    await ready();
    expect(screen.getByText("This board shows UTC")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use Europe/Berlin" })).toBeTruthy();
    expect(screen.getByText(/where it is/).textContent).toContain("(UTC+01:00), where it is 14:05, Sun 13 Dec now");
  });

  it.each([
    ["the board is on another zone", "Europe/Berlin", "Europe/Berlin"],
    ["the browser is in UTC", "UTC", "UTC"],
    ["the browser's zone is not in the list", "UTC", "Asia/Calcutta"],
  ])("is not shown when %s", async (_why, timezone, browser) => {
    setup(timezone, browser);
    await ready();
    expect(screen.queryByText("This board shows UTC")).toBeNull();
  });
});

describe("the picker (AC-4)", () => {
  it("has the combobox attributes and a labelled listbox", async () => {
    setup("Europe/Berlin");
    await ready();
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().getAttribute("aria-autocomplete")).toBe("list");
    const list = document.getElementById(input().getAttribute("aria-controls") ?? "");
    expect(list?.getAttribute("role")).toBe("listbox");
    await user().type(input(), "{Backspace}");
    expect(input().getAttribute("aria-expanded")).toBe("true");
    const options = screen.getAllByRole("option");
    expect(input().getAttribute("aria-activedescendant")).toBe(options[0]?.id);
    expect(options[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("offers the browser's zone first and marked, not repeated, and keeps the list's order", async () => {
    setup("UTC", "Europe/Berlin");
    await ready();
    await user().click(screen.getByRole("button", { name: "Show every zone" }));
    const options = screen.getAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([
      "Europe/BerlinYour browser's zoneUTC+01:00",
      "America/New_YorkUTC−05:00",
      "America/North_Dakota/New_SalemUTC−06:00",
      "Asia/KolkataUTC+05:30",
      "Canada/NewfoundlandUTC−03:30",
      "UTCUTC",
    ]);
  });

  it("searches by name without regard to case, a space for _ and /, and says when nothing matches", async () => {
    setup("UTC", "Europe/Berlin");
    await ready();
    const u = user();
    await u.clear(input());
    await u.type(input(), "NEW york");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["America/New_YorkUTC−05:00"]);
    await u.clear(input());
    await u.type(input(), "europe berlin");
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Europe/BerlinYour browser's zoneUTC+01:00",
    ]);
    await u.clear(input());
    await u.type(input(), "zzz");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getAllByText("No zone matches.").length).toBeGreaterThan(0);
  });

  it("announces the number of zones kept once typing pauses", async () => {
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    await user().click(screen.getByRole("button", { name: "Show every zone" }));
    const status = () => screen.getAllByRole("status").find((s) => s.className.includes("sr-only"));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(status()?.textContent).toBe("6 zones match.");
    await user().clear(input());
    await user().type(input(), "berl");
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(status()?.textContent).toBe("1 zone matches.");
  });

  it("moves with Down, Up, Home and End, chooses with Enter, and a click chooses too", async () => {
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = user();
    await u.click(input());
    await u.keyboard("{ArrowDown}");
    const active = () => screen.getAllByRole("option").findIndex((o) => o.getAttribute("aria-selected") === "true");
    expect(active()).toBe(0);
    await u.keyboard("{ArrowDown}{ArrowDown}");
    expect(active()).toBe(2);
    await u.keyboard("{ArrowUp}");
    expect(active()).toBe(1);
    await u.keyboard("{End}");
    expect(active()).toBe(5);
    await u.keyboard("{ArrowDown}");
    expect(active()).toBe(5);
    await u.keyboard("{Home}");
    expect(active()).toBe(0);
    await u.keyboard("{Enter}");
    expect(input().value).toBe("Europe/Berlin");
    expect(input().getAttribute("aria-expanded")).toBe("false");
  });

  it("opens with Up on the last option and with Down on the first", async () => {
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = user();
    await u.click(input());
    await u.keyboard("{ArrowUp}");
    expect(screen.getAllByRole("option").at(-1)?.getAttribute("aria-selected")).toBe("true");
  });

  it("closes with Escape, clears the text on a second Escape, and Tab leaves without choosing", async () => {
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = user();
    await u.clear(input());
    await u.type(input(), "new");
    expect(input().getAttribute("aria-expanded")).toBe("true");
    await u.keyboard("{Escape}");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(input().value).toBe("new");
    await u.keyboard("{Escape}");
    expect(input().value).toBe("");
    await u.type(input(), "new");
    await u.tab();
    expect(input().value).toBe("Europe/Berlin");
    expect(input().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("button", { name: "Save timezone" })?.hasAttribute("disabled")).toBe(true);
  });

  it("shows the zone chosen with its local time and never sends a text that was not chosen (AC-7)", async () => {
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = user();
    await u.clear(input());
    await u.type(input(), "America/New_York");
    await u.tab();
    expect(input().value).toBe("Europe/Berlin");
    expect(screen.queryByTestId("timezone-choice")).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(calls.filter((c) => c.key.startsWith("PUT"))).toEqual([]);
    await u.clear(input());
    await u.type(input(), "new york");
    await u.click(screen.getByRole("option", { name: /America\/New_York/ }));
    expect(input().value).toBe("America/New_York");
    expect(within(screen.getByTestId("timezone-choice")).getByText("08:05, Sun 13 Dec")).toBeTruthy();
    expect(screen.getByTestId("timezone-choice").textContent).toContain("America/New_York · UTC−05:00");
  });
});

describe("saving (AC-5, AC-6)", () => {
  async function choose(name: string) {
    const u = user();
    await u.clear(input());
    await u.type(input(), name);
    await u.keyboard("{Enter}");
    return u;
  }
  const saveButton = () => screen.getByRole("button", { name: /Save timezone|Saving…/ });

  it("keeps `Save timezone` off while the choice is the board's zone, and `Cancel` sets it back", async () => {
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    const u = await choose("new york");
    expect((saveButton() as HTMLButtonElement).disabled).toBe(false);
    await u.click(screen.getByRole("button", { name: "Cancel" }));
    expect(input().value).toBe("Europe/Berlin");
    expect(document.activeElement).toBe(input());
    expect((saveButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(calls.filter((c) => c.key.startsWith("PUT"))).toEqual([]);
  });

  it("saves a connected board: the sent notice, the new zone shown, the hint gone", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = ok({ sent: true, timezone: "Europe/Berlin" });
    setup();
    await ready();
    await user().click(screen.getByRole("button", { name: "Use Europe/Berlin" }));
    const notice = await screen.findByText(/kitchen was sent the time and its new zone/);
    expect(notice.textContent).toContain("Its clock now shows Europe/Berlin time.");
    expect(sent("PUT /api/v0/boards/b1/timezone")).toEqual([
      { key: "PUT /api/v0/boards/b1/timezone", body: { timezone: "Europe/Berlin" } },
    ]);
    expect(factOf("Board's timezone")).toBe("Europe/BerlinUTC+01:00");
    expect(screen.queryByText("This board shows UTC")).toBeNull();
    expect(document.activeElement).toBe(notice.closest("[tabindex='-1']"));
  });

  it("saves an offline board with the offline notice, which goes when the choice changes", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = ok({ sent: false, timezone: "America/New_York" });
    setup("Europe/Berlin", "Europe/Berlin", { ...BOARD, connected: false });
    await ready();
    const u = await choose("new york");
    await u.click(saveButton());
    expect(
      await screen.findByText(/kitchen is offline now, so it takes America\/New_York when it next connects/),
    ).toBeTruthy();
    await u.clear(input());
    await u.type(input(), "berlin");
    await u.keyboard("{Enter}");
    expect(screen.queryByText("Timezone saved")).toBeNull();
  });

  it("sends one call for a double press and reads `Saving…`", async () => {
    let release: (a: { status: number; body: unknown }) => void = () => undefined;
    routes["PUT /api/v0/boards/b1/timezone"] = () => new Promise((resolve) => (release = resolve));
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = await choose("new york");
    const button = saveButton();
    await u.click(button);
    fireEvent.click(button);
    await screen.findByRole("button", { name: "Saving…" });
    expect(sent("PUT /api/v0/boards/b1/timezone")).toHaveLength(1);
    await act(async () => release({ status: 200, body: { sent: true, timezone: "America/New_York" } }));
    await screen.findByText("Timezone saved");
    expect(sent("PUT /api/v0/boards/b1/timezone")).toHaveLength(1);
  });

  it("shows `invalid` at the picker with `Load again` for the list, the choice kept", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = fail(422, "invalid", "invalid", {
      problems: [{ pointer: "/timezone", message: "not a zone of this backend" }],
    });
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = await choose("new york");
    await u.click(saveButton());
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Not saved: not a zone of this backend. The list of zones may be out of date.");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    expect(input().getAttribute("aria-describedby")).toContain(alert.parentElement?.id);
    expect(input().value).toBe("America/New_York");
    await u.click(screen.getByRole("button", { name: "Load again" }));
    await waitFor(() => expect(sent("GET /api/v0/timezones")).toHaveLength(2));
  });

  it("drops the cached board and reads it again on `not_found`", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = fail(404, "not_found", "no such board");
    const { queryClient } = setup("Europe/Berlin", "Europe/Berlin");
    const refetch = vi.spyOn(queryClient, "resetQueries");
    await ready();
    const u = await choose("new york");
    await u.click(saveButton());
    await waitFor(() => expect(refetch).toHaveBeenCalledWith({ queryKey: ["board", "b1"] }));
  });

  it("shows the signed-out message on `unauthenticated`, the choice kept", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = fail(401, "unauthenticated", "Sign in first.");
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = await choose("new york");
    await u.click(saveButton());
    expect(await screen.findByText("You have been signed out.")).toBeTruthy();
    expect(input().value).toBe("America/New_York");
  });

  it("shows `unavailable` at the picker and retries on the next press", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = fail(503, "unavailable", "the database is not answering");
    setup("Europe/Berlin", "Europe/Berlin");
    await ready();
    const u = await choose("new york");
    await u.click(saveButton());
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Not saved: the database is not answering. Press Save timezone to try again.",
    );
    routes["PUT /api/v0/boards/b1/timezone"] = ok({ sent: true, timezone: "America/New_York" });
    await u.click(saveButton());
    await screen.findByText("Timezone saved");
    expect(sent("PUT /api/v0/boards/b1/timezone")).toHaveLength(2);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a failed `Use <zone>` at the picker with the hint's zone chosen, and `Save timezone` retries it", async () => {
    routes["PUT /api/v0/boards/b1/timezone"] = fail(503, "unavailable", "the database is not answering");
    setup();
    await ready();
    const u = user();
    await u.click(screen.getByRole("button", { name: "Use Europe/Berlin" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Not saved: the database is not answering");
    await waitFor(() => expect(input().value).toBe("Europe/Berlin"));
    expect(screen.getByTestId("timezone-choice").textContent).toContain("Europe/Berlin");
    routes["PUT /api/v0/boards/b1/timezone"] = ok({ sent: true, timezone: "Europe/Berlin" });
    await u.click(saveButton());
    await screen.findByText("Timezone saved");
    expect(sent("PUT /api/v0/boards/b1/timezone")).toHaveLength(2);
  });
});
