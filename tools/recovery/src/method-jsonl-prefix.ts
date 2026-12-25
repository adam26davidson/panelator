// The `jsonl-prefix` method (spec 449 AC-8): a `.jsonl` file is captured as its committed prefix, the bytes up to and
// including the last newline within the size taken once when the file was opened. Lines are counted, never parsed.
import { copyRegular, emptyOutput, finish, walkSources, type Method } from "./method.ts";

export const jsonlPrefix: Method = {
  consistency: "committed-prefix",
  incomplete_tail: "flag",
  run(ctx) {
    const out = emptyOutput();
    let lines = 0;
    walkSources(ctx, out, {
      file(f, dest) {
        if (!f.abs.endsWith(".jsonl")) { copyRegular(ctx, f, dest, out); return; }
        const r = copyRegular(ctx, f, dest, out, "prefix");
        lines += r.lines;
        if (r.tail > 0) out.incomplete_tails.push({ path: dest, bytes: r.tail });
      },
    });
    out.counts.lines = lines;
    return finish(out);
  },
};
