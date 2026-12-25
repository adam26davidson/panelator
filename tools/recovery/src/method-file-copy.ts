// The `file-copy` method (spec 449 AC-7).
import { copyRegular, emptyOutput, finish, walkSources, type Method } from "./method.ts";

export const fileCopy: Method = {
  consistency: "file",
  incomplete_tail: "none",
  run(ctx) {
    const out = emptyOutput();
    walkSources(ctx, out, { file: (f, dest) => { copyRegular(ctx, f, dest, out); } });
    return finish(out);
  },
};
