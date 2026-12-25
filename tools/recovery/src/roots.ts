// The root-path rules the inventory (spec 431 AC-7) and the plan command (spec 442 AC-5) share. Pure: no file is touched.
/** True when a named root must be refused: not a plain absolute path, `/`, home or an ancestor of it, or nested in another root. */
export function rootsRefused(paths: string[], homes: Array<string | undefined>): boolean {
  const hs = homes.filter((h): h is string => typeof h === "string" && h.length > 0);
  for (const p of paths) {
    if (!p.startsWith("/") || p === "/" || p.endsWith("/") || p.includes("//") || p.split("/").some((s) => s === "." || s === "..")) return true;
    for (const h of hs) if (p === h || h.startsWith(`${p}/`)) return true;
  }
  for (let i = 0; i < paths.length; i++) for (let j = 0; j < paths.length; j++) {
    if (i !== j && (paths[i] === paths[j] || paths[i]!.startsWith(`${paths[j]}/`))) return true;
  }
  return false;
}
