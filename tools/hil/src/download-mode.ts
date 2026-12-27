// The ROM's download mode as the console shows it after a reset (spec 528).

/** A line of the firmware's boot banner; a read of one ends a download-mode reading. */
export const BOOT_LINE = "panelator boot ";

export const isBootLine = (line: string): boolean => line.includes(BOOT_LINE);

/** The ROM's own banner, once surrounding whitespace is removed. */
export const isDownloadBanner = (line: string): boolean => line.trim() === "waiting for download";

export const REPEAT_NOTE = "the harness reset the board once more after it read the ROM's download banner";

/** The note for these console lines when they show the board in download mode, else null. */
export function downloadModeNote(lines: readonly string[]): string | null {
  const at = lines.findLastIndex(isDownloadBanner);
  if (at < 0 || lines.slice(at + 1).some(isBootLine)) return null;
  const rst = lines.slice(Math.max(0, at - 3), at).findLast((l) => l.startsWith("rst:"));
  return `the board is in the ROM's download mode: ${rst === undefined ? "" : `${rst} | `}waiting for download`;
}
