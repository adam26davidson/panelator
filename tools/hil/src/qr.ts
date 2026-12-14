// The QR code of a `portal` frame (spec 246 AC-4 d), decoded with jsQR (pinned in package.json).
import jsQRModule from "jsqr";
import type { Frame } from "./png.ts";

// The package is CommonJS: under Node's ESM the default import is its exports, which hold the function as `default` too.
type Decode = typeof jsQRModule.default;
const jsQR: Decode = (jsQRModule as unknown as { default?: Decode }).default ?? (jsQRModule as unknown as Decode);

const SCALE = 8;

/** The text of the QR code in the frame, or null when none decodes. Each pixel is blown up to a square with a white border. */
export function readQr(frame: Frame): string | null {
  const border = 4 * SCALE;
  const width = frame.width * SCALE + 2 * border;
  const height = frame.height * SCALE + 2 * border;
  const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < frame.height * SCALE; y++) {
    for (let x = 0; x < frame.width * SCALE; x++) {
      const src = (Math.floor(y / SCALE) * frame.width + Math.floor(x / SCALE)) * 3;
      const dst = ((y + border) * width + x + border) * 4;
      rgba[dst] = frame.data[src]!;
      rgba[dst + 1] = frame.data[src + 1]!;
      rgba[dst + 2] = frame.data[src + 2]!;
    }
  }
  return jsQR(rgba, width, height, { inversionAttempts: "dontInvert" })?.data ?? null;
}
