import { type ReactNode, useEffect, useState } from "react";
import { canResize, drawOrder, type Reorder, sizeBounds, useDraftStore } from "@/entities/screen";
import { manifestFor } from "@/entities/widget";
import { ConfigEditor, type ConfigProblem } from "@/features/config-form";
import type { Asset, Placement, WidgetManifest } from "@/shared/api";
import { Button, GroupHeading } from "@/shared/ui";

type Field = "x" | "y" | "width" | "height";

function NumberField({
  label,
  value,
  readOnly,
  problem,
  onCommit,
}: {
  label: string;
  value: number;
  readOnly: boolean;
  problem: string | undefined;
  onCommit: (n: number) => number;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text);
    if (text.trim() === "" || !Number.isFinite(n)) return setText(String(value));
    setText(String(onCommit(n)));
  };
  return (
    <label className="flex flex-col gap-1 text-sm font-semibold">
      {label}
      <input
        type="number"
        step={1}
        value={text}
        readOnly={readOnly}
        aria-invalid={problem ? true : undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && commit()}
        className={`min-h-tap w-full rounded-sm border-(length:--line) px-2 text-base font-normal ${readOnly ? "border-border bg-surface text-muted" : "border-border-strong bg-bg text-text"} ${problem ? "border-danger" : ""}`}
      />
      {problem && <span className="text-sm font-normal text-danger">{problem}</span>}
    </label>
  );
}

/** What the inspector tells the config form of the board (spec 379 AC-9). */
export interface ImageSupport {
  board: string;
  boardName: string;
  /** The draft's distinct frames together. */
  totals: { bytes: number; names: number };
  chooser: (onChoose: (asset: Asset) => void) => ReactNode;
}

/** The inspector (spec 230 AC-9, AC-10, AC-11): position and size, order, delete, then the config form. */
export function Inspector({
  placement,
  catalogue,
  fieldProblems,
  configProblems,
  readOnlyView,
  say,
  images,
}: {
  images?: ImageSupport | undefined;
  placement: Placement | undefined;
  catalogue: WidgetManifest[];
  fieldProblems: Partial<Record<Field, string>>;
  configProblems: ConfigProblem[];
  readOnlyView: boolean;
  say: (text: string) => void;
}) {
  const store = useDraftStore;
  const placements = useDraftStore((s) => s.draft?.config.placements);
  const order = drawOrder(placements ?? []);
  return (
    <section aria-labelledby="inspector-heading" className="flex flex-col gap-6">
      <GroupHeading id="inspector-heading">Selected widget</GroupHeading>
      {readOnlyView ? (
        <p className="text-muted">The applied screen is read-only. Switch to Draft to select and edit a widget.</p>
      ) : !placement ? (
        <p className="text-muted">Select a widget on the panel or in the layers to move it, resize it and set it up.</p>
      ) : (
        <InspectorBody
          placement={placement}
          manifest={manifestFor(catalogue, placement.widget)}
          position={order.findIndex((p) => p.id === placement.id)}
          count={order.length}
          fieldProblems={fieldProblems}
          configProblems={configProblems}
          say={say}
          store={store}
          images={images}
        />
      )}
    </section>
  );
}

function InspectorBody({
  placement: p,
  manifest,
  position,
  count,
  fieldProblems,
  configProblems,
  say,
  store,
  images,
}: {
  images: ImageSupport | undefined;
  placement: Placement;
  manifest: WidgetManifest | undefined;
  position: number;
  count: number;
  fieldProblems: Partial<Record<Field, string>>;
  configProblems: ConfigProblem[];
  say: (text: string) => void;
  store: typeof useDraftStore;
}) {
  const size = manifest?.size;
  const resizable = canResize(size);
  const bounds = sizeBounds(size);
  const now = () => store.getState().draft?.config.placements.find((q) => q.id === p.id) ?? p;
  const front = position === count - 1;
  const back = position === 0;
  const reorder = (how: Reorder) => {
    store.getState().reorder(p.id, how);
    const after = store.getState().draft?.config.placements ?? [];
    const rank = drawOrder(after).findIndex((q) => q.id === p.id);
    say(`${p.id} is now ${count - rank} of ${count} from the front.`);
  };
  const announce = (kind: "move" | "resize") => {
    const q = now();
    say(kind === "move" ? `${q.id} moved to x ${q.x}, y ${q.y}.` : `${q.id} resized to ${q.width} by ${q.height}.`);
  };
  const boundsText = bounds
    ? `Width ${bounds.min.width} to ${bounds.max.width}, height ${bounds.min.height} to ${bounds.max.height} (the widget's sizes).`
    : manifest
      ? "This widget has one size."
      : "Its size is kept as stored; it is not in the catalogue.";
  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="font-mono text-lg font-semibold">{p.id}</p>
        <p className="font-mono text-sm text-muted">
          {p.widget.namespace}/{p.widget.name} {p.widget.version}
        </p>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Position and size, in LEDs</legend>
        <div className="grid grid-cols-4 gap-2">
          <NumberField
            label="X"
            value={p.x}
            readOnly={false}
            problem={fieldProblems.x}
            onCommit={(n) => {
              store.getState().move(p.id, n, now().y);
              announce("move");
              return now().x;
            }}
          />
          <NumberField
            label="Y"
            value={p.y}
            readOnly={false}
            problem={fieldProblems.y}
            onCommit={(n) => {
              store.getState().move(p.id, now().x, n);
              announce("move");
              return now().y;
            }}
          />
          <NumberField
            label="Width"
            value={p.width}
            readOnly={!resizable}
            problem={fieldProblems.width}
            onCommit={(n) => {
              store.getState().resize(p.id, n, now().height, size);
              announce("resize");
              return now().width;
            }}
          />
          <NumberField
            label="Height"
            value={p.height}
            readOnly={!resizable}
            problem={fieldProblems.height}
            onCommit={(n) => {
              store.getState().resize(p.id, now().width, n, size);
              announce("resize");
              return now().height;
            }}
          />
        </div>
        <p className="text-sm text-muted">{boundsText}</p>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 font-semibold">Order</legend>
        <div className="grid grid-cols-2 gap-3">
          <Button variant="secondary" disabled={front} onClick={() => reorder("front")}>
            To front
          </Button>
          <Button variant="secondary" disabled={front} onClick={() => reorder("forward")}>
            Forward
          </Button>
          <Button variant="secondary" disabled={back} onClick={() => reorder("backward")}>
            Backward
          </Button>
          <Button variant="secondary" disabled={back} onClick={() => reorder("back")}>
            To back
          </Button>
        </div>
      </fieldset>
      <Button
        variant="danger"
        onClick={() => {
          store.getState().remove(p.id);
          say(`${p.id} deleted.`);
        }}
      >
        Delete {p.id}
      </Button>
      <ConfigEditor
        key={p.id}
        schema={manifest?.config_schema}
        config={p.config}
        problems={configProblems}
        onChange={(config) => store.getState().setConfig(p.id, config)}
        pickers={
          manifest
            ? {
                abi: manifest.abi,
                ...(images
                  ? {
                      image: {
                        board: images.board,
                        boardName: images.boardName,
                        placement: p.id,
                        width: p.width,
                        height: p.height,
                        totals: images.totals,
                        chooser: images.chooser,
                        announce: say,
                      },
                    }
                  : {}),
              }
            : undefined
        }
      />
    </>
  );
}
