import { useEffect, useState } from "react";
import { PixelLogo } from "./PixelLogo";

type Animation = { frames: number[][][]; frameDurationMs: number };

/** Use a fresh key for an explicit replay. Changing theme never resets the clock. */
export function PixelEntrance({ animation }: { animation: Animation }) {
  const [frame, setFrame] = useState<number[][]>();
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (preference.matches) return;
    let request: number;
    const start = performance.now();
    function draw(now: number) {
      const index = Math.floor(Math.max(0, now - start) / animation.frameDurationMs);
      const next = animation.frames[index];
      setFrame(next);
      if (next) request = requestAnimationFrame(draw);
    }
    function finish() {
      cancelAnimationFrame(request);
      setFrame(undefined);
    }
    draw(start);
    preference.addEventListener("change", finish);
    return () => {
      cancelAnimationFrame(request);
      preference.removeEventListener("change", finish);
    };
  }, [animation]);

  if (!frame) return <PixelLogo />;
  // Draw full frames so transparent pixels clear the previous artwork.
  const paths = ["", "", ""];
  for (const [y, row] of frame.entries()) {
    for (const [x, role] of row.entries()) {
      if (role) paths[role] += `M${x} ${y}h1v1h-1Z`;
    }
  }
  return (
    <span className="px-logo">
      <svg role="img" aria-label="Panelator" viewBox="0 0 36 17" shapeRendering="crispEdges">
        <title>Panelator</title>
        <path d={paths[1]} fill="var(--panelator-primary)" />
        <path d={paths[2]} fill="var(--panelator-secondary)" />
      </svg>
    </span>
  );
}
