// The `export` method (spec 458 AC-20): stages a whole, fresh, verified hosting export and never a partial one.
import { createHash } from "node:crypto";
import { DatasetError, emptyOutput, finish, type Method, type MethodContext, type MethodOutput } from "./method.ts";
import { readExport } from "./hosting-export.ts";

export interface ExportBinding { dir: string; now: () => number; max_age_s: number }
const absSafe = (p: string): boolean => p.startsWith("/") && p.split("/").slice(1).every((s) => s !== "." && s !== "..");
const inside = (a: string, b: string): boolean => a === b || a.startsWith(b.endsWith("/") ? b : `${b}/`);

export function exportMethod(bindings: Record<string, ExportBinding>): Method {
  for (const [id, b] of Object.entries(bindings)) {
    if (typeof b.dir !== "string" || !absSafe(b.dir)) throw new Error(`export binding ${id}: dir`);
    if (!Number.isInteger(b.max_age_s) || b.max_age_s <= 0) throw new Error(`export binding ${id}: max_age_s`);
  }
  return {
    consistency: "adapter-export",
    incomplete_tail: "none",
    run(ctx: MethodContext): MethodOutput {
      const bad = (): never => { throw new DatasetError("snapshot-invalid"); };
      const b = Object.hasOwn(bindings, ctx.id) ? bindings[ctx.id]! : bad();
      if (inside(b.dir, ctx.stage.root) || inside(ctx.stage.root, b.dir)) bad();
      const read = readExport(ctx.fs, b.dir);
      if (read.status !== "verified" || read.doc.dataset !== ctx.id || read.doc.complete !== true) return bad();
      const at = Date.parse(read.doc.at); const now = b.now();
      if (at > now || now - at > b.max_age_s * 1000) return bad();
      const out = emptyOutput();
      const put = (rel: string, buf: Buffer): void => {
        const path = `data/${ctx.id}/${rel}`;
        const f = ctx.stage.openFile(path); f.write(buf, buf.length); f.close();
        out.files.push({ path, bytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") }); out.counts.files++; out.counts.bytes += buf.length;
      };
      put("export.json", read.raw.doc);
      for (const [p, buf] of read.raw.files) put(p, buf);
      return finish(out);
    },
  };
}
