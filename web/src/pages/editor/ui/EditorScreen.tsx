import { useQueryClient } from "@tanstack/react-query";
import { Link, useBlocker } from "@tanstack/react-router";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { type BoardReportsState, useBoardReports } from "@/entities/board";
import { type Status, statusOf, useDraftStore } from "@/entities/screen";
import { type Message, SaveMessage, StatusBar, useSaveApply } from "@/features/save-apply";
import type { AppliedScreen, Board, Screen, ScreenSummary, WidgetManifest } from "@/shared/api";
import { Connection, type Look, SettingsLink, Tag, WideColumn } from "@/shared/ui";
import { AssetLibrary } from "@/widgets/asset-library";
import { ScreenEditor, type View, type ZoneState } from "@/widgets/screen-editor";

const LEAVE = "Leave this screen? Your unsaved changes will be lost.";

/** The head: the back link and connection, the screen's name, and the screen select when there are several. */
function Head({
  board,
  name,
  isNew,
  screens,
  screenId,
  onSelect,
  unknown,
}: {
  board: Board;
  unknown?: boolean;
  name: string;
  isNew: boolean;
  screens: ScreenSummary[];
  screenId: string | null;
  onSelect: (id: string) => void;
}) {
  return (
    <div className="flex flex-col gap-3 tablet:flex-row tablet:items-end tablet:justify-between tablet:gap-6">
      <div className="flex min-w-[0px] flex-col gap-2">
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Link
            to="/boards"
            className="-ml-1 inline-flex min-h-tap items-center gap-1 rounded-sm px-1 font-mono text-base font-semibold text-accent underline decoration-1 underline-offset-4 hover:text-accent-hover"
          >
            <span aria-hidden="true" className="font-sans text-xl leading-none">
              ‹
            </span>
            {board.name}
            <span className="sr-only">, all boards</span>
          </Link>
          <Connection connected={board.connected} unknown={unknown ?? false} />
          <SettingsLink id={board.id} name={board.name} />
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <h1 tabIndex={-1} className="text-xl font-bold leading-tight tablet:text-2xl">
            {name}
          </h1>
          {isNew && <Tag>new, not saved yet</Tag>}
        </div>
      </div>
      {screens.length > 1 && (
        <label className="flex flex-col gap-1 tablet:w-[240px]">
          <span className="text-sm text-muted">Screen</span>
          <select
            value={screenId ?? ""}
            onChange={(e) => onSelect(e.target.value)}
            className="min-h-tap rounded-sm border-(length:--line) border-border-strong bg-bg px-3 text-base text-text"
          >
            {screens.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

/**
 * The editor with its data in hand (spec 230 AC-6 to AC-18): the head, the status bar, the messages and the editing
 * surface. The draft is in the draft store; this view reads it, never the queries' data, for what is being edited.
 */
export function EditorScreen({
  board,
  screens,
  screenId,
  saved,
  applied,
  catalogue,
  onSelectScreen,
  onCreated,
  preview = true,
  initialMessage = null,
  initialView = "draft",
  initialLook,
  startAddOpen,
  zone = { kind: "pending" },
  connectionUnknown = false,
  loadFrames,
  still,
  reports,
  onReadReports,
  previewEntries,
}: {
  board: Board;
  screens: ScreenSummary[];
  screenId: string | null;
  saved: Screen | null;
  applied: AppliedScreen | null;
  catalogue: WidgetManifest[];
  onSelectScreen: (id: string) => void;
  onCreated: (id: string) => void;
  preview?: boolean;
  initialMessage?: Message | null;
  initialView?: View;
  initialLook?: Look;
  startAddOpen?: boolean;
  /** What the editor knows of the board's timezone (spec 249); pending leaves the preview unlit. */
  zone?: ZoneState;
  /** The board's last refresh failed: the connection reads unknown until one succeeds. */
  connectionUnknown?: boolean;
  /** The frames request of the preview; stories give their own. */
  loadFrames?: ComponentProps<typeof ScreenEditor>["loadFrames"];
  still?: ComponentProps<typeof ScreenEditor>["still"];
  /** What the board reported and whether it is followed (spec 382); the page gives it, a story gives fixed reports. */
  reports?: BoardReportsState;
  /** Called after an apply that succeeded: reads the reports at once when they are not followed (AC-13). */
  onReadReports?: () => void;
  /** Stories: the preview's entries of the selected placement. */
  previewEntries?: ComponentProps<typeof ScreenEditor>["previewEntries"];
}) {
  const draft = useDraftStore((s) => s.draft);
  const client = useQueryClient();
  const [view, setView] = useState<View>(initialView);
  const status: Status = draft ? statusOf(draft, saved, applied) : "Unsaved changes";
  const unsaved = status === "Unsaved changes";
  const sa = useSaveApply({
    board: board.id,
    boardName: board.name,
    unsaved,
    onCreated,
    onApplied: (r) => {
      if (r.pushed) setView("applied");
      onReadReports?.();
    },
    initial: initialMessage,
  });

  // Leaving through the app's links asks first (AC-16); the screen select asks for itself; a reload uses beforeunload.
  const isUnsaved = () => {
    const d = useDraftStore.getState().draft;
    if (!d) return false;
    const known = d.screenId ? client.getQueryData<Screen>(["screen", board.id, d.screenId]) : null;
    return statusOf(d, known, null) === "Unsaved changes";
  };
  const selectConfirmed = useRef(false);
  useBlocker({
    shouldBlockFn: ({ current, next }) => {
      // The flag covers one navigation: take it whatever the outcome, so it never lingers.
      const confirmedBySelect = selectConfirmed.current;
      selectConfirmed.current = false;
      if (!isUnsaved()) return false;
      const screenChanged =
        (current.search as { screen?: string }).screen !== (next.search as { screen?: string }).screen;
      if (current.pathname === next.pathname && !screenChanged) return false;
      if (confirmedBySelect && current.pathname === next.pathname) return false;
      return !window.confirm(LEAVE);
    },
    enableBeforeUnload: () => isUnsaved(),
  });
  useEffect(() => {
    if (draft) document.title = `${draft.name} · ${board.name} · panelator`;
  }, [draft, board.name]);

  if (!draft) return null;
  const select = (id: string) => {
    if (id === screenId) return;
    const asked = isUnsaved();
    if (asked && !window.confirm(LEAVE)) return;
    setView("draft");
    // Only a select that itself asked lets the blocker through, and only for this one navigation.
    selectConfirmed.current = asked;
    onSelectScreen(id);
  };
  return (
    <WideColumn>
      <Head
        board={board}
        name={draft.name}
        isNew={draft.screenId === null}
        screens={screens}
        screenId={screenId}
        onSelect={select}
        unknown={connectionUnknown}
      />
      <StatusBar
        status={status}
        isNew={draft.screenId === null}
        busy={sa.busy}
        stopped={reports?.reports?.errors.length ?? 0}
        onSave={sa.save}
        onApply={sa.apply}
      />
      {sa.message && <SaveMessage message={sa.message} boardName={board.name} onLoadSaved={sa.loadSaved} />}
      <ScreenEditor
        board={board.id}
        {...(loadFrames ? { loadFrames } : {})}
        {...(still ? { still } : {})}
        chooser={(onChoose) => <AssetLibrary board={board.id} onChoose={onChoose} onSurface />}
        catalogue={catalogue}
        applied={applied}
        boardPanel={board.panel}
        boardName={board.name}
        screenName={draft.name}
        zone={zone}
        view={view}
        onView={setView}
        preview={preview}
        startAddOpen={startAddOpen ?? (draft.screenId === null && draft.config.placements.length === 0)}
        {...(initialLook ? { initialLook } : {})}
        {...(reports?.reports ? { reports: reports.reports } : {})}
        following={reports?.following ?? true}
        failure={reports?.failure ?? null}
        connected={board.connected}
        {...(board.firmware_version ? { firmwareVersion: board.firmware_version } : {})}
        {...(previewEntries ? { previewEntries } : {})}
      />
    </WideColumn>
  );
}

/**
 * The editor of a board that follows the board's reports: the only place that calls `useBoardReports` (spec 382 AC-4),
 * once, whatever the board's connection. The stories render `EditorScreen` with fixed reports and open no stream.
 */
export function LiveEditorScreen(props: Omit<ComponentProps<typeof EditorScreen>, "reports" | "onReadReports">) {
  const { refresh, ...reports } = useBoardReports(props.board.id);
  return <EditorScreen {...props} reports={reports} onReadReports={refresh} />;
}
