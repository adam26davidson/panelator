// The capture's file-system functions (spec 449 AC-3). This is the only engine file that imports node:fs. A source is
// opened without following a link and read through its descriptor, never copied blind; every other engine file takes a
// `CaptureFs` and so can be tested with a recording or failing one.
import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmdirSync, unlinkSync, writeSync } from "node:fs";

export type Kind = "file" | "dir" | "link" | "other";
export interface Stat { kind: Kind; size: number; mtimeMs: number; dev: number; ino: number }

export interface CaptureFs {
  /** Throws an error with a `code` when the path does not exist or cannot be read. */
  lstat(path: string): Stat;
  readdir(path: string): string[];
  /** Opens a regular file for reading without following a link. */
  openRead(path: string): number;
  fstat(fd: number): Stat;
  /** Reads up to `length` bytes at `position`; 0 is the end of the file. */
  read(fd: number, buf: Uint8Array, length: number, position: number): number;
  /** Creates a new file of mode 0600; fails when the path exists. */
  createExclusive(path: string): number;
  /** Writes the whole of `buf[0..length)`. */
  write(fd: number, buf: Uint8Array, length: number): void;
  close(fd: number): void;
  /** Creates one directory of mode 0700; fails when the path exists. */
  mkdir(path: string): void;
  rename(from: string, to: string): void;
  unlink(path: string): void;
  rmdir(path: string): void;
  readFile(path: string): Uint8Array;
  /** Appends to a file of mode 0600, creating it when absent. */
  append(path: string, data: string): void;
}

const kindOf = (s: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): Kind =>
  s.isFile() ? "file" : s.isDirectory() ? "dir" : s.isSymbolicLink() ? "link" : "other";
const toStat = (s: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean; size: number; mtimeMs: number; dev: number; ino: number }): Stat =>
  ({ kind: kindOf(s), size: s.size, mtimeMs: s.mtimeMs, dev: s.dev, ino: s.ino });

export const realCaptureFs: CaptureFs = {
  lstat: (p) => toStat(lstatSync(p)),
  readdir: (p) => readdirSync(p),
  openRead: (p) => openSync(p, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK),
  fstat: (fd) => toStat(fstatSync(fd)),
  read: (fd, buf, length, position) => readSync(fd, buf, 0, length, position),
  createExclusive: (p) => openSync(p, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600),
  write(fd, buf, length) {
    let done = 0;
    while (done < length) done += writeSync(fd, buf, done, length - done);
  },
  close: (fd) => closeSync(fd),
  mkdir: (p) => mkdirSync(p, { mode: 0o700 }),
  rename: (a, b) => renameSync(a, b),
  unlink: (p) => unlinkSync(p),
  rmdir: (p) => rmdirSync(p),
  readFile: (p) => readFileSync(p),
  append(p, data) {
    const fd = openSync(p, constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    try { const b = Buffer.from(data); let done = 0; while (done < b.length) done += writeSync(fd, b, done, b.length - done); } finally { closeSync(fd); }
  },
};

/** Whether a process exists. A process we may not signal exists. */
export function processAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return (e as { code?: string }).code === "EPERM"; }
}
