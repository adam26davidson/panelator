import { OVERRUNS } from "@panelator/simulator";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { draftTotals, useAssets } from "@/entities/asset";
import { announcement } from "@/entities/board";
import { screenScene, useDraftStore } from "@/entities/screen";
import { MODULE_TABLE } from "@/entities/widget";
import { configKey, splitProblems } from "@/features/save-apply";
import type { AppliedScreen, Asset, BoardReports, Panel, WidgetManifest } from "@/shared/api";
import { Button, Dot, type LedPanelHandle, type Look, Message, Segmented, useLook } from "@/shared/ui";
import type { ZoneState } from "../model/boardEnvironment";
import { imageKeysOf } from "../model/images";
import { isOnBoard, type PreviewEntry } from "../model/previewLog";
import { type PreviewImagesInput, usePreview } from "../model/usePreview";
import { AddControl } from "./AddControl";
import { Inspector } from "./Inspector";
import { Layers } from "./Layers";
import { LogPanel } from "./LogPanel";
import { PanelEditor } from "./PanelEditor";
import { StoppedSummary } from "./StoppedSummary";

export type View = "draft" | "applied";
/** Spec 378 AC-19's line: static text, because the engine does not emulate overruns. */
export const BUDGET_COPY =
  "The preview does not apply the board's per-call time budget, so a widget that is too slow for the board still runs here.";

const VIEW_LABEL = { draft: "Draft", applied: "Applied" } as const;
const LOOK_LABEL = { led: "LED look", raw: "Raw pixels" } as const;

const Name = ({ children }: { children: string }) => (
  <span className="font-mono font-semibold text-text wrap-anywhere">{children}</span>
);

/** Spec 249 AC-5's line: static text about the preview's timezone, never a live region or a control. */
function ZoneLine({ zone }: { zone: ZoneState }) {
  if (zone.kind === "pending") return null;
  if (zone.kind === "board")
    return (
      <p data-zone-line="" className="min-w-[0px] text-sm text-muted">
        Board timezone: <Name>{zone.zone}</Name>
      </p>
    );
  return (
    <p data-zone-line="" className="flex min-w-[0px] gap-2 text-sm text-text">
      <span className="flex h-[1lh] flex-none items-center">
        <Dot look="warn" />
      </span>
      {zone.kind === "unknown" ? (
        <span>
          <Name>{zone.zone}</Name> is not known to this browser or the backend, so the preview shows it as UTC.
        </span>
      ) : (
        <span>
          The board's timezone could not be read, so the preview shows your browser's timezone,{" "}
          <Name>{zone.browser}</Name>. Open the editor again to retry.
        </span>
      )}
    </p>
  );
}

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/**
 * The editing surface of the layout editor (spec 230 AC-8 to AC-14): the view controls, the panel with the live
 * preview and its overlay, the add control, the layers list and the inspector. The draft lives in the draft store.
 * `preview` false leaves the panel unlit (stories and unit tests, which do not run the engine).
 */
