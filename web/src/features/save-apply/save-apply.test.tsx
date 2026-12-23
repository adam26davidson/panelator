import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { statusOf, useDraftStore } from "@/entities/screen";
import type { Screen, ScreenConfig } from "@/shared/api";
import { SaveMessage, StatusBar, useSaveApply } from "./index";

// The whole suite runs these under load, with a cold module graph: allow for it.
vi.setConfig({ testTimeout: 30_000 });

const CONFIG: ScreenConfig = { panel: { width: 128, height: 64 }, placements: [] };
const SCREEN: Screen = {
  id: "s1",
  board_id: "b1",
  name: "Screen 1",
  config: CONFIG,
  revision: 1,
  created_at: "2026-12-12T09:00:00Z",
  updated_at: "2026-12-12T09:00:00Z",
};

function Harness({
  saved,
  created,
  stopped,
  applied,
}: {
  applied?: boolean;
  saved?: Screen;
  created?: (id: string) => void;
  stopped?: number;
}) {
  const draft = useDraftStore((s) => s.draft);
  const status = draft
    ? statusOf(draft, saved, applied && saved ? { screen_id: saved.id, config: saved.config } : null)
    : "Unsaved changes";
  const sa = useSaveApply({
    board: "b1",
    boardName: "kitchen",
    unsaved: status === "Unsaved changes",
    onCreated: created,
  });
  return (
    <>
      <StatusBar
        status={status}
        isNew={draft?.screenId === null}
        busy={sa.busy}
        stopped={stopped}
        onSave={sa.save}
        onApply={sa.apply}
      />
      {sa.message && <SaveMessage message={sa.message} boardName="kitchen" onLoadSaved={sa.loadSaved} />}
    </>
  );
}

type Call = { method: string; path: string; body: unknown };
let calls: Call[];
function serve(answers: Record<string, () => Response>) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ method, path, body: init?.body ? JSON.parse(init.body as string) : undefined });
      const answer = answers[`${method} ${path}`];
      if (!answer) throw new TypeError(`no answer for ${method} ${path}`);
      return answer();
    }),
  );
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status });
const view = (saved?: Screen, created?: (id: string) => void, extra: { stopped?: number; applied?: boolean } = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness saved={saved} created={created} {...extra} />
    </QueryClientProvider>,
  );
const base = "/api/v0/boards/b1/screens";

beforeEach(() => useDraftStore.getState().open({ screenId: null, name: "Screen 1", config: CONFIG, revision: null }));
afterEach(() => vi.unstubAllGlobals());

