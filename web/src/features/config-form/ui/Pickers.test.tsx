import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Asset, AssetList } from "@/shared/api";
import type { Schema } from "../model/checks";
import { ConfigEditor } from "./ConfigEditor";
import type { PickerContext } from "./ConfigForm";

vi.setConfig({ testTimeout: 30_000 });

const A = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
const B = "5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55";
const asset = (id: string, name: string, frames = 1): Asset => ({
  id,
  name,
  width: 64,
  height: 32,
  frames,
  delays_ms: frames > 1 ? [100] : [],
  applied: false,
  created_at: "2026-12-12T09:00:00Z",
});
const LIST: AssetList = {
  assets: [asset(A, "aurora", 150), asset(B, "sunrise")],
  budget: { used_bytes: 0, board_bytes: 3500000, asset_bytes: 3000000 },
};

afterEach(() => vi.unstubAllGlobals());

const SCHEMA: Schema = {
  type: "object",
  properties: {
    image: { type: "object", title: "Image", "x-picker": "image-asset" },
    font: { type: "integer", title: "Font", "x-picker": "font", default: 1 },
    color: { type: "string", title: "Colour", "x-picker": "color", default: "#ffffff" },
    stop: { type: "object", title: "Stop", "x-picker": "transit-stop" },
  },
};

function Harness({
  start = {},
  abi = "0.2",
  schema = SCHEMA,
  totals = { bytes: 0, names: 0 },
  width = 64,
  height = 32,
  spy,
  list = LIST,
}: {
  start?: Record<string, unknown>;
  abi?: string;
  schema?: Schema;
  totals?: { bytes: number; names: number };
  width?: number;
  height?: number;
  spy?: (c: unknown) => void;
  list?: AssetList | Response;
}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/frames")) return new Response(new Uint8Array(64 * 32 * 3));
      return list instanceof Response ? list.clone() : new Response(JSON.stringify(list));
    }),
  );
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const [config, setConfig] = useState(start);
  const pickers: PickerContext = {
    abi,
    image: {
      board: "b1",
      boardName: "kitchen",
      placement: "image-1",
      width,
      height,
      totals,
      chooser: (onChoose) => (
        <div>
          <button type="button" onClick={() => onChoose(LIST.assets[1] as Asset)}>
            Choose sunrise
          </button>
        </div>
      ),
    },
  };
  return (
    <QueryClientProvider client={client}>
      <ConfigEditor
        schema={schema}
        config={config}
        pickers={pickers}
        onChange={(c) => {
          spy?.(c);
          setConfig(c);
        }}
      />
      <output data-testid="config">{JSON.stringify(config)}</output>
    </QueryClientProvider>
  );
}
const written = () => JSON.parse(screen.getByTestId("config").textContent ?? "{}") as Record<string, unknown>;
const group = (name: string) => screen.getByRole("group", { name });

describe("which property gets a picker (AC-8)", () => {
  it("gives the three pickers their fields and lists any other x-picker as edited as JSON", () => {
    render(<Harness />);
    expect(within(group("Image")).getByRole("button", { name: "Choose image" })).toBeTruthy();
    expect(within(group("Font")).getAllByRole("radio")).toHaveLength(4);
    expect(within(group("Colour")).getByRole("button", { name: "White" })).toBeTruthy();
    expect(screen.getByText("Stop")).toBeTruthy();
    expect(screen.getByText("Edited as JSON")).toBeTruthy();
  });
  it("lists a picker with another type as edited as JSON", () => {
    render(
      <Harness schema={{ type: "object", properties: { f: { type: "string", title: "F", "x-picker": "font" } } }} />,
    );
    expect(screen.getByText("Edited as JSON")).toBeTruthy();
  });
});

