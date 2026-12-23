import type { Meta, StoryObj } from "@storybook/react-vite";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { assetsKey } from "@/entities/asset";
import { useDraftStore } from "@/entities/screen";
import type { AssetList, Board, Placement, ScreenConfig, WidgetManifest } from "@/shared/api";
import { ApiFailure } from "@/shared/lib";
import { Frame } from "@/shared/ui";
import clock from "../../../../../widgets/clock/manifest.json";
import { EditorScreen } from "./EditorScreen";

// Spec 379's pickers in the editor: the image field and its chooser, the font field, the colour field, and the notes
// of a preview whose image is not ready. No catalogue widget names a picker yet, so the stories' manifests do.
const CLOCK = clock as unknown as WidgetManifest;
const BOARD: Board = {
  id: "b1",
  name: "kitchen",
  panel: { width: 128, height: 64 },
  connected: true,
  firmware_version: "0.1.0",
  last_hello_at: "2026-12-12T08:00:00Z",
  applied: null,
};
const REF = (name: string) => ({ namespace: "panelator", name, version: "0.1.0" });
const imageManifest = (): WidgetManifest =>
  ({
    ...CLOCK,
    ...REF("image"),
    abi: "0.3",
    config_schema: {
      type: "object",
      properties: {
        image: {
          type: "object",
          title: "Image",
          description: "The picture or gif this widget shows.",
          "x-picker": "image-asset",
        },
      },
    },
  }) as WidgetManifest;
const textManifest = (abi: string, fontEnum?: number[]): WidgetManifest =>
  ({
    ...CLOCK,
    ...REF("text"),
    abi,
    config_schema: {
      type: "object",
      properties: {
        text: { type: "string", title: "Text", description: "What the widget shows.", default: "HELLO" },
        font: {
          type: "integer",
          title: "Font",
          description: "The font of the text. The preview shows it.",
          "x-picker": "font",
          default: 1,
          ...(fontEnum ? { enum: fontEnum } : {}),
        },
        color: {
          type: "string",
          title: "Colour",
          description: "The colour of the text.",
          "x-picker": "color",
          default: "#ffffff",
        },
      },
    },
  }) as WidgetManifest;

const SUNRISE = "c2a4e6f8-1b3d-4e5f-a7c9-0d2f4b6a8c10";
const AURORA = "0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31";
const asset = (id: string, name: string, width: number, height: number, frames = 1) => ({
  id,
  name,
  width,
  height,
  frames,
  delays_ms: frames > 1 ? [100] : [],
  applied: false,
  created_at: "2026-12-20T09:00:00Z",
});
const LIST: AssetList = {
  assets: [
    asset(AURORA, "aurora", 160, 80, 150),
    asset("5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55", "family-photo", 1024, 768),
    asset(SUNRISE, "sunrise", 64, 32),
  ],
  budget: { used_bytes: 0, board_bytes: 3500000, asset_bytes: 3000000 },
};

const place = (id: string, name: string, over: Partial<Placement> = {}): Placement => ({
  id,
  widget: REF(name),
  x: 64,
  y: 0,
  width: 64,
  height: 32,
  z: 1,
  config: {},
  ...over,
});
const CLOCK_1 = place("clock-1", "clock", { x: 0, z: 0 });

interface StageProps {
  placements: Placement[];
  selected: string;
  catalogue: WidgetManifest[];
  list?: AssetList | null;
  load?: "loading" | "failed" | "ready";
  problems?: { pointer: string; message: string }[];
  openChooser?: boolean;
  still?: Uint8Array;
}

function Seed({ children, ...p }: StageProps & { children: ReactNode }) {
  const client = useQueryClient();
  useState(() => {
    const store = useDraftStore.getState();
    const config: ScreenConfig = { panel: { width: 128, height: 64 }, placements: p.placements };
    store.open({ screenId: "s1", name: "Kitchen", config, revision: 1 });
    store.select(p.selected);
    if (p.list) {
      client.setQueryDefaults(assetsKey("b1"), { staleTime: Number.POSITIVE_INFINITY });
      client.setQueryData(assetsKey("b1"), p.list);
    }
    if (p.problems) setTimeout(() => useDraftStore.getState().setProblems(p.problems ?? []));
  });
  return <Frame>{children}</Frame>;
}

function Stage(p: StageProps) {
  const load =
    p.load === "loading"
      ? () => new Promise<Uint8Array>(() => undefined)
      : p.load === "failed"
        ? () =>
            Promise.reject(
              new ApiFailure(503, { error: "busy", message: "busy: the server is transcoding another image" }),
            )
        : (_b: string, _a: string, w: number, h: number) => Promise.resolve(new Uint8Array(w * h * 3));
  return (
    <Seed {...p}>
      <EditorScreen
        board={BOARD}
        screens={[{ id: "s1", name: "Kitchen", revision: 1, applied: false, updated_at: "2026-12-12T09:00:00Z" }]}
        screenId="s1"
        saved={null}
        applied={null}
        catalogue={p.catalogue}
        onSelectScreen={() => undefined}
        onCreated={() => undefined}
        preview={false}
        zone={{ kind: "board", zone: "Europe/Berlin" }}
        loadFrames={load}
        {...(p.still ? { still: p.still } : {})}
      />
    </Seed>
  );
}

