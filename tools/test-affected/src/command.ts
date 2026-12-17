import type { Selection } from "./select.ts";

/** The vitest command of a selection (spec 278 AC-9), or undefined when the mode runs none. Starts no process. */
export function vitestRun(
  selection: Selection,
  env: NodeJS.ProcessEnv,
): { cmd: string; args: string[]; env: NodeJS.ProcessEnv } | undefined {
  const base = ["exec", "vitest", "run"];
  let args: string[];
  if (selection.mode === "full") args = base;
  else if (selection.mode === "affected" && selection.files.length > 0) {
    args = [...base, ...selection.projects.flatMap((p) => ["--project", p]), ...selection.files];
  } else return undefined;
  const copy = { ...env };
  delete copy.PANELATOR_TEST_PART;
  return { cmd: "pnpm", args, env: copy };
}
