import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset, AssetList } from "@/shared/api";
import { renderUi } from "@/shared/lib";
import { AssetLibrary } from "./AssetLibrary";

const asset = (id: string, name: string, extra: Partial<Asset> = {}): Asset => ({
  id,
  name,
  width: 64,
  height: 32,
  frames: 1,
  delays_ms: [],
  applied: false,
  created_at: "2026-12-12T09:00:00Z",
  ...extra,
});
const A = asset("0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31", "aurora", { frames: 100, delays_ms: [100], applied: true });
const B = asset("5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55", "family-photo");
const LIST: AssetList = {
  assets: [A, B],
  budget: { used_bytes: 1400000, board_bytes: 3500000, asset_bytes: 3000000 },
};

type Route = (method: string, url: string) => Response | undefined;
function stub(routes: Route, requests: string[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      requests.push(`${method} ${url}`);
      if (url.includes("/frames")) return new Response(new Uint8Array(64 * 32 * 3));
      return routes(method, url) ?? new Response("{}", { status: 404 });
    }),
  );
  return requests;
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const err = (status: number, error: string, message: string) => json({ error, message }, status);

afterEach(() => vi.unstubAllGlobals());

describe("the library (AC-2, AC-3)", () => {
  it("shows the budget as text and the list in order, with the mark for the image on the board", async () => {
    stub((m) => (m === "GET" ? json(LIST) : undefined));
    renderUi(<AssetLibrary board="b1" />);
    expect(await screen.findByText("2 images")).toBeTruthy();
    const meter = screen.getByRole("meter");
    expect(meter.getAttribute("aria-valuetext")).toBe("1.4 MB used, 2.1 MB free, of 3.5 MB");
    expect(screen.getByText("1.4 MB")).toBeTruthy();
    expect(screen.getByText("2.1 MB")).toBeTruthy();
    expect(screen.getByText(/One image may take at most 3 MB there/)).toBeTruthy();
    const names = screen.getAllByText(/^(aurora|family-photo)$/).map((n) => n.textContent);
    expect(names).toEqual(["aurora", "family-photo"]);
    expect(screen.getAllByText("On the board now")).toHaveLength(1);
    expect(screen.getByText("64 × 32 px · 100 frames, 10.0 s")).toBeTruthy();
    expect(screen.getByText("64 × 32 px · Still")).toBeTruthy();
  });

  it("never shows free below 0", async () => {
    stub(() => json({ ...LIST, budget: { ...LIST.budget, used_bytes: 4000000 } }));
    renderUi(<AssetLibrary board="b1" />);
    expect(await screen.findByText("0 kB")).toBeTruthy();
  });

  it("says what an image is for when the list is empty, and offers the upload there", async () => {
    stub(() => json({ ...LIST, assets: [] }));
    renderUi(<AssetLibrary board="b1" />);
    expect(await screen.findByText("No images on this board yet")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Upload images" })).toHaveLength(1);
  });

  it("is loading with the upload disabled, then failed with the backend's message and a reload", async () => {
    stub(() => err(502, "unreachable", "bad gateway"));
    renderUi(<AssetLibrary board="b1" />);
    expect(await screen.findByText("The images could not be loaded")).toBeTruthy();
    expect(screen.getByText(/bad gateway/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Load again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Upload images" })).toBeNull();
  });

  it("shows the loading state with the upload disabled", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise(() => undefined)),
    );
    renderUi(<AssetLibrary board="b1" />);
    expect(await screen.findByText("Loading images…")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Upload images" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("has Choose in place of Delete in the chooser", async () => {
    stub(() => json(LIST));
    const onChoose = vi.fn();
    renderUi(<AssetLibrary board="b1" onChoose={onChoose} />);
    await userEvent.setup().click(await screen.findByRole("button", { name: "Choose family-photo" }));
    expect(onChoose).toHaveBeenCalledWith(B);
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });
});

describe("delete (AC-7)", () => {
  it("asks first, deletes on confirm, moves focus to the heading and says so", async () => {
    let list = LIST;
    const reqs = stub((m, u) => {
      if (m === "DELETE") {
        list = { ...LIST, assets: [A] };
        return new Response(null, { status: 204 });
      }
      return u.endsWith("/assets") ? json(list) : undefined;
    });
    renderUi(<AssetLibrary board="b1" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete family-photo" }));
    expect(screen.getByText("A saved screen that names this image will show nothing in its place.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Delete image" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("family-photo was deleted."));
    expect(reqs).toContain(`DELETE /api/v0/boards/b1/assets/${B.id}`);
    expect(screen.getByText("1 image")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.id).toBe("images-heading"));
  });

  it("returns focus to the Delete that opened the dialog on Cancel", async () => {
    stub(() => json(LIST));
    renderUi(<AssetLibrary board="b1" />);
    const user = userEvent.setup();
    const del = await screen.findByRole("button", { name: "Delete aurora" });
    await user.click(del);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(del);
  });

  it("removes the image on not_found too", async () => {
    let gone = false;
    stub((m) => {
      if (m === "DELETE") {
        gone = true;
        return err(404, "not_found", "gone");
      }
      return json(gone ? { ...LIST, assets: [B] } : LIST);
    });
    renderUi(<AssetLibrary board="b1" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete aurora" }));
    await user.click(screen.getByRole("button", { name: "Delete image" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete aurora" })).toBeNull());
  });

  it("removes nothing on in_use, reads the list again and says what to do first", async () => {
    const reqs = stub((m) => (m === "DELETE" ? err(409, "in_use", "applied") : json(LIST)));
    renderUi(<AssetLibrary board="b1" />);
    const user = userEvent.setup();
    const del = await screen.findByRole("button", { name: "Delete aurora" });
    await user.click(del);
    await user.click(screen.getByRole("button", { name: "Delete image" }));
    expect(await screen.findByText("aurora was not deleted")).toBeTruthy();
    expect(screen.getByText(/It is on the board's screen now\. Apply a screen without it first/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete aurora" })).toBeTruthy();
    await waitFor(() => expect(reqs.filter((r) => r === "GET /api/v0/boards/b1/assets").length).toBe(2));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete aurora" }));
  });

  it("shows the backend's message for any other failure and keeps the image", async () => {
    stub((m) => (m === "DELETE" ? err(500, "internal", "disk on fire") : json(LIST)));
    renderUi(<AssetLibrary board="b1" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Delete aurora" }));
    await user.click(screen.getByRole("button", { name: "Delete image" }));
    expect(await screen.findByText("disk on fire")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete aurora" })).toBeTruthy();
  });
});
