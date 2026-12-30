import { useState } from "react";
import { PixelButton, PixelCard, PixelField, PixelSegments, PixelSelect, PixelSwitch } from "./controls";
import type { PixelTheme } from "./theme";

export default { title: "shared/Pixel controls" };

const modes = [
  { label: "LED", value: "led" },
  { label: "Raw", value: "raw" },
];

function Controls({ theme }: { theme: PixelTheme }) {
  const [mode, setMode] = useState("led");
  const [name, setName] = useState("Kitchen");
  const [saved, setSaved] = useState(false);
  const error = !name.trim() ? "Enter a board name." : undefined;
  return (
    <main data-pixel-theme={theme} style={{ minHeight: "100vh", padding: "var(--px-lg)" }}>
      <PixelCard
        aria-label="Board preferences"
        style={{
          maxWidth: "var(--px-dialog-max)",
          marginInline: "auto",
          display: "grid",
          gap: "var(--px-group-gap)",
        }}
      >
        <h1 style={{ font: "var(--px-title-size) / var(--px-title-line) var(--px-label)" }}>Board preferences</h1>
        <PixelField
          label="Board name"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            setSaved(false);
          }}
          error={error}
          hint="Shown in your list of boards."
        />
        <PixelSelect label="Timezone" defaultValue="Europe/Berlin">
          <option>Europe/Berlin</option>
          <option>Asia/Tokyo</option>
          <option>America/New_York</option>
        </PixelSelect>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PixelSegments label="Preview" options={modes} value={mode} onChange={setMode} />
          <PixelSwitch label="Show grid" />
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <PixelButton
            variant="secondary"
            onClick={() => {
              setName("Kitchen");
              setSaved(false);
            }}
          >
            Reset name
          </PixelButton>
          <PixelButton disabled={!!error} onClick={() => setSaved(true)}>
            Save name
          </PixelButton>
        </div>
        {saved && <p role="status">Saved {name}.</p>}
      </PixelCard>
    </main>
  );
}

export const Wave = () => <Controls theme="wave" />;
export const Loop = () => <Controls theme="loop" />;

function States({ theme }: { theme: PixelTheme }) {
  return (
    <main data-pixel-theme={theme} style={{ minHeight: "100vh", padding: "var(--px-lg)" }}>
      <PixelCard className="flex flex-col gap-6" style={{ maxWidth: "var(--px-dialog-max)", marginInline: "auto" }}>
        <PixelField label="Board name" error="Another board has this name." defaultValue="Kitchen" />
        <PixelSelect label="Timezone" disabled hint="Reconnect to change this setting.">
          <option>Europe/Berlin</option>
        </PixelSelect>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <PixelSwitch label="Show grid" defaultChecked />
          <PixelSwitch label="Live preview" disabled />
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <PixelButton variant="danger">Clear</PixelButton>
          <PixelButton busy>Saving…</PixelButton>
        </div>
      </PixelCard>
    </main>
  );
}

export const WaveStates = () => <States theme="wave" />;
export const LoopStates = () => <States theme="loop" />;