describe("the font field (AC-10)", () => {
  it("offers the fonts of the abi, each with its name and cell height, and writes the id", async () => {
    render(<Harness abi="0.1" />);
    const radios = within(group("Font")).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(screen.getByText("Spleen 8×16")).toBeTruthy();
    expect(screen.getByText("16 px tall")).toBeTruthy();
    await userEvent.click(radios[1] as HTMLElement);
    expect(written().font).toBe(2);
    expect(within(group("Font")).getByRole("button", { name: "Use default for Font" })).toBeTruthy();
  });
  it("narrows to the enum", () => {
    const schema: Schema = {
      type: "object",
      properties: { font: { type: "integer", "x-picker": "font", enum: [2, 4] } },
    };
    render(<Harness schema={schema} />);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByText("Unscii-8")).toBeTruthy();
  });
  it("shows a value that is not offered as Font <id>, not available, until another is chosen", async () => {
    render(<Harness abi="0.1" start={{ font: 3 }} />);
    expect(screen.getByText("Font 3")).toBeTruthy();
    expect(screen.getByText("not available")).toBeTruthy();
    expect(screen.getByText("Font 3 is not available to this widget. Choose another.")).toBeTruthy();
    await userEvent.click(screen.getAllByRole("radio")[2] as HTMLElement);
    expect(screen.queryByText("Font 3")).toBeNull();
    expect(written().font).toBe(2);
  });
});

describe("the colour field (AC-11)", () => {
  it("writes a preset as lower-case #rrggbb", async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole("button", { name: "Orange" }));
    expect(written().color).toBe("#ff8000");
    expect(screen.getByRole("button", { name: "Orange" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getAllByRole("button", { name: /^(White|Red|Orange|Yellow|Green|Cyan|Blue|Magenta)$/ })).toHaveLength(
      8,
    );
  });
  it("takes six hex digits in either case, with or without #, and keeps what was typed", async () => {
    render(<Harness />);
    const hex = screen.getByLabelText("Hex") as HTMLInputElement;
    await userEvent.clear(hex);
    await userEvent.type(hex, "3FA9F5");
    expect(written().color).toBe("#3fa9f5");
    expect(hex.value).toBe("3FA9F5");
    await userEvent.clear(hex);
    await userEvent.type(hex, "#00FF00");
    expect(written().color).toBe("#00ff00");
  });
  it("shows a message for text that is not a colour and leaves the config as it was", async () => {
    render(<Harness start={{ color: "#ff8000" }} />);
    const hex = screen.getByLabelText("Hex");
    await userEvent.clear(hex);
    await userEvent.type(hex, "ff80");
    expect(screen.getByText(/Type six hex digits/)).toBeTruthy();
    expect(hex.getAttribute("aria-invalid")).toBe("true");
    expect(written().color).toBe("#ff8000");
  });
  it("writes the browser's colour input and shows the swatch with its value", () => {
    render(<Harness />);
    fireEvent.change(screen.getByLabelText("Pick a colour"), { target: { value: "#123abc" } });
    expect(written().color).toBe("#123abc");
    expect(group("Colour").querySelector("[data-swatch='#123abc']")).not.toBeNull();
  });
});

