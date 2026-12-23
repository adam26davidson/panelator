import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApiFailure } from "@/shared/lib";
import { useAssetUpload } from "../model/useAssetUpload";
import { UploadActivity, UploadControl } from "./Upload";

const mocks = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/entities/asset", async (orig) => ({
  ...(await orig<typeof import("@/entities/asset")>()),
  uploadAsset: mocks.upload,
}));

function Harness() {
  const upload = useAssetUpload("b1");
  return (
    <>
      <UploadControl upload={upload} variant="primary" />
      <UploadActivity upload={upload} />
    </>
  );
}

const png = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: "image/png" });

function mount() {
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>,
  );
  const input = view.container.querySelector("input[type=file]") as HTMLInputElement;
  return { input, client };
}

const fail = (status: number, code: string, message = "m") => new ApiFailure(status, { error: code, message });

beforeEach(() => mocks.upload.mockReset());

describe("the upload", () => {
  it("accepts png, jpeg and gif, several files", () => {
    const { input } = mount();
    expect(input.accept).toBe("image/png,image/jpeg,image/gif");
    expect(input.multiple).toBe(true);
  });

  it("sends one file at a time, in order, with the name, the file as body, and says it was uploaded", async () => {
    mocks.upload.mockResolvedValue({});
    const { input, client } = mount();
    const spy = vi.spyOn(client, "invalidateQueries");
    await userEvent.setup().upload(input, [png("holiday.lights.png"), png("b.png")]);
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("b was uploaded."));
    expect(mocks.upload.mock.calls.map((c) => [c[0], c[1]])).toEqual([
      ["b1", "holiday.lights"],
      ["b1", "b"],
    ]);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["assets", "b1"] });
  });

  it("shows progress in bytes, then that the image is being checked, and cancels", async () => {
    let progress: (s: number, t: number) => void = () => undefined;
    let signal: AbortSignal | undefined;
    mocks.upload.mockImplementation(
      (_b: string, _n: string, _f: File, o: { onProgress: typeof progress; signal: AbortSignal }) =>
        new Promise((_, reject) => {
          progress = o.onProgress;
          signal = o.signal;
          o.signal.addEventListener("abort", () => reject(fail(0, "unreachable")));
        }),
    );
    const { input } = mount();
    const user = userEvent.setup();
    await user.upload(input, [png("a.png", 2000000), png("b.png", 1800000)]);
    const bar = await screen.findByRole("progressbar", { name: "Uploading a.png" });
    act(() => progress(1000000, 2000000));
    expect(bar.getAttribute("aria-valuenow")).toBe("1000000");
    expect(bar.getAttribute("aria-valuetext")).toBe("1 MB of 2 MB sent");
    expect(screen.getByText(/Waiting · 1.8 MB/)).toBeTruthy();
    act(() => progress(2000000, 2000000));
    expect(screen.getAllByText("All 2 MB sent. Checking the image…").length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: "Cancel 2 uploads" }));
    expect(signal?.aborted).toBe(true);
    await waitFor(() => expect(screen.queryByRole("progressbar")).toBeNull());
    expect(screen.getByRole("status").textContent).toBe("Upload cancelled. 2 files were not uploaded.");
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("refuses a file of another type or over 10 MB before sending it", async () => {
    mocks.upload.mockResolvedValue({});
    const { input } = mount();
    const user = userEvent.setup({ applyAccept: false });
    await user.upload(input, [
      new File(["x"], "notes.txt", { type: "text/plain" }),
      png("huge.png", 10485761),
      png("ok.png"),
    ]);
    expect(await screen.findByText("notes.txt was not uploaded")).toBeTruthy();
    expect(screen.getByText("It is not a PNG, JPEG or GIF, so it was not sent.")).toBeTruthy();
    expect(screen.getByText("It is 10.5 MB. An image can be at most 10 MB, so it was not sent.")).toBeTruthy();
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1));
    expect(mocks.upload.mock.calls[0]?.[1]).toBe("ok");
  });

  const rows: [string, ApiFailure, RegExp][] = [
    ["413", fail(413, "bad_request"), /It is over 10 MB/],
    ["415", fail(415, "bad_request"), /It is not a PNG, JPEG or GIF\.$/],
    ["invalid", fail(400, "invalid", "image is 9000 pixels wide"), /image is 9000 pixels wide/],
    ["busy", fail(503, "busy"), /The server is busy/],
    ["unreachable", fail(0, "unreachable"), /did not reach the server/],
  ];
  it.each(rows)("shows the message of %s and sends the next file", async (_n, failure, text) => {
    mocks.upload.mockRejectedValueOnce(failure).mockResolvedValue({});
    const { input } = mount();
    await userEvent.setup().upload(input, [png("a.png"), png("b.png")]);
    expect(await screen.findByText("a.png was not uploaded")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toMatch(text);
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(2));
  });

  const stops: [string, string, RegExp][] = [
    ["library_full", "library_full", /library is full\. Delete an image first/],
    ["unavailable", "unavailable", /stores no images/],
    ["not_found", "not_found", /no longer in your account/],
    ["unauthenticated", "unauthenticated", /signed out|sign in/i],
  ];
  it.each(stops)("stops after %s and says how many files were left", async (_n, code, text) => {
    mocks.upload.mockRejectedValueOnce(fail(code === "library_full" ? 409 : 400, code)).mockResolvedValue({});
    const { input } = mount();
    await userEvent.setup().upload(input, [png("a.png"), png("garden.png"), png("lake.png")]);
    expect(await screen.findByText("a.png was not uploaded")).toBeTruthy();
    expect(
      screen
        .getAllByRole("alert")
        .map((a) => a.textContent)
        .join(" "),
    ).toMatch(text);
    expect(screen.getByText("2 files after it were not sent: garden.png, lake.png.")).toBeTruthy();
    expect(mocks.upload).toHaveBeenCalledTimes(1);
  });

  it("dismisses a message", async () => {
    mocks.upload.mockRejectedValueOnce(fail(503, "busy"));
    const { input } = mount();
    const user = userEvent.setup();
    await user.upload(input, [png("a.png")]);
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});
