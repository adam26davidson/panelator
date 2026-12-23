import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AssetEntry, assetsKey, deleteAsset, invalidateAssets, sizeText, useAssets } from "@/entities/asset";
import { type AssetUpload, UploadActivity, UploadControl, useAssetUpload } from "@/features/asset-upload";
import type { Asset, AssetBudget, AssetList } from "@/shared/api";
import { ApiFailure } from "@/shared/lib";
import { Button, ConfirmDialog, FailedState, GroupHeading, Message, Track } from "@/shared/ui";

/** What each entry's one control is: `Delete` on the page, `Choose` in the chooser (spec 379 AC-7, AC-9). */
export type Mode =
  | { kind: "delete"; remove: (asset: Asset) => Promise<void> }
  | { kind: "choose"; onChoose: (asset: Asset) => void };

export type Query =
  | { status: "loading" }
  | { status: "failed"; message: string; onReload: () => void }
  | { status: "ready"; list: AssetList };

/** The board's budget (AC-3): the meter, its three values as text, and what `used` counts. */
function Budget({ budget }: { budget: AssetBudget | null }) {
  if (!budget)
    return (
      <section aria-busy="true" aria-label="Board budget" className="flex flex-col gap-2">
        <GroupHeading>Board budget</GroupHeading>
        <span className="h-meter rounded-full bg-raised" />
        <span className="h-6 w-[240px] rounded-sm bg-raised" />
      </section>
    );
  const used = sizeText(budget.used_bytes);
  const free = sizeText(Math.max(0, budget.board_bytes - budget.used_bytes));
  const whole = sizeText(budget.board_bytes);
  return (
    <section aria-labelledby="budget-heading" className="flex flex-col gap-2">
      <GroupHeading id="budget-heading">Board budget</GroupHeading>
      <Track
        part={Math.min(1, budget.used_bytes / budget.board_bytes)}
        role="meter"
        aria-labelledby="budget-heading"
        aria-valuemin={0}
        aria-valuemax={budget.board_bytes}
        aria-valuenow={budget.used_bytes}
        aria-valuetext={`${used} used, ${free} free, of ${whole}`}
      />
      <p className="flex flex-wrap gap-x-6 gap-y-1 tabular-nums">
        <span>
          <strong className="font-semibold">{used}</strong> used
        </span>
        <span>
          <strong className="font-semibold">{free}</strong> free
        </span>
        <span className="text-muted">of {whole}</span>
      </p>
      <p className="text-sm text-muted">
        Used counts the images of the screen now on the board, at the sizes that screen shows them. One image may take
        at most {sizeText(budget.asset_bytes)} there.
      </p>
    </section>
  );
}

function RowPlaceholder() {
  return (
    <li aria-hidden="true" className="flex items-center gap-4 border-b-(length:--line) border-border py-3">
      <span className="size-thumb flex-none rounded-sm bg-raised" />
      <span className="flex flex-col gap-2">
        <span className="h-6 w-[144px] rounded-sm bg-raised" />
        <span className="h-4 w-[112px] rounded-sm bg-raised" />
      </span>
    </li>
  );
}

const EMPTY_LEAD =
  "An image is a picture or a gif that a widget shows on the panel. Upload one here, then choose it in a widget's config in the editor.";

/** What a delete said when it did not remove the image. */
export interface DeleteNotice {
  asset: string;
  message: string;
}

/**
 * The library's body for one board (spec 379 AC-2 to AC-7): upload with its queue and messages, the budget and the
 * list in the list's order. It takes its state as props, so a story renders every state without a network.
 */
