import { useState } from "react";
import manifest from "../../../../../assets/brand/panelator/manifest.json";
import { PixelButton } from "./controls";
import { PixelEntrance } from "./PixelEntrance";
import { PixelLogo } from "./PixelLogo";
import "./theme.css";

export default { title: "shared/Logo" };

const files = import.meta.glob<{ frames: number[][][]; frameDurationMs: number }>(
  "../../../../../assets/brand/panelator/*.json",
  { eager: true, import: "default" },
);

function Gallery({ theme }: { theme: "wave" | "loop" }) {
  const [play, setPlay] = useState({ file: "", count: 0 });
  const animation = files[`../../../../../assets/brand/panelator/${play.file}`];
  return (
    <section data-pixel-theme={theme} style={{ display: "grid", gap: "1rem", padding: "2rem", justifyItems: "start" }}>
      {animation ? <PixelEntrance key={play.count} animation={animation} /> : <PixelLogo />}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "1rem" }}>
        {manifest.entrances.map(({ file, name }) => (
          <PixelButton key={file} variant="secondary" onClick={() => setPlay({ file, count: play.count + 1 })}>
            {name}
          </PixelButton>
        ))}
      </div>
    </section>
  );
}

export const Wave = () => <Gallery theme="wave" />;
export const Loop = () => <Gallery theme="loop" />;
