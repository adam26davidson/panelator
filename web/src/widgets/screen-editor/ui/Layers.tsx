import { ROW_MARK } from "@/entities/board";
import { drawOrder, useDraftStore } from "@/entities/screen";
import { manifestFor } from "@/entities/widget";
import type { Placement, WidgetManifest } from "@/shared/api";
import { Dot, GroupHeading, Tag } from "@/shared/ui";

/** The layers list (spec 230 AC-10): every placement, front first in draw order, a listbox. */
export function Layers({
  placements,
  catalogue,
  missing,
  selected,
  problemCounts,
  selectable,
  stopped,
  say,
}: {
  placements: Placement[];
  catalogue: WidgetManifest[];
  missing: ReadonlySet<string>;
  selected: string | null;
  problemCounts: ReadonlyMap<string, number>;
  selectable: boolean;
  /** The placements the board stopped that are shown (spec 382 AC-12). */
  stopped: ReadonlySet<string>;
  say: (text: string) => void;
}) {
  const rows = drawOrder(placements).reverse();
  const choose = (p: Placement) => {
    useDraftStore.getState().select(p.id);
    const m = manifestFor(catalogue, p.widget);
    say(`${p.id} selected, ${m?.name ?? p.widget.name} at x ${p.x}, y ${p.y}, ${p.width} by ${p.height}.`);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!selectable || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    const at = rows.findIndex((p) => p.id === selected);
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) choose(next);
  };
  return (
    <section aria-labelledby="layers-heading" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <GroupHeading id="layers-heading">Layers</GroupHeading>
        <span className="text-sm text-muted">Front first</span>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted">No widgets yet.</p>
      ) : (
        <div
          role="listbox"
          aria-label="Layers"
          tabIndex={0}
          onKeyDown={onKeyDown}
          className="flex flex-col overflow-hidden rounded-md border-(length:--line) border-border"
        >
          {rows.map((p) => {
            const m = manifestFor(catalogue, p.widget);
            const on = selectable && p.id === selected;
            const problems = problemCounts.get(p.id) ?? 0;
            return (
              <div
                key={p.id}
                role="option"
                aria-selected={on}
                tabIndex={-1}
                onKeyDown={undefined}
                onClick={() => selectable && choose(p)}
                className={`relative flex min-h-tap cursor-pointer flex-col justify-center gap-1 border-b-(length:--line) border-border py-2 pr-3 pl-4 last:border-b-0 ${on ? "bg-accent-soft" : ""}`}
              >
                {on && <span aria-hidden="true" className="absolute inset-y-[0px] left-[0px] w-1 bg-select" />}
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold">{p.id}</span>
                  {stopped.has(p.id) && (
                    <span className="inline-flex items-center gap-2 font-sans text-sm font-semibold text-text">
                      <Dot look="danger" />
                      {ROW_MARK}
                    </span>
                  )}
                  {missing.has(p.id) && <Tag tone="warn">no preview</Tag>}
                  {!m && <Tag tone="warn">not in catalogue</Tag>}
                  {problems > 0 && <Tag tone="danger">{problems === 1 ? "1 problem" : `${problems} problems`}</Tag>}
                </span>
                <span className="text-sm text-muted">
                  {p.widget.name} {p.widget.version} · {p.width} × {p.height}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
