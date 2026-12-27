/**
 * Spec 529: the mark `(maintainer answer, question #<id>)` as the scheduler's record checks read it. Between two of its
 * words stand spaces or tabs, or one line break (LF, optionally CR before it) with spaces or tabs around it, so a mark
 * that prose wrapping broke across two lines counts as the same mark on one line.
 */
const GAP = "(?:[ \\t]*\\r?\\n[ \\t]*|[ \\t]+)";
const markPattern = (id: string) => new RegExp(`\\(maintainer${GAP}answer,${GAP}question${GAP}#(${id})\\)`, "g");

/** The ids of every mark in the text, each once, ascending. */
export function markIds(text: string): number[] {
  return [...new Set([...text.matchAll(markPattern("\\d+"))].map((m) => Number(m[1])))].sort((a, b) => a - b);
}

/** Whether the text holds the mark of answer `id`. */
export function hasMark(text: string, id: number): boolean {
  return markIds(text).includes(id);
}

/**
 * The text each file's `git diff --unified=0` adds: the added lines of a hunk joined by `\n`, the hunks of a file by
 * `\n\n`, so a mark is read across neighbouring added lines and never across hunks or files.
 */
export function addedTextByFile(diff: string): Map<string, string> {
  const hunks = new Map<string, string[][]>();
  let current: string[][] | null = null;
  let header = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) {
      header = true;
      current = null;
    } else if (header && line.startsWith("+++ ")) {
      const path = line.slice(4);
      current = null;
      if (path !== "/dev/null") {
        current = [];
        hunks.set(path.replace(/^b\//, ""), current);
      }
    } else if (line.startsWith("@@")) {
      header = false;
      current?.push([]);
    } else if (!header && current && line.startsWith("+")) {
      current[current.length - 1]?.push(line.slice(1));
    }
  }
  return new Map([...hunks].map(([f, hs]) => [f, hs.map((h) => h.join("\n")).join("\n\n")]));
}
