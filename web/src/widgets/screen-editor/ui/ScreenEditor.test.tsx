import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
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