describe("save (AC-17)", () => {
  it("POSTs a new screen, takes its revision and reports its id", async () => {
    serve({ [`POST ${base}`]: json(201, SCREEN) });
    const created = vi.fn();
    view(undefined, created);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(created).toHaveBeenCalledWith("s1"));
    expect(calls).toEqual([{ method: "POST", path: base, body: { name: "Screen 1", config: CONFIG } }]);
    expect(useDraftStore.getState().draft).toMatchObject({ screenId: "s1", revision: 1 });
  });
  it("PUTs a saved screen with the draft's revision", async () => {
    useDraftStore.getState().openSaved(SCREEN);
    useDraftStore.getState().rename("Renamed");
    serve({ [`PUT ${base}/s1`]: json(200, { ...SCREEN, name: "Renamed", revision: 2 }) });
    view(SCREEN);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(useDraftStore.getState().draft?.revision).toBe(2));
    expect(calls[0]).toEqual({
      method: "PUT",
      path: `${base}/s1`,
      body: { name: "Renamed", config: CONFIG, revision: 1 },
    });
    expect(calls.some((c) => c.path.endsWith("/apply"))).toBe(false);
  });
  it("shows each problem of an invalid answer and keeps the draft", async () => {
    serve({
      [`POST ${base}`]: json(422, {
        error: "invalid",
        message: "bad",
        problems: [
          { pointer: "/name", message: "too long" },
          { pointer: "/config/placements/0/x", message: "outside" },
        ],
      }),
    });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Not saved: 2 problems")).toBeTruthy();
    expect(screen.getByText(/Screen name \(\/name\): too long/)).toBeTruthy();
    expect(useDraftStore.getState().problems).toHaveLength(2);
    expect(useDraftStore.getState().draft?.screenId).toBeNull();
  });
  it.each([
    ["stale", 409, "This screen was changed elsewhere"],
    ["name_taken", 409, "Not saved: the name is taken"],
    ["too_many", 409, "Not saved: too many screens"],
    ["payload_too_large", 413, "Not saved: the screen is too large"],
    ["unauthenticated", 401, "You have been signed out."],
  ])("names the cause for %s", async (code, status, title) => {
    serve({ [`POST ${base}`]: json(status, { error: code, message: "x" }) });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(title)).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
  });
  it("keeps the draft and links to sign in again in a new tab when the session ended (spec 241 AC-6)", async () => {
    serve({ [`POST ${base}`]: json(401, { error: "unauthenticated", message: "sign in" }) });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    const link = await screen.findByRole("link", { name: "Sign in in a new tab" });
    expect(link.getAttribute("href")).toBe("/login");
    expect(link.getAttribute("target")).toBe("_blank");
    expect(screen.getByText("Sign in again in another tab, then try again.", { exact: false })).toBeTruthy();
    expect(useDraftStore.getState().draft?.screenId).toBeNull();
  });
  it("says the backend is unreachable when the answer is not an ApiError", async () => {
    serve({ [`POST ${base}`]: () => new Response("<html>", { status: 502, statusText: "Bad Gateway" }) });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Not saved: the backend is unreachable")).toBeTruthy();
  });
  it("offers Load the saved screen after a stale answer, after confirmation", async () => {
    useDraftStore.getState().openSaved(SCREEN);
    useDraftStore.getState().rename("Mine");
    const theirs = { ...SCREEN, name: "Theirs", revision: 5 };
    serve({
      [`PUT ${base}/s1`]: json(409, { error: "stale", message: "x", revision: 5 }),
      [`GET ${base}/s1`]: json(200, theirs),
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    view(SCREEN);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await userEvent.click(await screen.findByRole("button", { name: "Load the saved screen" }));
    expect(confirm).toHaveBeenCalledWith("Discard your changes and load the saved screen?");
    await waitFor(() => expect(useDraftStore.getState().draft).toMatchObject({ name: "Theirs", revision: 5 }));
  });
});

describe("apply (AC-18)", () => {
  it("saves first, then applies the saved revision, and says it was sent", async () => {
    serve({
      [`POST ${base}`]: json(201, SCREEN),
      [`POST ${base}/s1/apply`]: json(200, { pushed: true, applied_at: "2026-12-12T09:14:00Z" }),
      "GET /api/v0/boards/b1": json(200, {}),
      "GET /api/v0/boards": json(200, {}),
      [`GET ${base}`]: json(200, { screens: [] }),
      "GET /api/v0/boards/b1/applied": json(200, {}),
    });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Sent to the board")).toBeTruthy();
    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([`POST ${base}`, `POST ${base}/s1/apply`]);
    expect(writes[1]?.body).toEqual({ revision: 1 });
  });
  it("says the board is offline for pushed false", async () => {
    useDraftStore.getState().openSaved(SCREEN);
    serve({ [`POST ${base}/s1/apply`]: json(200, { pushed: false, applied_at: "2026-12-12T09:14:00Z" }) });
    view(SCREEN);
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Applied; the board is offline")).toBeTruthy();
    expect(calls.filter((c) => c.method !== "GET")).toHaveLength(1);
  });
  it("stops when the save fails and sends no apply", async () => {
    serve({ [`POST ${base}`]: json(409, { error: "name_taken", message: "x" }) });
    view();
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Not saved: the name is taken")).toBeTruthy();
    expect(calls.some((c) => c.path.endsWith("/apply"))).toBe(false);
  });
  it("shows an invalid or stale apply and keeps the draft", async () => {
    useDraftStore.getState().openSaved(SCREEN);
    serve({
      [`POST ${base}/s1/apply`]: json(422, {
        error: "invalid",
        message: "x",
        problems: [{ pointer: "/config/panel", message: "differs" }],
      }),
    });
    view(SCREEN);
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByText("Not applied: 1 problem")).toBeTruthy();
    expect(screen.getByText(/Panel \(\/config\/panel\): differs/)).toBeTruthy();
  });
  it("sends one apply when pressed twice while in flight", async () => {
    useDraftStore.getState().openSaved(SCREEN);
    let release: (r: Response) => void = () => undefined;
    serve({
      [`POST ${base}/s1/apply`]: () =>
        new Promise<Response>((r) => {
          release = r;
        }) as never,
    });
    view(SCREEN);
    const apply = screen.getByRole("button", { name: "Apply" });
    await userEvent.click(apply);
    await userEvent.click(apply);
    expect(calls.filter((c) => c.path.endsWith("/apply"))).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Applying…" })).toBeTruthy();
    await act(async () => release(new Response(JSON.stringify({ pushed: true, applied_at: "2026-12-12T09:14:00Z" }))));
  });
});

