// Simulator, `loading`, with the Placements columns held (spec 443 AC-1, AC-2, section 6). It revises one thing in
// spec 115's design (specs/115-simulator-engine/design/): the horizontal places of the Placements table's columns in
// the `loading` state. Each rate cell holds the width of `00 Hz`, the widest rate the page can show, whatever it
// shows, so the dash of `loading` takes the room the rate will take. States: Default is `loading`; Running is drawn
// by the same components so that the two can be compared, and replaces nothing.
//
// The screen, the wide column, the panel view and the group heading are spec 115's kit, imported and not edited. The
// run bar and the readouts are not in the kit (spec 115's story file exports only its stories), so they are restated
// here; the only new markup is `Rate`.
import frame120 from "../../../sdk/conformance/golden/spike/tick-120.png";
import { Button, PageHeading } from "../../../web/src/shared/ui/index.ts";
import { GroupHeading, type Panel, PanelView, Screen, WideColumn } from "../../115-simulator-engine/design/sim-kit.tsx";
import "./design.css";

export default { title: "simulator-loading-columns" };

interface Placement {
  module: string;
  /** The rate the loaded module declares; unknown until it is loaded. */
  updateHz?: number;
  width: number;
  height: number;
}

type ViewState = { state: "loading" } | { state: "running"; tick: number; frame: string };

// What scenes/spike.json gives (the panel, the placements in their order and sizes) and what the three modules
// declare (the rates). The page reads all of it; nothing here is a constant of the app.
const PANEL: Panel = { width: 128, height: 64 };
const PLACEMENTS: Placement[] = [
  { module: "spike-image", updateHz: 30, width: 128, height: 64 },
  { module: "spike-clock", updateHz: 1, width: 64, height: 32 },
  { module: "spike-scroll", updateHz: 60, width: 128, height: 16 },
];

const STATE_TEXT = { loading: "Loading the simulator…", running: "Running" } as const;

function Dot({ state }: { state: ViewState["state"] }) {
  const look = state === "running" ? "border-ok bg-ok" : "border-border bg-border";
  return <span aria-hidden="true" className={`size-3 flex-none rounded-full border-(length:--line-focus) ${look}`} />;
}

/** State and tick on the left, the pause control at the right end. The bar keeps its height in every state. */
function RunBar({ view }: { view: ViewState }) {
  return (
    <div className="flex min-h-tap items-center gap-4">
      <p role="status" className="flex items-center gap-2 font-semibold">
        <Dot state={view.state} />
        {STATE_TEXT[view.state]}
      </p>
      {view.state !== "loading" && (
        <p className="flex items-baseline gap-2">
          <span className="text-sm text-muted">Tick</span>
          <span className="font-mono tabular-nums">{view.tick}</span>
        </p>
      )}
      {view.state !== "loading" && (
        <div className="ml-auto grid w-control flex-none">
          <Button variant="secondary">Pause</Button>
        </div>
      )}
    </div>
  );
}

/**
 * The reservation (spec 443 section 3). The element is as wide as `00 Hz` set in the cell's own type with tabular
 * figures, or as wide as what it shows when that is wider (it never is: a rate is 0 to 60). The width comes from a
 * `::before` box that holds the text `00 Hz`: it is a block, so it gives the element its width; it has no height,
 * so it adds no line; it is hidden, so it is not seen, not read out and not selected. It comes before the value, so
 * the element's baseline is the value's and the value starts at the cell's left edge on the row's baseline.
 * In the app this is the `data-rate-sizer` element of `Readouts` in web/src/pages/simulator/ui/SimulatorView.tsx.
 */
function Rate({ updateHz }: { updateHz?: number }) {
  return (
    <span
      data-rate-sizer
      className="inline-block before:invisible before:block before:h-[0px] before:overflow-hidden before:content-['00_Hz']"
    >
      {updateHz === undefined ? (
        <span className="text-muted">
          <span aria-hidden="true">–</span>
          <span className="sr-only">not loaded yet</span>
        </span>
      ) : (
        `${updateHz} Hz`
      )}
    </span>
  );
}

function Readouts({ panel, placements }: { panel: Panel; placements: Placement[] }) {
  return (
    <div className="grid content-start gap-8 tablet:grid-cols-[var(--size-side)_minmax(0,1fr)] desktop:grid-cols-1">
      <section className="flex flex-col gap-2">
        <GroupHeading>Panel</GroupHeading>
        <p className="font-mono text-lg leading-tight">
          {panel.width} × {panel.height} LEDs
        </p>
        <p className="text-sm text-muted">Raw pixels: one square per LED, no gaps and no glow.</p>
      </section>
      <section className="flex flex-col gap-2">
        <GroupHeading>Placements</GroupHeading>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b-(length:--line) border-border text-sm text-muted">
              <th scope="col" className="py-2 pr-4 font-semibold">
                Module
              </th>
              <th scope="col" className="py-2 pr-4 font-semibold">
                Rate
              </th>
              <th scope="col" className="py-2 font-semibold">
                Layer
              </th>
            </tr>
          </thead>
          <tbody>
            {placements.map((p) => (
              <tr key={p.module} className="border-b-(length:--line) border-border">
                <th scope="row" className="py-3 pr-4 font-mono text-sm font-normal">
                  {p.module}
                </th>
                <td className="py-3 pr-4 whitespace-nowrap tabular-nums">
                  <Rate updateHz={p.updateHz} />
                </td>
                <td className="py-3 whitespace-nowrap tabular-nums">
                  {p.width} × {p.height}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="text-sm text-muted">In drawing order, back to front.</p>
      </section>
    </div>
  );
}

function SimulatorView({ panel, placements, view }: { panel: Panel; placements: Placement[]; view: ViewState }) {
  const label = `LED panel, ${panel.width} by ${panel.height}, running the runtime spike's three widgets: a moving image, a clock and scrolling text`;
  return (
    <WideColumn>
      <PageHeading
        eyebrow="Runtime spike"
        title="Simulator"
        lead="The runtime spike's three widgets, running in your browser from the same WebAssembly modules the board runs."
      />
      <div className="grid gap-8 desktop:grid-cols-[minmax(0,1fr)_var(--size-side)]">
        <div className="flex min-w-[0px] flex-col gap-3">
          <PanelView panel={panel} frame={view.state === "loading" ? undefined : view.frame} label={label} />
          <RunBar view={view} />
        </div>
        <Readouts
          panel={panel}
          placements={view.state === "loading" ? placements.map((p) => ({ ...p, updateHz: undefined })) : placements}
        />
      </div>
    </WideColumn>
  );
}

const render = (view: ViewState) => (
  <Screen>
    <SimulatorView panel={PANEL} placements={PLACEMENTS} view={view} />
  </Screen>
);

/** `loading`: the panel's place held, unlit; no tick and no control; each rate a dash in a cell as wide as `00 Hz`. */
export const Default = () => render({ state: "loading" });

/** `running` (scene `spike`, tick 120), for the comparison of AC-2: the rates stand where the dashes stood. */
export const Running = () => render({ state: "running", tick: 120, frame: frame120 });
