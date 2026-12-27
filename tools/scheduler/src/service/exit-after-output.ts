// Spec 527 AC-1: exit once everything written to stdout and stderr has been handed to the operating system.
// Node writes to a pipe asynchronously, and process.exit drops what is still queued.
const drained = (stream: NodeJS.WriteStream): Promise<void> =>
  new Promise<void>((resolve) => {
    try {
      // Write callbacks run in the order of the writes, so an empty write's callback follows the output before it.
      stream.write("", () => resolve());
    } catch {
      resolve();
    }
  });

export async function exitAfterOutput(code: number): Promise<never> {
  await Promise.all([drained(process.stdout), drained(process.stderr)]);
  return process.exit(code);
}
