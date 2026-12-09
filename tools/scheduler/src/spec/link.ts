/** Spec 148 AC-2: the one rule for a spec path; schemas/scheduler/spec-path.json holds the same rule and a test keeps them equal. */
export const SPEC_PATH_PATTERN = "specs/[0-9]{3}-[a-z0-9][a-z0-9-]*/spec\\.md";
const SPEC_LINE = new RegExp(`^Spec:\\s*(${SPEC_PATH_PATTERN})\\s*$`, "m");

/** The spec path an issue body names, or null. Only `specs/NNN-slug/spec.md` is accepted. */
export function specPathFromIssueBody(body: string): string | null {
  const m = SPEC_LINE.exec(body);
  return m ? m[1] : null;
}

/** Spec 071 AC-4: the body with its `Spec:` line replaced by `Spec: <path>`; every other byte is kept, and a body with no line is returned as it is. */
export function withSpecPath(body: string, path: string): string {
  return body.replace(SPEC_LINE, (line, old: string) => line.replace(old, path));
}

const TRACK_LINE = /^Track:\s*correction\s*$/m;

/** Spec 200 AC-1: the issue's track: `correction` only with a `Track: correction` line and a valid `Spec:` line. */
export function trackFromIssueBody(body: string): "correction" | "spec-first" {
  return TRACK_LINE.test(body) && specPathFromIssueBody(body) !== null ? "correction" : "spec-first";
}

/** Spec 200 AC-1: the body with its `Spec:` line and its `Track:` line removed; every other byte is kept. */
export function withoutCorrectionTrack(body: string): string {
  return dropLine(dropLine(body, new RegExp(`^Spec:[ \\t]*${SPEC_PATH_PATTERN}[ \\t]*$`, "m")), /^Track:.*$/m);
}

/** The body without the first line `line` matches, and without that line's own line break. */
function dropLine(body: string, line: RegExp): string {
  const m = line.exec(body);
  if (!m) return body;
  const start = m.index, end = start + m[0].length;
  if (body[end] === "\n") return body.slice(0, start) + body.slice(end + 1);
  if (start > 0 && body[start - 1] === "\n") return body.slice(0, start - 1) + body.slice(end);
  return body.slice(0, start) + body.slice(end);
}