export function ScreenEditor({
  catalogue,
  applied,
  boardPanel,
  boardName,
  screenName,
  view,
  onView,
  preview = true,
  startAddOpen = false,
  initialLook,
  zone,
  board,
  chooser,
  loadFrames,
  still,
  reports,
  following = true,
  failure = null,
  connected = true,
  firmwareVersion,
  previewEntries,
}: {
  /** The board's id: the images and the pickers' chooser are the board's (spec 379). */
  board: string;
  /** The chooser's body, the board's library without delete; a widget imports no widget, so the page gives it. */
  chooser: (onChoose: (asset: Asset) => void) => ReactNode;
  /** The frames request; stories give their own. */
  loadFrames?: PreviewImagesInput["load"];
  /** What the board reported (spec 382); without it the editor shows no error and an unread `Board` source. */
  reports?: BoardReports;
  /** Whether the live stream is followed; when it is not, the reports are read every 15 seconds. */
  following?: boolean;
  /** The failure of the last read of the reports. */
  failure?: { code: string; message: string } | null;
  /** Whether the board is connected. */
  connected?: boolean;
  /** The board's firmware version, which the copy for a missing widget names. */
  firmwareVersion?: string;
  /** Stories: the preview's entries of the selected placement, in place of the module's. */
  previewEntries?: readonly PreviewEntry[];
  /** Stories: a frame of fixed pixels (`width * height * 3` bytes of the panel) drawn in place of the engine's. */
  still?: Uint8Array;
  catalogue: WidgetManifest[];
  applied: AppliedScreen | null;
  boardPanel: Panel;
  boardName: string;
  screenName: string;
  view: View;
  onView: (view: View) => void;
  preview?: boolean;
  startAddOpen?: boolean;
  /** The look when none is remembered (stories). */
  initialLook?: Look;
  /** What the editor knows of the board's timezone (spec 249). */
  zone: ZoneState;
}) {
  const draft = useDraftStore((s) => s.draft);
  const selectedId = useDraftStore((s) => s.selected);
  const problems = useDraftStore((s) => s.problems);
  const openings = useDraftStore((s) => s.openings);
  const [look, setLook] = useLook(initialLook);
  const [support, setSupport] = useState<{ scale: number; reason: string | null }>({ scale: 1, reason: null });
  const [said, say] = useState("");
  const handle = useRef<LedPanelHandle | null>(null);
  const panelId = useId();
  const captionId = useId();

  const showing = view === "applied" && applied ? applied.config : draft?.config;
  const editable = view === "draft";
  const imageKeys = useMemo(() => imageKeysOf(catalogue), [catalogue]);
  const hasImages = [...(draft?.config.placements ?? []), ...(showing?.placements ?? [])].some(
    (p) => imageKeys(p).length > 0,
  );
  const assets = useAssets(board, hasImages);
  const { error, again, notes, imageError } = usePreview(
    showing ?? { panel: boardPanel, placements: [] },
    handle,
    preview && showing !== undefined,
    zone,
    hasImages ? { board, catalogue, list: assets.data, ...(loadFrames ? { load: loadFrames } : {}) } : undefined,
    { view: view === "applied" && applied ? "applied" : "draft", openings },
  );
  // Each note is said once per placement and note, not on every rebuild (AC-15).
  const noted = useRef(new Set<string>());
  useEffect(() => {
    const fresh: string[] = [];
    for (const [id, note] of Object.entries(notes)) {
      const k = `${id}:${note}`;
      if (noted.current.has(k)) continue;
      noted.current.add(k);
      fresh.push(`${id}: ${note}.`);
    }
    if (fresh.length > 0) say(fresh.join(" "));
    for (const k of [...noted.current])
      if (!Object.entries(notes).some(([id, note]) => `${id}:${note}` === k)) noted.current.delete(k);
  }, [notes]);
  // An error the page had not shown is said once; a stream opening again with the same errors says nothing (AC-10).
  const errors = reports?.errors;
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const ids = (errors ?? []).map((e) => e.placement);
    const fresh = ids.filter((id) => !announced.current.has(id));
    for (const id of fresh) announced.current.add(id);
    for (const id of [...announced.current]) if (!ids.includes(id)) announced.current.delete(id);
    if (fresh.length > 0) say(fresh.map(announcement).join(" "));
  }, [errors]);
  const totals = useMemo(
    () => draftTotals(draft?.config.placements ?? [], imageKeys, assets.data),
    [draft, imageKeys, assets.data],
  );
  const missing = useMemo(
    () => new Set(showing && !still ? screenScene(showing, MODULE_TABLE).missing : []),
    [showing, still],
  );
  useEffect(() => {
    if (still) handle.current?.draw(still);
  }, [still]);
  if (!draft || !showing) return null;

  const split = splitProblems(problems);
  const counts = new Map<string, number>();
  for (const q of split.placements) {
    const id = draft.config.placements[q.index]?.id;
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const selectedIndex = draft.config.placements.findIndex((p) => p.id === selectedId);
  const selected = editable ? draft.config.placements[selectedIndex] : undefined;
  const fieldProblems: Record<string, string> = {};
  const configProblems: { key: string | null; message: string }[] = [];
  for (const q of split.placements.filter((x) => x.index === selectedIndex)) {
    const key = configKey(q.rest);
    if (key !== undefined) configProblems.push({ key, message: q.message });
    else fieldProblems[q.rest.slice(1)] = q.message;
  }

  const placements = showing.placements;
  // AC-12: shown in `Applied` when the screen has the id; in `Draft` when the draft has it and it is on the board.
  const stoppedErrors = errors ?? [];
  const shown = new Set(
    stoppedErrors
      .map((e) => e.placement)
      .filter((id) => {
        const p = placements.find((x) => x.id === id);
        return p !== undefined && (!editable || isOnBoard(p, applied ?? undefined));
      }),
  );
  const name =
    `${VIEW_LABEL[view]}${view === "applied" ? " screen" : ""} of ${screenName}, ${showing.panel.width} by ${showing.panel.height} LEDs, ${placements.length} ${placements.length === 1 ? "widget" : "widgets"}` +
    (shown.size > 0 ? `, stopped by the board: ${[...shown].join(", ")}` : "");
  const differs = draft.config.panel.width !== boardPanel.width || draft.config.panel.height !== boardPanel.height;
  const ledDisabled = support.reason !== null;
  return (
    <div className="flex flex-col gap-8">
      {stoppedErrors.length > 0 && (
        <StoppedSummary errors={stoppedErrors} applied={applied} shown={shown} firmware={firmwareVersion} />
      )}
      <div aria-live="polite" className="sr-only">
        {said}
      </div>
      <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-inspector)] desktop:grid-rows-[auto_1fr]">
        <div className="flex min-w-[0px] flex-col gap-3 desktop:col-start-1 desktop:row-start-1">
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-3 tablet:grid tablet:grid-cols-[auto_minmax(0,1fr)_auto] tablet:items-center tablet:gap-x-6 tablet:gap-y-2">
              <Segmented
                label="Show on the panel"
                options={["Draft", "Applied"]}
                value={VIEW_LABEL[view]}
                disabled={applied ? undefined : "Applied"}
                onChange={(v) => onView(v === "Draft" ? "draft" : "applied")}
              />
              {zone.kind !== "pending" && (
                <div
                  className={
                    zone.kind === "unknown" || zone.kind === "unread" ? "tablet:col-span-3 tablet:row-start-2" : ""
                  }
                >
                  <ZoneLine zone={zone} />
                </div>
              )}
              <div className="tablet:col-start-3 tablet:row-start-1">
                <Segmented
                  label="Look"
                  options={["LED look", "Raw pixels"]}
                  value={LOOK_LABEL[ledDisabled ? "raw" : look]}
                  disabled={ledDisabled ? "LED look" : undefined}
                  onChange={(v) => setLook(v === "LED look" ? "led" : "raw")}
                />
              </div>
              {OVERRUNS === "not-emulated" && (
                <p data-budget-line="" className="text-sm text-muted tablet:col-span-3">
                  {BUDGET_COPY}
                </p>
              )}
            </div>
            {!applied && (
              <p className="text-sm text-muted">Applied is unavailable: nothing has been applied to this board yet.</p>
            )}
            {view === "applied" && applied && (
              <p className="text-sm text-muted">
                <strong className="font-semibold text-text">What the board was last sent</strong>, applied{" "}
                {time(applied.applied_at)}. Read-only: switch to Draft to edit.
              </p>
            )}
            {support.reason && <p className="text-sm text-muted">{support.reason}</p>}
          </div>
          {differs && (
            <Message tone="warn" role="alert" title="This screen is for another panel size">
              <p className="text-sm text-muted">
                It is laid out for a {draft.config.panel.width} × {draft.config.panel.height} panel; {boardName} is{" "}
                {boardPanel.width} × {boardPanel.height}. Apply will be refused until they match. You are editing it at
                its own size.
              </p>
            </Message>
          )}
          <PanelEditor
            id={panelId}
            panel={showing.panel}
            placements={placements}
            missing={missing}
            catalogue={catalogue}
            selected={editable ? selectedId : null}
            editable={editable}
            look={look}
            label={name}
            describedBy={captionId}
            handle={handle}
            onSupport={setSupport}
            say={say}
            notes={notes}
            stopped={shown}
          />
          <p id={captionId} className="text-sm text-muted">
            {showing.panel.width} × {showing.panel.height} LEDs.
            {editable &&
              " Drag a widget to move it, drag its corner handle to resize. On the panel: arrow keys move by 1 LED, Shift + arrow by 8; Alt + arrow resizes."}
          </p>
          {error && (
            <div role="alert" className="flex flex-col gap-2 rounded-md border-(length:--line) border-danger p-4">
              <p className="font-semibold text-danger">The preview stopped</p>
              <p className="text-sm">Editing still works; the preview runs again on your next change.</p>
              <p className="text-sm font-semibold">What the engine reported</p>
              <pre className="overflow-x-auto rounded-sm bg-surface p-2 font-mono text-sm whitespace-pre-wrap">
                {error}
              </pre>
              <div>
                <Button variant="secondary" onClick={again}>
                  Run again
                </Button>
              </div>
            </div>
          )}
          {imageError && (
            <div role="alert" className="flex flex-col gap-2 rounded-md border-(length:--line) border-danger p-4">
              <p className="font-semibold text-danger">An image could not be loaded</p>
              <p className="text-sm">
                The rest of the screen runs. <span className="font-mono">{imageError.placements.join(", ")}</span> is
                shown without its image
                {imageError.images.length > 0 && (
                  <>
                    , <span className="font-mono">{imageError.images.join(", ")}</span>
                  </>
                )}
                .
              </p>
              <p className="text-sm font-semibold">What the backend reported</p>
              <pre className="overflow-x-auto rounded-sm bg-surface p-2 font-mono text-sm whitespace-pre-wrap">
                {imageError.message}
              </pre>
              <div>
                <Button variant="secondary" onClick={again}>
                  Run again
                </Button>
              </div>
            </div>
          )}
          <AddControl
            config={draft.config}
            catalogue={catalogue}
            startOpen={startAddOpen}
            disabledReason={editable ? null : "Switch to Draft to add widgets."}
            onAdded={(id, x, y) => {
              say(`${id} added at x ${x}, y ${y}.`);
              document.getElementById(panelId)?.focus();
            }}
          />
        </div>
        <div className="grid min-w-[0px] gap-8 tablet:grid-cols-[var(--size-side)_1fr] desktop:col-start-2 desktop:row-span-2 desktop:row-start-1 desktop:grid-cols-1 desktop:content-start">
          <Layers
            placements={placements}
            catalogue={catalogue}
            missing={missing}
            selected={editable ? selectedId : null}
            problemCounts={counts}
            selectable={editable}
            stopped={shown}
            say={say}
          />
          <div className="flex flex-col gap-6">
            <Inspector
              placement={selected}
              catalogue={catalogue}
              fieldProblems={fieldProblems}
              configProblems={configProblems}
              readOnlyView={!editable}
              say={say}
              images={{ board, boardName, totals, chooser }}
            />
          </div>
        </div>
        <LogPanel
          placement={selected?.id}
          reports={reports}
          following={following}
          failure={failure}
          connected={connected}
          applied={applied}
          onBoard={selected ? isOnBoard(selected, applied ?? undefined) : false}
          firmware={firmwareVersion}
          {...(previewEntries ? { previewEntries } : {})}
          className="desktop:col-start-1 desktop:row-start-2"
        />
      </div>
    </div>
  );
}
