export interface SerialOptions {
  /**
   * true: the reader pulses the board's reset line after opening, so the first boot is read from its start.
   * false (a soak read): DTR and RTS are left unasserted when the port opens, since on the CH34x bridge asserting
   * them resets the board, and nothing resets it.
   */
  reset: boolean;
  /** Set when a test resets the board it is reading (spec 224 AC-19): the same boot's console goes on. */
  again?: boolean;
}

export interface SerialSession {
  /** The next line, or null when none arrived within timeoutMs (or the stream ended). */
  nextLine(timeoutMs: number): Promise<string | null>;
  /**
   * Holds the BOOT button for `ms` without resetting the board (spec 235 AC-19), and returns after the release;
   * absent where the session cannot.
   */
  holdBoot?(ms: number): Promise<void>;
  /** Writes one line to the board's console (spec 246 AC-4 a); absent where the session cannot. */
  write?(line: string): Promise<void>;
  close(): Promise<void>;
}

export interface Serial {
  /** Resolves when the reader is attached to the port (it has printed its attach line), not when its container is spawned. */
  open(port: string, options: SerialOptions): Promise<SerialSession>;
}
