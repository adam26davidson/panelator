import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset } from "@/shared/api";
import { renderUi } from "@/shared/lib";
import { AssetEntry } from "./AssetEntry";
import { Thumbnail } from "./Thumbnail";

const gif: Asset = {
  id: "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31",
  name: "aurora",
  width: 160,
  height: 80,
  frames: 100,
  delays_ms: [100],
  applied: true,
  created_at: "2026-12-12T09:00:00Z",
};

afterEach(() => vi.unstubAllGlobals());

describe("Thumbnail", () => {
  it("asks for the first frame at the thumbnail's size and draws it", async () => {
    const fetchMock = vi.fn(async () => new Response(new Uint8Array(96 * 48 * 3)));
    vi.stubGlobal("fetch", fetchMock);
    const { container } = render(<Thumbnail board="b1" asset={gif} />);
    await waitFor(() => expect(container.querySelector("[data-thumb=image]")).not.toBeNull());
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toBe(
      `/api/v0/boards/b1/assets/${gif.id}/frames?width=96&height=48&fit=stretch&still=true`,
    );
    expect(container.querySelector("[aria-hidden=true]")).not.toBeNull();
  });
  it("is a placeholder when the request fails or the body's length is wrong", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    const a = render(<Thumbnail board="b1" asset={gif} />);
    await waitFor(() => expect(a.container.querySelector("[data-thumb=failed]")).not.toBeNull());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array(5))),
    );
    const b = render(<Thumbnail board="b1" asset={gif} />);
    await waitFor(() => expect(b.container.querySelector("[data-thumb=failed]")).not.toBeNull());
  });
  it("has at most two requests in flight", async () => {
    let inFlight = 0;
    let peak = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setTimeout(r, 10));
        inFlight--;
        return new Response(new Uint8Array(96 * 48 * 3));
      }),
    );
    const { container } = render(
      <>
        {[1, 2, 3, 4, 5].map((i) => (
          <Thumbnail key={i} board="b1" asset={{ ...gif, id: `${i}${gif.id.slice(1)}` }} />
        ))}
      </>,
    );
    await waitFor(() => expect(container.querySelectorAll("[data-thumb=image]")).toHaveLength(5));
    expect(peak).toBe(2);
  });
});

describe("AssetEntry", () => {
  it("shows the name, facts, day, the on-board mark and the action", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(new Uint8Array(1))),
    );
    renderUi(
      <ul>
        <AssetEntry board="b1" asset={gif} action={<button type="button">Delete aurora</button>} />
      </ul>,
    );
    expect(await screen.findByText("aurora")).toBeTruthy();
    expect(screen.getByText("160 × 80 px · 100 frames, 10.0 s")).toBeTruthy();
    expect(screen.getByText(/^Uploaded /)).toBeTruthy();
    expect(screen.getByText("On the board now")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete aurora" })).toBeTruthy();
  });
});
