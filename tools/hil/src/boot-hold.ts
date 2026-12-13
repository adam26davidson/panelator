// Holding the BOOT button (spec 235 AC-19). On the devkit the auto-program circuit pulls GPIO 0 low with EN high when
// DTR is asserted and RTS is not: the state esptool's reset sequence enters download mode with, here kept after boot.
// Releasing both lets go of the button and does not reset the board.

/** What the reader is told, one line each: the state of the two control lines. */
export const HOLD_LINES = "lines dtr=1 rts=0";
export const RELEASE_LINES = "lines dtr=0 rts=0";

export async function holdBoot(send: (command: string) => void, sleep: (ms: number) => Promise<void>, ms: number): Promise<void> {
  send(`${HOLD_LINES}\n`);
  try {
    await sleep(ms);
  } finally {
    send(`${RELEASE_LINES}\n`);
  }
}
