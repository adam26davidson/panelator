/** The repository paths a file's text names (spec 433 AC-1). Pure: reads no file. */

const JOIN = /["'`]\s*,\s*["'`]/g;
const TOKEN = /(?<![A-Za-z0-9_@.\/-])[A-Za-z0-9_@.\/-]*\/[A-Za-z0-9_@.-]*\.tsx?(?![A-Za-z0-9_-])/g;

function resolve(dir: string[], token: string): string | undefined {
  const out = [...dir];
  for (const seg of token.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return undefined;
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

export function namedPaths(file: string, text: string): string[] {
  const joined = text.replace(JOIN, "/");
  const dirs = file.split("/").slice(0, -1);
  const found = new Set<string>();
  for (const m of joined.matchAll(TOKEN)) {
    const token = m[0];
    if (token.startsWith("/")) continue;
    for (let n = dirs.length; n >= 0; n--) {
      const r = resolve(dirs.slice(0, n), token);
      if (r !== undefined) found.add(r);
    }
  }
  return [...found].sort();
}
