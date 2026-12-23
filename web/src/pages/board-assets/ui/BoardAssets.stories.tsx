import type { Meta, StoryObj } from "@storybook/react-vite";
import type { AssetUpload } from "@/features/asset-upload";
import type { Asset, AssetList } from "@/shared/api";
import { Frame } from "@/shared/ui";
import { AssetLibraryView, type Query } from "@/widgets/asset-library";
import { BoardAssetsView, NotFoundState } from "./BoardAssetsView";

const asset = (id: string, name: string, extra: Partial<Asset> = {}): Asset => ({
  id,
  name,
  width: 96,
  height: 48,
  frames: 1,
  delays_ms: [],
  applied: false,
  created_at: "2026-12-14T09:00:00Z",
  ...extra,
});
const AURORA = asset("0b6f2c4e-8d1a-4f3b-9c7e-5a2d1e0f9b31", "aurora", {
  width: 160,
  height: 80,
  frames: 100,
  delays_ms: [100],
  applied: true,
});
const PHOTO = asset("5d0e9a1c-3b7f-4a62-8e4d-7c1f2b3a4d55", "family-photo", { width: 1024, height: 768 });
const SUNRISE = asset("c2a4e6f8-1b3d-4e5f-a7c9-0d2f4b6a8c10", "sunrise", { width: 64, height: 32 });
const LIST: AssetList = {
  assets: [AURORA, PHOTO, SUNRISE],
  budget: { used_bytes: 1382400, board_bytes: 3500000, asset_bytes: 3000000 },
};

const upload = (state: Partial<AssetUpload["state"]> = {}): AssetUpload => ({
  state: { sending: null, waiting: [], failures: [], status: "", ...state },
  add: () => undefined,
  cancel: () => undefined,
  dismiss: () => undefined,
  announce: () => undefined,
});
const remove = async () => undefined;

function Page({
  query = { status: "ready", list: LIST },
  up = upload(),
  initial,
}: {
  query?: Query;
  up?: AssetUpload;
  initial?: Parameters<typeof AssetLibraryView>[0]["initial"];
}) {
  return (
    <Frame accountControl={null}>
      <BoardAssetsView name="kitchen">
        <AssetLibraryView board="b1" query={query} upload={up} mode={{ kind: "delete", remove }} initial={initial} />
      </BoardAssetsView>
    </Frame>
  );
}

const meta = { title: "pages/BoardAssets", component: Page } satisfies Meta<typeof Page>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Loading: Story = { args: { query: { status: "loading" } } };
export const Empty: Story = {
  args: { query: { status: "ready", list: { ...LIST, assets: [], budget: { ...LIST.budget, used_bytes: 0 } } } },
};
export const Uploading: Story = {
  args: {
    up: upload({
      sending: { name: "holiday-lights.gif", bytes: 6200000, sent: 2480000 },
      waiting: [{ name: "porch.jpg", bytes: 1840000 }],
      status: "Uploading holiday-lights.gif, 1 of 2.",
    }),
  },
};
export const Checking: Story = {
  args: {
    up: upload({
      sending: { name: "holiday-lights.gif", bytes: 6200000, sent: 6200000 },
      status: "Checking holiday-lights.gif.",
    }),
  },
};
export const Uploaded: Story = { args: { up: upload({ status: "holiday-lights was uploaded." }) } };
export const UploadFailed: Story = {
  args: {
    up: upload({
      failures: [
        {
          id: 1,
          file: "tall-banner.png",
          kind: "invalid",
          message: "the image is 9000 by 40 pixels; a side is at most 8192",
          size: "",
          left: [],
        },
        { id: 2, file: "porch.jpg", kind: "library_full", message: "", size: "", left: ["garden.png", "lake.gif"] },
      ],
    }),
  },
};
export const DeleteConfirm: Story = { args: { initial: { confirm: PHOTO.id } } };
export const InUse: Story = {
  args: {
    initial: {
      notice: {
        asset: "aurora",
        message: "It is on the board's screen now. Apply a screen without it first, then delete it.",
      },
    },
  },
};
export const Failed: Story = {
  args: { query: { status: "failed", message: "unreachable: 502 Bad Gateway", onReload: () => undefined } },
};
export const NotFound: StoryObj<typeof NotFoundState> = {
  render: () => (
    <Frame accountControl={null}>
      <NotFoundState />
    </Frame>
  ),
};
