// The two things that touch the board are behind interfaces the tests fake (spec 106 AC-17); the Docker
// implementations are in docker.ts.
export interface ToolResult {
  ok: boolean;
  output: string;
  /** The host note (spec 494) when the harness stopped the docker command at its limit; absent otherwise. */
  note?: string;
}

/** An image written beside the build's, at an offset of flash. */
export interface ExtraImage {
  offset: number;
  file: string;
}

export interface Flasher {
  /** The flasher's chip query: does the board answer in download mode? */
  chipQuery(port: string): Promise<ToolResult>;
  /** Flashes the files of `<dir>/flasher_args.json` at its offsets, without resetting the board. */
  flash(port: string, dir: string, extra?: ExtraImage): Promise<ToolResult>;
  /** Writes one image alone and resets the board into it (the developer's net-config). */
  writeImage(port: string, image: ExtraImage): Promise<ToolResult>;
}
