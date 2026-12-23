import type { ReactNode } from "react";
import type { Asset } from "@/shared/api";
import { Dot } from "@/shared/ui";
import { assetFacts } from "../model/pure";
import { Thumbnail } from "./Thumbnail";

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/**
 * An image's entry (AC-2): the thumbnail, then the name, the facts, the upload day and the mark of the image on the
 * board's screen; the entry's one action after them (`action`).
 */
export function AssetEntry({ board, asset, action }: { board: string; asset: Asset; action: ReactNode }) {
  return (
    <li className="grid grid-cols-[var(--size-thumb)_minmax(0,1fr)] items-center gap-x-4 gap-y-2 border-b-(length:--line) border-border py-3 tablet:grid-cols-[var(--size-thumb)_minmax(0,1fr)_auto]">
      <Thumbnail board={board} asset={asset} />
      <div className="flex min-w-[0px] flex-col gap-1">
        <p className="font-mono font-semibold leading-tight wrap-anywhere">{asset.name}</p>
        <p className="text-sm text-muted tabular-nums">{assetFacts(asset)}</p>
        <p className="text-sm text-muted tabular-nums">Uploaded {day(asset.created_at)}</p>
        {asset.applied && (
          <p className="flex items-center gap-2 text-sm text-text">
            <Dot look="ok" />
            On the board now
          </p>
        )}
      </div>
      <div className="col-start-2 flex tablet:col-start-3">{action}</div>
    </li>
  );
}
