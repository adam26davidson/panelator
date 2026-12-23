import { useEffect, useRef, useState } from "react";
import type { Asset } from "@/shared/api";
import { fetchThumbnail } from "../api/assets";
import { thumbSize } from "../model/pure";

const PLACEHOLDER = (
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
);

/**
 * A thumbnail (AC-4): the image's first frame on a canvas without smoothing, in a square box on the unlit colour.
 * A failed request or a body of the wrong length is a placeholder. Decorative: the name is beside it.
 */
export function Thumbnail({ board, asset, small }: { board: string; asset: Asset; small?: boolean }) {
  const box = small ? 64 : 96;
  const { w, h } = thumbSize(asset.width, asset.height, 96);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    setFailed(false);
    fetchThumbnail(board, asset.id, w, h, ctl.signal).then(
      (b) => (b.length === w * h * 3 ? setBytes(b) : setFailed(true)),
      () => !ctl.signal.aborted && setFailed(true),
    );
    return () => ctl.abort();
  }, [board, asset.id, w, h]);
  useEffect(() => {
    const ctx = canvas.current?.getContext("2d");
    if (!bytes || !ctx) return;
    const image = ctx.createImageData(w, h);
    for (let i = 0; i < w * h; i++) {
      image.data[i * 4] = bytes[i * 3] as number;
      image.data[i * 4 + 1] = bytes[i * 3 + 1] as number;
      image.data[i * 4 + 2] = bytes[i * 3 + 2] as number;
      image.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [bytes, w, h]);
  const ok = bytes !== null && !failed;
  const k = Math.min((box - 2) / w, (box - 2) / h);
  return (
    <span
      aria-hidden="true"
      data-thumb={ok ? "image" : failed ? "failed" : "loading"}
      className={`inline-flex flex-none items-center justify-center overflow-hidden rounded-sm border-(length:--line) ${
        small ? "size-16" : "size-thumb"
      } ${ok ? "border-border-strong bg-panel-off" : "border-dashed border-border-strong bg-raised"}`}
    >
      {ok ? (
        <canvas
          ref={canvas}
          width={w}
          height={h}
          className="block [image-rendering:pixelated]"
          style={{ width: Math.round(w * k), height: Math.round(h * k) }}
        />
      ) : (
        PLACEHOLDER
      )}
    </span>
  );
}
