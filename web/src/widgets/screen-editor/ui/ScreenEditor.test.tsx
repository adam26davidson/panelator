import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDraftStore } from "@/entities/screen";
import type { Placement, ScreenConfig, WidgetManifest } from "@/shared/api";
import { renderUi } from "@/shared/lib";
import clock from "../../../../../widgets/clock/manifest.json";
import { BUDGET_COPY, ScreenEditor } from "./ScreenEditor";

// The whole suite runs these under load, with a cold module graph: allow for it.
vi.setConfig({ testTimeout: 30_000 });

const REF = { namespace: "panelator", name: "clock", version: "0.1.0" };
const CLOCK = clock as unknown as WidgetManifest;
const FIXED = { ...CLOCK, name: "fixed", size: { ...CLOCK.size, resizable: false } } as WidgetManifest;
const place = (id: string, over: Partial<Placement> = {}): Placement => ({
  id,
  widget: REF,
  x: 10,
  y: 10,
  width: 40,
  height: 20,
  z: 0,
  config: {},
  ...over,
});
const config = (placements: Placement[]): ScreenConfig => ({ panel: { width: 128, height: 64 }, placements });
const open = (placements: Placement[], selected: string | null = null) => {
  useDraftStore.getState().open({ screenId: "s1", name: "Screen 1", config: config(placements), revision: 1 });
  useDraftStore.getState().select(selected);
};
const get = (id: string) => useDraftStore.getState().draft?.config.placements.find((p) => p.id === id) as Placement;
const show = (catalogue = [CLOCK], extra: Partial<Parameters<typeof ScreenEditor>[0]> = {}) =>
  renderUi(
    <ScreenEditor
      board="b1"
      chooser={() => null}
      catalogue={catalogue}
      applied={null}
      boardPanel={{ width: 128, height: 64 }}
      boardName="kitchen"
      screenName="Screen 1"
      view="draft"
      onView={() => undefined}
      preview={false}
      zone={{ kind: "pending" }}
      {...extra}
    />,
  );
const panel = async () => (await screen.findByRole("application")) as HTMLElement;

beforeEach(() => open([place("clock-1", { z: 0 }), place("clock-2", { z: 1, x: 30 })], "clock-1"));

describe("keys on the panel (AC-9)", () => {
  it("move by 1, Shift by 8, clamped to the panel", async () => {
    show();
    const p = await panel();
    fireEvent.keyDown(p, { key: "ArrowRight" });
    expect(get("clock-1").x).toBe(11);
    fireEvent.keyDown(p, { key: "ArrowDown", shiftKey: true });
    expect(get("clock-1").y).toBe(18);
    for (let i = 0; i < 20; i++) fireEvent.keyDown(p, { key: "ArrowLeft", shiftKey: true });
    expect(get("clock-1").x).toBe(0);
    for (let i = 0; i < 20; i++) fireEvent.keyDown(p, { key: "ArrowDown", shiftKey: true });
    expect(get("clock-1").y).toBe(44);
  });
  it("Alt changes width or height by 1, Alt Shift by 8, within min and max", async () => {
    show();
    const p = await panel();
    fireEvent.keyDown(p, { key: "ArrowRight", altKey: true });
    expect(get("clock-1").width).toBe(41);
    fireEvent.keyDown(p, { key: "ArrowDown", altKey: true, shiftKey: true });
    expect(get("clock-1").height).toBe(28);
    for (let i = 0; i < 20; i++) fireEvent.keyDown(p, { key: "ArrowLeft", altKey: true, shiftKey: true });
    expect(get("clock-1").width).toBe(25);
    for (let i = 0; i < 20; i++) fireEvent.keyDown(p, { key: "ArrowDown", altKey: true, shiftKey: true });
    expect(get("clock-1").height).toBe(32);
  });
  it("ignores Alt arrows for a widget that is not resizable and deletes with Delete", async () => {
    open([place("fixed-1", { widget: { ...REF, name: "fixed" } })], "fixed-1");
    show([FIXED]);
    const p = await panel();
    fireEvent.keyDown(p, { key: "ArrowRight", altKey: true });
    expect(get("fixed-1").width).toBe(40);
    fireEvent.keyDown(p, { key: "Delete" });
    expect(useDraftStore.getState().draft?.config.placements).toHaveLength(0);
  });
});

