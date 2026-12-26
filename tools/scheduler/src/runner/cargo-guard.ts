// Judgement of the cargo guard (spec 511 AC-1): refuses a Cargo output directory outside the stage's worktree.
import { realpathSync } from "node:fs";
import { dirname, join, resolve, basename } from "node:path";

function within(root: string, p: string): boolean {
  return p === root || p.startsWith(root.endsWith("/") ? root : root + "/");
}

function realWithRest(p: string): string {
  let cur = p;
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(cur), ...rest.reverse());
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return p;
      rest.push(basename(cur));
      cur = parent;
    }
  }
}

function lies(worktree: string, cwd: string, path: string): boolean {
  const wt = resolve(worktree);
  const abs = resolve(cwd, path);
  if (within(wt, abs)) return true;
  let realWt: string;
  try {
    realWt = realpathSync(wt);
  } catch {
    return false;
  }
  return within(realWt, realWithRest(abs));
}

function unquote(s: string): string {
  if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) return s.slice(1, -1);
  return s;
}

function configPath(value: string): { setting: string; path: string } | null {
  const m = /^\s*build\.(target-dir|build-dir)\s*=\s*([\s\S]*?)\s*$/.exec(value);
  if (!m) return null;
  return { setting: `--config build.${m[1]}`, path: unquote(m[2]!) };
}

export function cargoTargetRefusal(argv: string[], env: Record<string, string | undefined>, cwd: string): string | null {
  const worktree = env.PANELATOR_WORKTREE;
  if (!worktree) return null;
  const settings: { setting: string; path: string }[] = [];
  for (const name of ["CARGO_TARGET_DIR", "CARGO_BUILD_TARGET_DIR", "CARGO_BUILD_BUILD_DIR"]) {
    const v = env[name];
    if (v) settings.push({ setting: name, path: v });
  }
  const end = argv.indexOf("--");
  const args = end < 0 ? argv : argv.slice(0, end);
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    let v: string | undefined;
    let kind: "dir" | "config" | null = null;
    if (a === "--target-dir") { v = args[++i]; kind = "dir"; }
    else if (a.startsWith("--target-dir=")) { v = a.slice(13); kind = "dir"; }
    else if (a === "--config") { v = args[++i]; kind = "config"; }
    else if (a.startsWith("--config=")) { v = a.slice(9); kind = "config"; }
    if (!v) continue;
    if (kind === "dir") settings.push({ setting: "--target-dir", path: v });
    else {
      const c = configPath(v);
      if (c && c.path) settings.push(c);
    }
  }
  for (const s of settings) {
    if (!lies(worktree, cwd, s.path)) {
      return `panelator cargo guard: ${s.setting} names ${resolve(cwd, s.path)}, outside the worktree ${worktree} (stage ${env.PANELATOR_ACTOR || "-"}, run ${env.PANELATOR_RUN_ID || "-"}); build output stays in the worktree (AGENTS.md, spec 511)`;
    }
  }
  return null;
}