export function AssetLibraryView({
  board,
  query,
  upload,
  mode,
  onSurface,
  initial,
}: {
  board: string;
  query: Query;
  upload: AssetUpload;
  mode: Mode;
  /** The chooser sits on the surface colour, the page on the page's. */
  onSurface?: boolean;
  /** Stories: a delete's dialog open, or its message shown. */
  initial?: { confirm?: string; notice?: DeleteNotice };
}) {
  const list = query.status === "ready" ? query.list : null;
  const [confirm, setConfirm] = useState<string | null>(initial?.confirm ?? null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<DeleteNotice | null>(initial?.notice ?? null);
  const [focus, setFocus] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const target = list?.assets.find((a) => a.id === confirm);

  // After a delete, focus goes to the list's heading, or to the empty box's upload after the last image.
  useEffect(() => {
    if (!focus || !list) return;
    const el =
      list.assets.length === 0
        ? root.current?.querySelector<HTMLElement>("[data-empty] button")
        : root.current?.querySelector<HTMLElement>("#images-heading");
    el?.focus();
    setFocus(false);
  }, [focus, list]);

  if (query.status === "failed")
    return <FailedState what="The images could not be loaded" message={query.message} onReload={query.onReload} />;

  const loading = query.status === "loading";
  const secondary = mode.kind === "choose";
  const action = (a: Asset): ReactNode =>
    mode.kind === "delete" ? (
      <Button
        variant="danger"
        aria-label={`Delete ${a.name}`}
        onClick={() => {
          setNotice(null);
          setConfirm(a.id);
        }}
      >
        Delete
      </Button>
    ) : (
      <Button variant="secondary" aria-label={`Choose ${a.name}`} onClick={() => mode.onChoose(a)}>
        Choose
      </Button>
    );

  const doDelete = async () => {
    if (mode.kind !== "delete" || !target) return;
    setBusy(true);
    try {
      await mode.remove(target);
      upload.announce(`${target.name} was deleted.`);
      setConfirm(null);
      setFocus(true);
    } catch (e) {
      setConfirm(null);
      const inUse = e instanceof ApiFailure && e.code === "in_use";
      setNotice({
        asset: target.name,
        message: inUse
          ? "It is on the board's screen now. Apply a screen without it first, then delete it."
          : e instanceof Error
            ? e.message
            : String(e),
      });
    } finally {
      setBusy(false);
    }
  };

  const empty = list !== null && list.assets.length === 0;
  return (
    <div ref={root} className="flex flex-col gap-6">
      {!empty && <UploadControl upload={upload} variant={secondary ? "secondary" : "primary"} disabled={loading} />}
      <UploadActivity upload={upload} onSurface={onSurface} />
      {notice && (
        <Message tone="danger" title={`${notice.asset} was not deleted`} role="alert" onDismiss={() => setNotice(null)}>
          <p className="wrap-anywhere">{notice.message}</p>
        </Message>
      )}
      <Budget budget={list ? list.budget : null} />
      {empty ? (
        <div
          data-empty
          className={`flex max-w-reading flex-col gap-3 rounded-md border-(length:--line) border-border p-4 tablet:p-6 ${onSurface ? "bg-bg" : "bg-surface"}`}
        >
          <p className="text-lg font-bold leading-tight">No images on this board yet</p>
          <p>{EMPTY_LEAD}</p>
          <UploadControl upload={upload} variant="primary" />
        </div>
      ) : (
        <section aria-labelledby="images-heading" aria-busy={loading} className="flex flex-col gap-2">
          <GroupHeading id="images-heading" focusable>
            {list === null
              ? "Loading images…"
              : `${list.assets.length} ${list.assets.length === 1 ? "image" : "images"}`}
          </GroupHeading>
          <ul className="m-[0px] flex list-none flex-col border-t-(length:--line) border-border p-[0px]">
            {list === null ? (
              <>
                <RowPlaceholder />
                <RowPlaceholder />
              </>
            ) : (
              list.assets.map((a) => <AssetEntry key={a.id} board={board} asset={a} action={action(a)} />)
            )}
          </ul>
        </section>
      )}
      {mode.kind === "delete" && (
        <ConfirmDialog
          open={confirm !== null && target !== undefined}
          onClose={() => setConfirm(null)}
          title={`Delete ${target?.name ?? ""}?`}
          confirmLabel="Delete image"
          busyLabel="Deleting…"
          busy={busy}
          onConfirm={() => void doDelete()}
        >
          <p>A saved screen that names this image will show nothing in its place.</p>
          <p className="text-muted">It cannot be brought back from here. To use it again, upload the file again.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/**
 * The library of a board (AC-2 to AC-7), reading the list and sending the delete. `choose` gives each entry `Choose`
 * in place of `Delete` (the chooser of AC-9).
 */
export function AssetLibrary({
  board,
  onChoose,
  onSurface,
}: {
  board: string;
  onChoose?: (asset: Asset) => void;
  onSurface?: boolean;
}) {
  const client = useQueryClient();
  const assets = useAssets(board);
  const upload = useAssetUpload(board);
  const remove = async (asset: Asset) => {
    try {
      await deleteAsset(board, asset.id);
    } catch (e) {
      if (e instanceof ApiFailure && e.code === "in_use") void invalidateAssets(client, board);
      if (!(e instanceof ApiFailure && e.code === "not_found")) throw e;
    }
    client.setQueryData<AssetList>(assetsKey(board), (l) =>
      l ? { ...l, assets: l.assets.filter((a) => a.id !== asset.id) } : l,
    );
    void invalidateAssets(client, board);
  };
  const query: Query = assets.data
    ? { status: "ready", list: assets.data }
    : assets.isError
      ? {
          status: "failed",
          message: `${(assets.error as { code?: string }).code ?? "error"}: ${assets.error.message}`,
          onReload: () => void assets.refetch(),
        }
      : { status: "loading" };
  return (
    <AssetLibraryView
      board={board}
      query={query}
      upload={upload}
      onSurface={onSurface}
      mode={onChoose ? { kind: "choose", onChoose } : { kind: "delete", remove }}
    />
  );
}
