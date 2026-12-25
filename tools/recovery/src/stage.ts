// The bounded private staging directory of one run (spec 449 AC-12). Every write of a capture goes through here, so the
// scratch limits hold and a refused write is one error code. Files are mode 0600 and directories 0700 (the file-system
// functions create them so).
import { dirname, join } from "node:path";
import type { CaptureFs } from "./capture-fs.ts";

export interface Limits { max_scratch_bytes: number; max_scratch_inodes: number; max_entries: number; max_depth: number; file_attempts: number; store_attempts: number }

/** A failure of the run that the capture names: `scratch-limit` or `staging-write-failed`. */
export class RunError extends Error {
  readonly code: "scratch-limit" | "staging-write-failed";
  constructor(code: "scratch-limit" | "staging-write-failed") { super(code); this.code = code; }
}

export const MARKER = ".panelator-recovery-staging";

export interface StagedFile {
  write(buf: Uint8Array, length: number): void;
  /** Closes the file and returns its size. */
  close(): number;
  /** Closes and removes the file, giving back what it used. */
  abort(): void;
}

export interface Stage {
  readonly root: string;
  readonly setDir: string;
  readonly tmpDir: string;
  /** The path of a file of the set, given relative to the set's root. */
  pathOf(rel: string): string;
  /** Creates the directories above `rel` as needed, and the file, exclusively. */
  openFile(rel: string): StagedFile;
  /** Takes bytes of the scratch budget in advance (for a writer that is not this stage). */
  reserve(bytes: number): void;
  release(bytes: number): void;
  /** A new path in the run's own temporary directory, which holds no source name. */
  tmpName(): string;
  /** Creates the empty file at a temporary name and counts it. */
  createTmp(): string;
  /** Moves a temporary file into the set, creating the directories above; its reserved bytes become its real size. */
  adopt(tmpPath: string, rel: string, reserved: number): number;
  /** Removes a temporary file and gives back its reserved bytes. */
  dropTmp(tmpPath: string, reserved: number): void;
  usage(): { bytes: number; inodes: number };
}

const errCode = (e: unknown): string | null => (typeof e === "object" && e !== null && typeof (e as { code?: unknown }).code === "string" ? (e as { code: string }).code : null);

export function createStage(fs: CaptureFs, root: string, marker: string, limits: Limits): Stage {
  let bytes = 0;
  let inodes = 0;
  let seq = 0;
  const made = new Set<string>();
  const wrap = <T>(f: () => T): T => {
    try { return f(); } catch (e) {
      if (e instanceof RunError) throw e;
      if (errCode(e) !== null) throw new RunError("staging-write-failed");
      throw e;
    }
  };
  const takeInode = (): void => { if (inodes + 1 > limits.max_scratch_inodes) throw new RunError("scratch-limit"); inodes++; };
  const mkdir = (p: string): void => { takeInode(); wrap(() => fs.mkdir(p)); made.add(p); };
  const setDir = join(root, "set");
  const tmpDir = join(root, "tmp");
  const mkParents = (path: string): void => {
    const need: string[] = [];
    for (let d = dirname(path); d !== setDir && !made.has(d) && d.startsWith(setDir + "/"); d = dirname(d)) need.unshift(d);
    for (const d of need) mkdir(d);
  };
  const reserve = (n: number): void => { if (bytes + n > limits.max_scratch_bytes) throw new RunError("scratch-limit"); bytes += n; };

  mkdir(root);
  takeInode();
  const fd = wrap(() => fs.createExclusive(join(root, marker)));
  wrap(() => fs.close(fd));
  mkdir(setDir);
  mkdir(tmpDir);

  const stage: Stage = {
    root, setDir, tmpDir,
    pathOf: (rel) => join(setDir, rel),
    openFile(rel) {
      const path = join(setDir, rel);
      mkParents(path);
      takeInode();
      const fd = wrap(() => fs.createExclusive(path));
      let used = 0;
      let open = true;
      return {
        write(buf, length) {
          reserve(length);
          used += length;
          wrap(() => fs.write(fd, buf, length));
        },
        close() { open = false; wrap(() => fs.close(fd)); return used; },
        abort() {
          if (open) { open = false; try { fs.close(fd); } catch { /* the file is removed next */ } }
          wrap(() => fs.unlink(path));
          bytes -= used;
          inodes--;
        },
      };
    },
    reserve, release: (n) => { bytes -= n; },
    tmpName: () => join(tmpDir, `t${++seq}`),
    createTmp() {
      const p = stage.tmpName();
      takeInode();
      const fd = wrap(() => fs.createExclusive(p));
      wrap(() => fs.close(fd));
      return p;
    },
    adopt(tmpPath, rel, reserved) {
      const final = join(setDir, rel);
      mkParents(final);
      const size = wrap(() => fs.lstat(tmpPath).size);
      bytes += size - reserved;
      if (bytes > limits.max_scratch_bytes) throw new RunError("scratch-limit");
      wrap(() => fs.rename(tmpPath, final));
      return size;
    },
    dropTmp(tmpPath, reserved) {
      bytes -= reserved;
      inodes--;
      wrap(() => fs.unlink(tmpPath));
    },
    usage: () => ({ bytes, inodes }),
  };
  return stage;
}
