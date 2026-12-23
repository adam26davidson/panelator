import { useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { useApplied, useBoard, useBoardTimezone, useTimezones } from "@/entities/board";
import { useDraftStore, useScreen, useScreens } from "@/entities/screen";
import { Guarded } from "@/entities/session";
import { useCatalogue } from "@/entities/widget";
import { ApiFailure, zoneOffsetSeconds } from "@/shared/lib";
import type { ZoneState } from "@/widgets/screen-editor";
import { LiveEditorScreen } from "./EditorScreen";
import { FailedRegion, LoadingEditor, NotFoundRegion } from "./EditorStates";

const isNotFound = (e: unknown) => e instanceof ApiFailure && (e.code === "not_found" || e.code === "bad_request");

/**
 * What the editor knows of the board's zone (spec 249 AC-2 to AC-4): the read, and the zone list only when the
 * browser does not know the zone.
 */
function useZoneState(boardId: string): ZoneState {
  const read = useBoardTimezone(boardId);
  const zone = read.data?.timezone;
  const browserKnows = zone !== undefined && zoneOffsetSeconds(zone, Date.now()) !== null;
  const list = useTimezones({ enabled: zone !== undefined && !browserKnows });
  if (read.isError && !read.data) return { kind: "unread", browser: Intl.DateTimeFormat().resolvedOptions().timeZone };
  if (zone === undefined) return { kind: "pending" };
  if (browserKnows) return { kind: "board", zone };
  if (list.isPending) return { kind: "pending" };
  const entry = list.data?.zones.find((z) => z.name === zone);
  return entry ? { kind: "board", zone, offsetS: entry.utc_offset_s } : { kind: "unknown", zone };
}

function Editor({ preview }: { preview: boolean }) {
  const { board: boardId } = useParams({ strict: false }) as { board: string };
  const { screen: asked } = useSearch({ strict: false }) as { screen?: string };
  const navigate = useNavigate();
  const board = useBoard(boardId);
  const screens = useScreens(boardId);
  const applied = useApplied(boardId, Boolean(board.data?.applied));
  const catalogue = useCatalogue();
  const zone = useZoneState(boardId);

  // Which screen: the one asked for, else the applied one, else the first by name; none starts a new draft.
  const list = screens.data ? [...screens.data.screens].sort((a, b) => a.name.localeCompare(b.name)) : undefined;
  const appliedId = board.data?.applied?.screen_id ?? null;
  const chosen =
    asked ?? (appliedId && list?.some((s) => s.id === appliedId) ? appliedId : null) ?? list?.[0]?.id ?? null;
  const screen = useScreen(boardId, chosen);
  const draft = useDraftStore((s) => s.draft);
  const savedScreen = screen.data && draft?.screenId === screen.data.id ? screen.data : null;

  useEffect(() => () => useDraftStore.getState().clear(), []);
  // Load the draft: a saved screen when the choice changed, a new draft for a board with none.
  useEffect(() => {
    const store = useDraftStore.getState();
    if (chosen === null) {
      if (board.data && list && list.length === 0 && store.draft === null)
        store.open({
          screenId: null,
          name: "Screen 1",
          config: { panel: board.data.panel, placements: [] },
          revision: null,
        });
    } else if (screen.data && store.draft?.screenId !== screen.data.id) store.openSaved(screen.data);
  }, [chosen, screen.data, board.data, list]);
  // A different board starts clean.
  useEffect(() => {
    if (board.data && draft && draft.screenId === null && chosen !== null) useDraftStore.getState().clear();
  }, [board.data, chosen, draft]);

  const settled = isNotFound(board.error) || (asked && !screen.data && isNotFound(screen.error));
  const hasFailed = [board, screens, catalogue].some((q) => q.isError && !q.data) || (screen.isError && !screen.data);
  useEffect(() => {
    document.title = settled ? "Not found · panelator" : draft && !hasFailed ? document.title : "Editor · panelator";
  }, [settled, hasFailed, draft]);

  if (isNotFound(board.error) || (asked && !screen.data && isNotFound(screen.error))) return <NotFoundRegion />;
  const failure = [board, screens, catalogue].find((q) => q.isError && !q.data);
  const failed = failure?.error ?? (screen.isError && !screen.data ? screen.error : undefined);
  if (failed) {
    const code = failed instanceof ApiFailure ? failed.code : "error";
    return (
      <FailedRegion
        message={`${code}: ${failed.message}`}
        onReload={() => void Promise.all([board.refetch(), screens.refetch(), catalogue.refetch(), screen.refetch()])}
      />
    );
  }
  if (!board.data || !list || !catalogue.data || !draft)
    return <LoadingEditor {...(board.data ? { board: board.data } : {})} />;
  return (
    <LiveEditorScreen
      board={board.data}
      screens={list}
      screenId={chosen}
      saved={savedScreen}
      applied={applied.data ?? null}
      catalogue={catalogue.data.widgets}
      preview={preview}
      zone={zone}
      connectionUnknown={board.isError}
      onSelectScreen={(id) => void navigate({ to: ".", search: { screen: id } as never })}
      onCreated={(id) => void navigate({ to: ".", search: { screen: id } as never, replace: true })}
    />
  );
}

const HEADING = {
  eyebrow: "Boards",
  title: "Editor",
  lead: "The layout editor for one screen of a board.",
};

/** `/boards/<id>?screen=<screen id>`: the layout editor for one screen of a board (spec 230 AC-6), behind a session. */
export function EditorPage({ preview = true }: { preview?: boolean }) {
  return (
    <Guarded heading={HEADING}>
      <Editor preview={preview} />
    </Guarded>
  );
}