describe("the image field (AC-9)", () => {
  it("offers Choose image with no value, and writes the chosen image with the fit contain", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    const open = screen.getByRole("button", { name: "Choose image" });
    await user.click(open);
    expect(await screen.findByRole("heading", { name: "Choose an image" })).toBeTruthy();
    expect(screen.getByText("image-1")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Choose sunrise" }));
    expect(written().image).toEqual({ asset: B, fit: "contain" });
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose image" })));
    expect(await screen.findByText("sunrise")).toBeTruthy();
  });
  it("leaves the config as it was on Close and on Escape, and returns focus", async () => {
    render(<Harness />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Choose image" }));
    await user.click(await screen.findByRole("button", { name: "Close" }));
    expect(written()).toEqual({});
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose image" })));
    await user.click(screen.getByRole("button", { name: "Choose image" }));
    await screen.findByRole("heading", { name: "Choose an image" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("heading", { name: "Choose an image" })).toBeNull();
    expect(written()).toEqual({});
  });
  it("shows the chosen image with its fit, writes a fit change and shows what it takes", async () => {
    render(<Harness start={{ image: { asset: B } }} />);
    expect(await screen.findByText("sunrise")).toBeTruthy();
    expect((screen.getByRole("radio", { name: /contain/ }) as HTMLInputElement).checked).toBe(true);
    await userEvent.click(screen.getByRole("radio", { name: /cover/ }));
    expect(written().image).toEqual({ asset: B, fit: "cover" });
    expect(screen.getByText(/On the board at 64 × 32:/)).toBeTruthy();
    expect(screen.getByText("6 kB")).toBeTruthy();
    expect(screen.queryByText("Too large at this size")).toBeNull();
  });
  it("warns when the image takes more than the cap at the placement's size", async () => {
    render(<Harness start={{ image: { asset: A } }} width={128} height={64} />);
    expect(await screen.findByText("Too large at this size")).toBeTruthy();
    expect(screen.getByText(/At most 122 of its 150 frames fit at 128 × 64/)).toBeTruthy();
  });
  it("warns with both totals when the draft is over the budget or over 32 names", async () => {
    render(<Harness start={{ image: { asset: B } }} totals={{ bytes: 3700000, names: 2 }} />);
    expect(await screen.findByText("The draft's images are over the board's budget")).toBeTruthy();
    expect(screen.getByText(/Together they take 3.7 MB of the board's 3.5 MB, as 2 of at most 32/)).toBeTruthy();
  });
  it("says the image was deleted and keeps the value", async () => {
    render(<Harness start={{ image: { asset: "11111111-1111-1111-1111-111111111111" } }} />);
    expect(await screen.findByText("This image was deleted.")).toBeTruthy();
    expect(written().image).toEqual({ asset: "11111111-1111-1111-1111-111111111111" });
    await userEvent.click(screen.getByRole("button", { name: "Remove Image" }));
    expect(written()).toEqual({});
  });
  it("says the list failed with the backend's message and keeps the value", async () => {
    render(
      <Harness
        start={{ image: { asset: B } }}
        list={new Response(JSON.stringify({ error: "unreachable", message: "no route" }), { status: 502 })}
      />,
    );
    expect(await screen.findByText("The board's images could not be loaded")).toBeTruthy();
    expect(screen.getByText("no route")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Load again" })).toBeTruthy();
    expect(written().image).toEqual({ asset: B });
  });
  it("shows no schema default and writes none", () => {
    const schema: Schema = {
      type: "object",
      properties: { image: { type: "object", title: "Image", "x-picker": "image-asset", default: { asset: A } } },
    };
    render(<Harness schema={schema} />);
    expect(screen.getByText("No image chosen.")).toBeTruthy();
    expect(written()).toEqual({});
  });
  it("shows the backend's problem at the field (AC-12)", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ConfigEditor
          schema={SCHEMA}
          config={{}}
          onChange={() => undefined}
          problems={[{ key: "color", message: "too bright" }]}
          pickers={{ abi: "0.2" }}
        />
      </QueryClientProvider>,
    );
    expect(within(group("Colour")).getByText("too bright")).toBeTruthy();
  });
});

describe("the raw editor checks a picker's value (AC-13)", () => {
  it("shows a failed picker property and leaves the config unchanged", async () => {
    const spy = vi.fn();
    render(<Harness spy={spy} />);
    await userEvent.click(screen.getByRole("tab", { name: "JSON" }));
    const box = screen.getByRole("textbox", { name: "Config as JSON" });
    fireEvent.change(box, { target: { value: '{"color":"#FF0000","font":"x","image":{"asset":"nope"}}' } });
    await userEvent.click(screen.getByRole("button", { name: "Use this JSON" }));
    expect(screen.getByText(/^color: /)).toBeTruthy();
    expect(screen.getByText(/^font: /)).toBeTruthy();
    expect(screen.getByText(/^image: /)).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: `{"color":"#ff0000","font":2,"image":{"asset":"${A}","fit":"cover"}}` } });
    await userEvent.click(screen.getByRole("button", { name: "Use this JSON" }));
    expect(spy).toHaveBeenCalledOnce();
    await userEvent.click(screen.getByRole("tab", { name: "Form" }));
    expect(written().color).toBe("#ff0000");
  });
});
