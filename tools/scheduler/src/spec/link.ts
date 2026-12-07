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