const meta = { title: "pages/editor/pickers", component: Stage } satisfies Meta<typeof Stage>;
export default meta;
type Story = StoryObj<typeof meta>;

const withImage = (config: Record<string, unknown>, over: Partial<Placement> = {}) => [
  CLOCK_1,
  place("image-1", "image", { config, ...over }),
];
const IMAGE_BASE = { selected: "image-1", catalogue: [CLOCK, imageManifest()], list: LIST, load: "ready" as const };
const click =
  (label: string) =>
  async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    await new Promise((r) => setTimeout(r, 100));
    [...canvasElement.ownerDocument.querySelectorAll<HTMLElement>("button")]
      .find((b) => b.textContent === label)
      ?.click();
  };

/* image-picker */
export const ImageChosen: Story = {
  args: { ...IMAGE_BASE, placements: withImage({ image: { asset: SUNRISE, fit: "contain" } }) },
};
export const ImageNone: Story = { args: { ...IMAGE_BASE, placements: withImage({}) } };
export const ImageChooser: Story = { args: { ...IMAGE_BASE, placements: withImage({}) }, play: click("Choose image") };
export const ImageChooserEmpty: Story = {
  args: { ...IMAGE_BASE, placements: withImage({}), list: { ...LIST, assets: [] } },
  play: click("Choose image"),
};
export const ImageDeleted: Story = {
  args: {
    ...IMAGE_BASE,
    placements: withImage({ image: { asset: "11111111-1111-1111-1111-111111111111", fit: "cover" } }),
  },
};
export const ImageOverCap: Story = {
  args: {
    ...IMAGE_BASE,
    placements: withImage({ image: { asset: AURORA, fit: "contain" } }, { width: 128, height: 64, x: 0 }),
  },
};
export const ImageOverBudget: Story = {
  args: {
    ...IMAGE_BASE,
    placements: [
      CLOCK_1,
      place("image-1", "image", { config: { image: { asset: AURORA, fit: "contain" } }, width: 96, height: 48 }),
      place("image-2", "image", {
        y: 40,
        z: 2,
        config: { image: { asset: AURORA, fit: "stretch" } },
        width: 96,
        height: 48,
      }),
    ],
    list: { ...LIST, budget: { ...LIST.budget, board_bytes: 3500000 } },
  },
};
export const ImageRefused: Story = {
  args: {
    ...IMAGE_BASE,
    placements: withImage({ image: { asset: AURORA, fit: "contain" } }, { width: 128, height: 64, x: 0 }),
    problems: [
      {
        pointer: "/config/placements/1/config/image",
        message: "the image takes 3686400 bytes at 128 × 64; at most 3000000 are allowed",
      },
    ],
  },
};
export const ImageListFailed: Story = {
  args: { ...IMAGE_BASE, placements: withImage({ image: { asset: SUNRISE, fit: "contain" } }), list: null },
};

/* editor-image-preview */
// The engine does not run in a story: the ready state is a frame of fixed pixels, a sky, a sun and the sea in the
// image's 64 × 32 box, drawn through the panel's handle.
const stillFrame = (): Uint8Array => {
  const w = 128;
  const frame = new Uint8Array(w * 64 * 3);
  for (let y = 0; y < 32; y++)
    for (let x = 64; x < 128; x++) {
      const sun = (x - 96) ** 2 + (y - 18) ** 2 < 49;
      const rgb = sun ? [255, 200, 40] : y > 22 ? [20, 70, 140] : [240 - y * 4, 120 + y * 2, 90 + y * 5];
      frame.set(rgb, (y * w + x) * 3);
    }
  return frame;
};
export const PreviewReady: Story = {
  args: { ...IMAGE_BASE, still: stillFrame(), placements: withImage({ image: { asset: SUNRISE, fit: "contain" } }) },
};
export const PreviewLoading: Story = {
  args: { ...IMAGE_BASE, load: "loading", placements: withImage({ image: { asset: SUNRISE, fit: "contain" } }) },
};
export const PreviewFailed: Story = {
  args: { ...IMAGE_BASE, load: "failed", placements: withImage({ image: { asset: SUNRISE, fit: "contain" } }) },
};

/* font-picker and color-picker */
const text = (config: Record<string, unknown>) => [
  CLOCK_1,
  place("text-1", "text", { y: 34, width: 60, height: 20, config }),
];
const TEXT_BASE = { selected: "text-1" };
export const FontDefault: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2")], placements: text({}) },
};
export const FontChosen: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2")], placements: text({ font: 2 }) },
};
export const FontLimited: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2", [1, 2])], placements: text({ font: 2 }) },
};
export const FontNotAvailable: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.1")], placements: text({ font: 3 }) },
};
export const ColorDefault: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2")], placements: text({}) },
};
export const ColorChosen: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2")], placements: text({ color: "#ff8000" }) },
};
export const ColorTyped: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2")], placements: text({ color: "#3fa9f5" }) },
};
export const ColorInvalid: Story = {
  args: { ...TEXT_BASE, catalogue: [CLOCK, textManifest("0.2")], placements: text({ color: "#ff8000" }) },
  play: async ({ canvasElement }) => {
    await new Promise((r) => setTimeout(r, 100));
    const input = [...canvasElement.ownerDocument.querySelectorAll<HTMLInputElement>("input[type=text]")].find(
      (i) => i.value === "#ff8000",
    );
    if (!input) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    set?.call(input, "ff80");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  },
};