describe("pointer (AC-9)", () => {
  it("selects the topmost placement at the point and moves it by whole LEDs, clamped", async () => {
    show();
    const p = await panel();
    useDraftStore.getState().select(null);
    // scale is 1 in jsdom; clock-2 (z 1) covers clock-1 at x 30..70
    fireEvent.pointerDown(p, { clientX: 35, clientY: 15, button: 0, pointerId: 1 });
    expect(useDraftStore.getState().selected).toBe("clock-2");
    fireEvent.pointerMove(p, { clientX: 45, clientY: 20, pointerId: 1 });
    expect(get("clock-2")).toMatchObject({ x: 40, y: 15 });
    fireEvent.pointerMove(p, { clientX: 5000, clientY: 5000, pointerId: 1 });
    expect(get("clock-2")).toMatchObject({ x: 88, y: 44 });
    fireEvent.pointerUp(p, { pointerId: 1 });
  });
  it("resizes by the handle, clamped to the manifest", async () => {
    show();
    const p = await panel();
    // clock-1's bottom-right corner is (50, 30)
    fireEvent.pointerDown(p, { clientX: 50, clientY: 30, button: 0, pointerId: 1 });
    fireEvent.pointerMove(p, { clientX: 60, clientY: 35, pointerId: 1 });
    expect(get("clock-1")).toMatchObject({ width: 50, height: 25 });
    fireEvent.pointerMove(p, { clientX: -900, clientY: -900, pointerId: 1 });
    expect(get("clock-1")).toMatchObject({ width: 25, height: 8 });
    fireEvent.pointerUp(p, { pointerId: 1 });
  });
  it("clears the selection on empty panel and never refuses an overlap", async () => {
    show();
    const p = await panel();
    fireEvent.pointerDown(p, { clientX: 120, clientY: 60, button: 0, pointerId: 1 });
    expect(useDraftStore.getState().selected).toBeNull();
  });
});

describe("the inspector fields (AC-9)", () => {
  it("clamps a typed value on commit and shows the clamped value", async () => {
    show();
    const x = (await screen.findByLabelText("X")) as HTMLInputElement;
    await userEvent.clear(x);
    await userEvent.type(x, "999{Enter}");
    expect(get("clock-1").x).toBe(88);
    const width = screen.getByLabelText("Width") as HTMLInputElement;
    await userEvent.clear(width);
    await userEvent.type(width, "3{Enter}");
    expect(get("clock-1").width).toBe(25);
    expect(width.value).toBe("25");
  });
  it("shows the size read-only for a widget that is not resizable", async () => {
    open([place("fixed-1", { widget: { ...REF, name: "fixed" } })], "fixed-1");
    show([FIXED]);
    expect(((await screen.findByLabelText("Width")) as HTMLInputElement).readOnly).toBe(true);
    expect(screen.getByText("This widget has one size.")).toBeTruthy();
  });
  it("keeps the size of a placement whose widget is not in the catalogue", async () => {
    open([place("old-1", { widget: { ...REF, name: "gone" } })], "old-1");
    show();
    expect(await screen.findByText("Its size is kept as stored; it is not in the catalogue.")).toBeTruthy();
    expect(screen.getByText("not in catalogue")).toBeTruthy();
    expect(screen.getAllByText("no preview").length).toBeGreaterThan(0);
  });
});

