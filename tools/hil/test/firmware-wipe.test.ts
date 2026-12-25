// Spec 438 AC-1 and AC-2: the button's wipe keeps large buffers off the button task's 4096-byte stack.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(new URL(".", import.meta.url).pathname, "../../..");
const read = (path: string): string => readFileSync(resolve(ROOT, path), "utf8");

describe("the button's wipe (spec 438)", () => {
  for (const file of ["firmware/main/button.c", "firmware/main/provisioning/wipe.c"]) {
    it(`${file} holds no PC_LINE_MAX buffer and uses PC_RESET_LINE_MAX`, () => {
      const text = read(file);
      expect(text).not.toContain("PC_LINE_MAX");
      expect(text).toContain("PC_RESET_LINE_MAX");
    });
  }

  it("keeps the button task's stack at 4096 bytes", () => {
    const line = read("firmware/main/tasks.h").split("\n").find((l) => l.includes("[TASK_BUTTON]"));
    expect(line).toBeDefined();
    expect(line).toContain(".stack_bytes = 4096");
  });

  it("reads the stack's high-water mark in the wipe", () => {
    expect(read("firmware/main/provisioning/wipe.c")).toContain("uxTaskGetStackHighWaterMark(NULL)");
  });
});
