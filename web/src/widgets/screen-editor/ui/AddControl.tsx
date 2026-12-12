import { useState } from "react";
import { addBlockedReason, MAX_PLACEMENTS, useDraftStore } from "@/entities/screen";
import { MODULE_TABLE, moduleFor } from "@/entities/widget";
import type { ScreenConfig, WidgetManifest } from "@/shared/api";
import { Button } from "@/shared/ui";

/** The add control (spec 230 AC-8): the catalogue by name and version, an unavailable entry disabled with its reason. */
export function AddControl({
  config,
  catalogue,
  startOpen,
  disabledReason,
  onAdded,
}: {
  config: ScreenConfig;
  catalogue: WidgetManifest[];
  startOpen: boolean;
  /** Set while the applied screen is shown. */
  disabledReason: string | null;
  onAdded: (id: string, x: number, y: number) => void;
}) {
  const [open, setOpen] = useState(startOpen);
  const full = config.placements.length >= MAX_PLACEMENTS;
  const reason = disabledReason ?? (full ? "This screen holds 16 widgets, the most a board shows." : null);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          disabled={reason !== null}
          aria-expanded={open && reason === null}
          onClick={() => setOpen((o) => !o)}
        >
          + Add widget
        </Button>
        <p className="text-sm text-muted">{reason ?? `${config.placements.length} of ${MAX_PLACEMENTS} widgets`}</p>
      </div>
      {open && reason === null && (
        <div className="flex flex-col gap-3 rounded-md border-(length:--line) border-border bg-surface p-4">
          {config.placements.length === 0 && (
            <p>
              <strong>This screen is empty.</strong> Add a widget to place it on the panel; then move it, resize it and
              set it up.
            </p>
          )}
          <ul className="flex flex-col">
            {catalogue.map((m) => {
              const available = moduleFor(MODULE_TABLE, m) !== undefined;
              const blocked = addBlockedReason(config, m);
              const name = `${m.name} ${m.version}`;
              return (
                <li
                  key={`${m.namespace}/${m.name}/${m.version}`}
                  className="flex items-center justify-between gap-3 border-b-(length:--line) border-border py-3 last:border-b-0"
                >
                  <div className="flex flex-col">
                    <span>
                      <span className={`font-mono font-semibold ${available ? "" : "text-muted"}`}>{m.name}</span>{" "}
                      <span className="font-mono text-sm text-muted">{m.version}</span>
                    </span>
                    <span className="text-sm text-muted">
                      {!available
                        ? "No preview in this web app"
                        : blocked && blocked.startsWith("Needs")
                          ? blocked
                          : `${m.namespace} · ${m.size.default.width} × ${m.size.default.height} LEDs by default`}
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    aria-label={`Add ${name}`}
                    disabled={!available || blocked !== null}
                    onClick={() => {
                      const placement = useDraftStore.getState().add(m);
                      if (!placement) return;
                      setOpen(false);
                      onAdded(placement.id, placement.x, placement.y);
                    }}
                  >
                    Add
                  </Button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
