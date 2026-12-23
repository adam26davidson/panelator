import { type ReactNode, useId, useRef, useState } from "react";
import { asImageAsset, assetFacts, framesBytes, maxFrames, sizeText, Thumbnail, useAssets } from "@/entities/asset";
import type { Asset, Fit } from "@/shared/api";
import { Button } from "@/shared/ui";
import type { Schema } from "../model/checks";
import { Chooser } from "./Chooser";
import { Choice, FieldFrame, Warning } from "./Pickers";

/** What the form is told for the image field (spec 379 AC-9): the board, the placement and the draft's totals. */
export interface ImageContext {
  board: string;
  boardName: string;
  placement: string;
  /** The placement's width and height in LEDs. */
  width: number;
  height: number;
  /** The draft's distinct frames together (AC-9). */
  totals: { bytes: number; names: number };
  /** The chooser's body: the library without delete, given what to do when an image is chosen. */
  chooser: (onChoose: (asset: Asset) => void) => ReactNode;
  /** Said in the editor's status region when an image is chosen. */
  announce?: (text: string) => void;
}

const FITS: [Fit, string][] = [
  ["contain", "The whole image, with unlit bars where it does not fill the widget."],
  ["cover", "Fills the widget; the image's edges are cut off."],
  ["stretch", "Fills the widget; the image's shape is not kept."],
];

const NOT_THERE = (
  <span
    aria-hidden="true"
    className="inline-flex size-16 flex-none items-center justify-center rounded-sm border-(length:--line) border-dashed border-border-strong bg-raised"
  >
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="size-6 fill-none stroke-muted"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <rect x="3" y="5" width="18" height="14" rx="1.5" />
      <path d="M4 20L20 4" />
    </svg>
  </span>
);

/** The image field (spec 379 AC-9): an `ImageAsset` chosen from the board's images, with its fit. */
export function ImageField({
  name,
  prop,
  config,
  problem,
  ctx,
  onChange,
}: {
  name: string;
  prop: Schema;
  config: Record<string, unknown>;
  problem: string | undefined;
  ctx: ImageContext;
  onChange: (config: Record<string, unknown>) => void;
}) {
  const group = useId();
  const list = useAssets(ctx.board);
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const label = typeof prop.title === "string" ? prop.title : name;
  const help = typeof prop.description === "string" ? prop.description : "";
  // A schema's default for an image property is neither shown nor written (AC-9).
  const written = name in config && config[name] !== undefined;
  const image = written ? asImageAsset(config[name]) : undefined;
  const fit: Fit = image?.fit ?? "contain";
  const remove = {
    remove: "Remove",
    name: `Remove ${label}`,
    onRemove: () => {
      const { [name]: _removed, ...rest } = config;
      onChange(rest);
    },
  };
  const choose = (asset: Asset) => {
    onChange({ ...config, [name]: { asset: asset.id, fit } });
    ctx.announce?.(`${asset.name} chosen for ${label}.`);
    setOpen(false);
    queueMicrotask(() => opener.current?.focus());
  };
  const close = () => {
    setOpen(false);
    queueMicrotask(() => opener.current?.focus());
  };
  const chooseButton = (
    <Button ref={opener} variant="secondary" onClick={() => setOpen(true)}>
      Choose image
    </Button>
  );
  const chooser = (
    <Chooser open={open} onClose={close} placement={ctx.placement} board={ctx.boardName}>
      {ctx.chooser(choose)}
    </Chooser>
  );
  const frame = (mark: typeof remove | { tag: string }, children: ReactNode) => (
    <FieldFrame label={label} mark={mark} help={help} error={problem}>
      {children}
      {chooser}
    </FieldFrame>
  );

  if (!image)
    return frame(
      written ? remove : { tag: "none" },
      <>
        <div className="flex items-center gap-3">
          {NOT_THERE}
          <p className="text-muted">No image chosen.</p>
        </div>
        {chooseButton}
      </>,
    );
  if (!list.data && !list.isError)
    return frame(
      remove,
      <div aria-busy="true" className="flex items-center gap-3">
        {NOT_THERE}
        <p className="text-muted">Loading the board's images…</p>
      </div>,
    );
  if (!list.data && list.isError)
    return frame(
      remove,
      <div role="alert" className="flex flex-col gap-2 rounded-sm border-(length:--line) border-danger p-3">
        <p className="font-semibold text-danger">The board's images could not be loaded</p>
        <p className="text-sm">
          The image this widget names is kept. It can be shown and changed here once the images load.
        </p>
        <p className="rounded-sm bg-surface p-2 font-mono text-sm wrap-anywhere">{list.error?.message}</p>
        <div className="flex">
          <Button variant="secondary" onClick={() => void list.refetch()}>
            Load again
          </Button>
        </div>
      </div>,
    );
  const asset = list.data?.assets.find((a) => a.id === image.asset);
  if (!asset)
    return frame(
      remove,
      <>
        <div className="flex items-center gap-3">
          {NOT_THERE}
          <p className="min-w-[0px] font-semibold">This image was deleted.</p>
        </div>
        <Warning>
          <p>
            It is no longer among the board's images, so the widget shows nothing in its place. Choose another, or
            remove it.
          </p>
        </Warning>
        {chooseButton}
      </>,
    );
  const { width, height } = ctx;
  const bytes = framesBytes(width, height, asset.frames);
  const { asset_bytes, board_bytes } = (list.data as NonNullable<typeof list.data>).budget;
  const over = bytes > asset_bytes;
  const draftOver = ctx.totals.bytes > board_bytes || ctx.totals.names > 32;
  return frame(
    remove,
    <>
      <div className="flex items-center gap-3">
        <Thumbnail board={ctx.board} asset={asset} small />
        <div className="flex min-w-[0px] flex-col">
          <p className="font-mono font-semibold wrap-anywhere">{asset.name}</p>
          <p className="text-sm text-muted tabular-nums">{assetFacts(asset)}</p>
        </div>
      </div>
      {chooseButton}
      <fieldset className="m-[0px] flex min-w-[0px] flex-col gap-2 border-none p-[0px]">
        <legend className="mb-2 p-[0px] text-sm font-semibold">Fit</legend>
        {FITS.map(([f, words]) => (
          <Choice
            key={f}
            group={group}
            name={f}
            words={words}
            checked={f === fit}
            onChoose={() => onChange({ ...config, [name]: { asset: image.asset, fit: f } })}
          />
        ))}
      </fieldset>
      <p className="text-sm tabular-nums">
        On the board at {width} × {height}: <strong className="font-semibold">{sizeText(bytes)}</strong>
        <span className="text-muted"> of the {sizeText(asset_bytes)} one image may take.</span>
      </p>
      {over && (
        <Warning>
          <p className="font-semibold">Too large at this size</p>
          <p>
            At most {maxFrames(asset_bytes, width, height)} of its {asset.frames} frames fit at {width} × {height}. The
            screen cannot be applied like this: make the widget smaller or choose another image. The preview leaves the
            image out.
          </p>
        </Warning>
      )}
      {draftOver && (
        <Warning>
          <p className="font-semibold">The draft's images are over the board's budget</p>
          <p>
            Together they take {sizeText(ctx.totals.bytes)} of the board's {sizeText(board_bytes)}, as{" "}
            {ctx.totals.names} of at most 32 different images and sizes. The screen cannot be applied like this.
          </p>
        </Warning>
      )}
    </>,
  );
}
