// The note a HIL step carries when the harness stopped its docker command at its limit (spec 494): the run waited on
// the runner host, which is not known to be a failure of the board or of the diff. One function makes it.

export type HostStep = "reader" | "chip-query" | "erase-storage" | "flash" | "write-image" | "nvs-image" | "postgres";

/** `printed` is what the command wrote to its standard output and error; whitespace alone counts as nothing. */
export function hostNote(step: HostStep, limitSeconds: number, printed: string): string {
  const what = printed.trim() === "" ? "its container printed nothing" : "its container had printed output";
  return `host step slow: docker ${step} did not finish within ${Math.ceil(limitSeconds)} s and was stopped; ${what}`;
}