describe("apply and the image library (spec 379 AC-2)", () => {
  it("invalidates the board's list of images after an apply succeeds, and not after one that fails", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(client, "invalidateQueries");
    useDraftStore.getState().openSaved(SCREEN);
    serve({ [`POST ${base}/s1/apply`]: json(200, { pushed: true, applied_at: "2026-12-12T09:14:00Z" }) });
    render(
      <QueryClientProvider client={client}>
        <Harness saved={SCREEN} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText("Sent to the board");
    expect(spy).toHaveBeenCalledWith({ queryKey: ["assets", "b1"] });
    spy.mockClear();
    serve({ [`POST ${base}/s1/apply`]: json(422, { error: "invalid", message: "bad", problems: [] }) });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await screen.findByText(/Not applied/);
    expect(spy).not.toHaveBeenCalledWith({ queryKey: ["assets", "b1"] });
  });
});

describe("Apply at the status Applied (spec 382 AC-13)", () => {
  beforeEach(() => useDraftStore.getState().openSaved(SCREEN));
  const apply = () => screen.getByRole("button", { name: "Apply" }) as HTMLButtonElement;

  it("is disabled with no error, as spec 230 has it", () => {
    view(SCREEN, undefined, { applied: true, stopped: 0 });
    expect(screen.getByRole("status").textContent).toBe("Applied");
    expect(apply().disabled).toBe(true);
    expect(screen.getByText("The board shows this screen.")).toBeTruthy();
  });
  it("is enabled with an error, and says why for one widget and for two", () => {
    const one = view(SCREEN, undefined, { applied: true, stopped: 1 });
    expect(apply().disabled).toBe(false);
    expect(
      screen.getByText("The board has this screen and stopped 1 widget. Apply sends the screen again."),
    ).toBeTruthy();
    one.unmount();
    view(SCREEN, undefined, { applied: true, stopped: 2 });
    expect(
      screen.getByText("The board has this screen and stopped 2 widgets. Apply sends the screen again."),
    ).toBeTruthy();
  });
  it("sends exactly one apply of the saved revision when pressed", async () => {
    serve({
      [`POST ${base}/s1/apply`]: json(200, { pushed: true, applied_at: "2026-12-12T09:14:00Z" }),
      "GET /api/v0/boards/b1": json(200, {}),
      "GET /api/v0/boards": json(200, {}),
      [`GET ${base}`]: json(200, { screens: [] }),
      "GET /api/v0/boards/b1/applied": json(200, {}),
    });
    view(SCREEN, undefined, { applied: true, stopped: 1 });
    await userEvent.click(apply());
    expect(await screen.findByText("Sent to the board")).toBeTruthy();
    const writes = calls.filter((c) => c.method !== "GET");
    expect(writes.map((c) => `${c.method} ${c.path}`)).toEqual([`POST ${base}/s1/apply`]);
    expect(writes[0]?.body).toEqual({ revision: 1 });
  });
  it("leaves Saved, not applied as it was, with Apply enabled", () => {
    view(SCREEN, undefined, { applied: false, stopped: 1 });
    expect(screen.getByRole("status").textContent).toBe("Saved, not applied");
    expect(apply().disabled).toBe(false);
    expect(screen.getByText("Saved. The board still shows the screen last applied.")).toBeTruthy();
  });
});