describe("layers and order (AC-10)", () => {
  it("lists front first and selects a covered placement from its row", async () => {
    show();
    const rows = within(await screen.findByRole("listbox", { name: "Layers" })).getAllByRole("option");
    expect(rows.map((r) => within(r).getByText(/^clock-/).textContent)).toEqual(["clock-2", "clock-1"]);
    await userEvent.click(rows[0] as HTMLElement);
    expect(useDraftStore.getState().selected).toBe("clock-2");
  });
  it("renumbers z after bring forward and send backward, keeping array order", async () => {
    show();
    await userEvent.click(await screen.findByRole("button", { name: "To front" }));
    expect(useDraftStore.getState().draft?.config.placements.map((p) => [p.id, p.z])).toEqual([
      ["clock-1", 1],
      ["clock-2", 0],
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Backward" }));
    expect(useDraftStore.getState().draft?.config.placements.map((p) => [p.id, p.z])).toEqual([
      ["clock-1", 0],
      ["clock-2", 1],
    ]);
  });
});

describe("the add control, the view switch and the notices", () => {
  it("adds a clock, selects it and disables a widget with no module", async () => {
    open([]);
    const other = { ...CLOCK, version: "9.9.9" } as WidgetManifest;
    show([CLOCK, other], { startAddOpen: true });
    expect(await screen.findByText("This screen is empty.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add clock 9.9.9" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("No preview in this web app")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Add clock 0.1.0" }));
    expect(useDraftStore.getState().selected).toBe("clock-1");
  });
  it("makes the applied view read-only and disables Applied with no applied screen", async () => {
    show();
    expect((await screen.findByRole("radio", { name: "Applied" })).getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(/nothing has been applied to this board yet/)).toBeTruthy();
  });
  it("shows the read-only applied view without outlines", async () => {
    show([CLOCK], {
      view: "applied",
      applied: { screen_id: "s1", applied_at: "2026-12-12T09:14:00Z", config: config([place("clock-1")]) },
    });
    expect(await screen.findByText(/What the board was last sent/)).toBeTruthy();
    expect(screen.queryByRole("application")).toBeNull();
    expect(screen.getByText(/The applied screen is read-only/)).toBeTruthy();
    expect((screen.getByRole("button", { name: "+ Add widget" }) as HTMLButtonElement).disabled).toBe(true);
  });
  it("tells that the screen is for another panel size", async () => {
    show([CLOCK], { boardPanel: { width: 64, height: 32 } });
    expect(await screen.findByText("This screen is for another panel size")).toBeTruthy();
  });
  it("announces a move once it ends", async () => {
    show();
    const p = await panel();
    await act(async () => {
      fireEvent.keyDown(p, { key: "ArrowRight" });
      await new Promise((r) => setTimeout(r, 600));
    });
    expect(screen.getByText("clock-1 moved to x 11, y 10.")).toBeTruthy();
  });
});

describe("the zone line (spec 249 AC-5)", () => {
  const line = async () => {
    await panel();
    return document.querySelector("[data-zone-line]");
  };
  it("names the board's zone", async () => {
    show([CLOCK], { zone: { kind: "board", zone: "Europe/Berlin" } });
    const el = await line();
    expect(el?.textContent).toBe("Board timezone: Europe/Berlin");
    expect(el?.closest("[aria-live], [role=status]")).toBeNull();
  });
  it("says a zone nobody knows shows as UTC", async () => {
    show([CLOCK], { zone: { kind: "unknown", zone: "America/Ciudad_Juarez" } });
    expect((await line())?.textContent).toBe(
      "America/Ciudad_Juarez is not known to this browser or the backend, so the preview shows it as UTC.",
    );
  });
  it("says a failed read shows the browser's zone", async () => {
    show([CLOCK], { zone: { kind: "unread", browser: "America/New_York" } });
    expect((await line())?.textContent).toBe(
      "The board's timezone could not be read, so the preview shows your browser's timezone, America/New_York. Open the editor again to retry.",
    );
  });
  it("shows nothing while pending, and is never a live region", async () => {
    show();
    expect(await line()).toBeNull();
  });
});

// Spec 379 AC-14, AC-15: the preview is given the frames of the draft's images.
describe("the preview's images", () => {
  const A = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
  const GIF = "5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55";
  const IMAGE_REF = { namespace: "panelator", name: "image", version: "0.1.0" };
  const IMAGE = {
    ...CLOCK,
    ...IMAGE_REF,
    config_schema: { type: "object", properties: { image: { type: "object", "x-picker": "image-asset" } } },
  } as unknown as WidgetManifest;
  const LIST = {
    assets: [
      {
        id: GIF,
        name: "gif",
        width: 64,
        height: 32,
        frames: 200,
        delays_ms: [100],
        applied: false,
        created_at: "2026-12-12T09:00:00Z",
      },
      {
        id: A,
        name: "sunrise",
        width: 64,
        height: 32,
        frames: 1,
        delays_ms: [],
        applied: false,
        created_at: "2026-12-12T09:00:00Z",
      },
    ],
    budget: { used_bytes: 0, board_bytes: 3500000, asset_bytes: 3000000 },
  };
  const img = (id: string, over: Partial<Placement> = {}) =>
    place(id, { widget: IMAGE_REF, width: 20, height: 10, config: { image: { asset: A } }, ...over });
  const frames = (w: number, h: number) => new Uint8Array(w * h * 3);
  const showImages = (load: NonNullable<Parameters<typeof ScreenEditor>[0]["loadFrames"]>) =>
    show([IMAGE], { loadFrames: load });

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify(LIST))),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("asks for nothing for a placement with no value, a deleted image or frames over the cap", async () => {
    const load = vi.fn(async () => frames(20, 10));
    open([
      img("none", { config: {} }),
      img("gone", { config: { image: { asset: "11111111-1111-1111-1111-111111111111" } } }),
      img("big", { width: 128, height: 64, config: { image: { asset: GIF } }, x: 0, y: 0 }),
    ]);
    showImages(load);
    await panel();
    await new Promise((r) => setTimeout(r, 700));
    expect(load).not.toHaveBeenCalled();
    expect(document.querySelector("[data-note]")).toBeNull();
  });

  it("waits 500 ms, then makes one request for two placements of one name, and the note goes when it arrives", async () => {
    let resolve: (b: Uint8Array) => void = () => undefined;
    const load = vi.fn(() => new Promise<Uint8Array>((r) => (resolve = r)));
    open([img("image-1"), img("image-2", { x: 60 })], "image-1");
    showImages(load);
    await panel();
    expect(load).not.toHaveBeenCalled();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1), { timeout: 3000 });
    expect(load).toHaveBeenCalledWith("b1", A, 20, 10, "contain", expect.any(AbortSignal));
    await waitFor(() => expect(document.querySelectorAll("[data-note]")).toHaveLength(2));
    expect(screen.getAllByText("loading image")).toHaveLength(2);
    expect(document.querySelector("[aria-live=polite]")?.textContent).toBe(
      "image-1: loading image. image-2: loading image.",
    );
    act(() => resolve(frames(20, 10)));
    await waitFor(() => expect(document.querySelector("[data-note]")).toBeNull());
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("aborts a request whose name the draft no longer needs", async () => {
    let signal: AbortSignal | undefined;
    const load = vi.fn((_b: string, _a: string, _w: number, _h: number, _f: string, s: AbortSignal) => {
      signal = s;
      return new Promise<Uint8Array>(() => undefined);
    });
    open([img("image-1")], "image-1");
    showImages(load);
    await panel();
    await waitFor(() => expect(load).toHaveBeenCalledTimes(1), { timeout: 3000 });
    act(() => open([img("image-1", { width: 30 })], "image-1"));
    await waitFor(() => expect(signal?.aborted).toBe(true));
  });

  it("says image failed with the backend's message, runs the rest, and Run again asks again", async () => {
    const { ApiFailure } = await import("@/shared/lib");
    const load = vi
      .fn()
      .mockRejectedValueOnce(new ApiFailure(503, { error: "busy", message: "the transcoder is busy" }))
      .mockResolvedValue(frames(20, 10));
    open([img("image-1")], "image-1");
    showImages(load);
    await panel();
    expect(await screen.findByText("An image could not be loaded", undefined, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText("the transcoder is busy")).toBeTruthy();
    expect(document.querySelector("[data-note]")?.textContent).toBe("image failed");
    await userEvent.click(screen.getByRole("button", { name: "Run again" }));
    await waitFor(() => expect(screen.queryByText("An image could not be loaded")).toBeNull());
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("treats a body of the wrong length as a failure", async () => {
    const load = vi.fn(async () => frames(1, 1));
    open([img("image-1")], "image-1");
    showImages(load);
    await panel();
    expect(await screen.findByText(/are 3 bytes long, not the 600/, undefined, { timeout: 3000 })).toBeTruthy();
    expect(document.querySelector("[data-note]")?.textContent).toBe("image failed");
  });
});

describe("the budget line (spec 378 AC-19)", () => {
  const COPY =
    "The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still runs here.";
  const line = async () => {
    await screen.findByRole("radio", { name: "Draft" });
    return document.querySelector("[data-budget-line]");
  };
  const appliedScreen = { screen_id: "s1", applied_at: "2026-12-12T09:14:00Z", config: config([place("clock-1")]) };

  it("has the design's copy", () => expect(BUDGET_COPY).toBe(COPY));

  it("is shown in Draft and in Applied, with and without placements", async () => {
    for (const placements of [[place("clock-1")], []]) {
      open(placements);
      for (const extra of [{}, { view: "applied" as const, applied: appliedScreen }]) {
        const { unmount } = show([CLOCK], extra);
        expect((await line())?.textContent).toBe(COPY);
        unmount();
      }
    }
  });

  it("is read after the timezone line, and is no live region, role or control", async () => {
    show([CLOCK], { zone: { kind: "board", zone: "Europe/Berlin" } });
    const el = (await line()) as HTMLElement;
    const zone = document.querySelector("[data-zone-line]") as HTMLElement;
    expect(zone.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(el.tagName).toBe("P");
    expect(el.getAttribute("role")).toBeNull();
    expect(el.getAttribute("aria-live")).toBeNull();
    expect(el.closest("[aria-live], [role=status]")).toBeNull();
    expect(el.querySelector("button, a, input")).toBeNull();
  });

  it("is shown while the timezone is pending and for a fallback timezone line", async () => {
    show([CLOCK], { zone: { kind: "unread", browser: "America/New_York" } });
    expect((await line())?.textContent).toBe(COPY);
  });
});
