import { useParams } from "@tanstack/react-router";
import { useEffect } from "react";
import { useAssets } from "@/entities/asset";
import { useBoard } from "@/entities/board";
import { Guarded } from "@/entities/session";
import { ApiFailure } from "@/shared/lib";
import { FailedState } from "@/shared/ui";
import { AssetLibrary } from "@/widgets/asset-library";
import { BoardAssetsView, LEAD, NotFoundState } from "./BoardAssetsView";

const HEADING = { eyebrow: "Images", title: "Images", lead: LEAD };

const isGone = (e: unknown) => e instanceof ApiFailure && (e.code === "not_found" || e.code === "bad_request");

function Assets() {
  const { board: id } = useParams({ strict: false }) as { board: string };
  const board = useBoard(id);
  const assets = useAssets(id);
  const gone = isGone(board.error) || isGone(assets.error);
  const name = board.data?.name ?? null;
  useEffect(() => {
    document.title = name ? `${name} images · panelator` : gone ? "Not found · panelator" : "Images · panelator";
  }, [name, gone]);
  if (gone) return <NotFoundState />;
  return (
    <BoardAssetsView name={name}>
      <AssetLibrary board={id} />
    </BoardAssetsView>
  );
}

/** `/boards/<id>/assets`: a board's image library (spec 379 AC-1). */
export function BoardAssetsPage() {
  return (
    <Guarded
      heading={HEADING}
      failed={(message, reload) => (
        <BoardAssetsView name={null}>
          <FailedState what="The session could not be checked" message={message} onReload={reload} />
        </BoardAssetsView>
      )}
    >
      <Assets />
    </Guarded>
  );
}
