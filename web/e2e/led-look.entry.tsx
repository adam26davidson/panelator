// The browser half of the LED-look test (spec 230 AC-23): the shared panel view alone, bundled by Vite and mounted by the
// test with one fixed frame, so the pixels it draws can be read.
import { createRoot } from "react-dom/client";
import { LedPanel, type LedPanelHandle, type Look } from "../src/shared/ui/led-panel/LedPanel.tsx";

const PANEL = { width: 16, height: 8 };

export function mount(look: Look, containerWidth: number): void {
  const host = document.createElement("div");
  host.id = "led-host";
  host.style.width = `${containerWidth}px`;
  document.body.append(host);
  const handle: { current: LedPanelHandle | null } = { current: null };
  createRoot(host).render(<LedPanel panel={PANEL} look={look} label="LED panel" handle={handle} />);
  // One red LED at (1, 1), everything else dark.
  const frame = new Uint8Array(PANEL.width * PANEL.height * 3);
  frame.set([255, 0, 0], (1 * PANEL.width + 1) * 3);
  const draw = () => (handle.current ? handle.current.draw(frame) : setTimeout(draw, 20));
  setTimeout(draw, 50);
}
