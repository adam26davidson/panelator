import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { readPngText } from "../src/png-text.ts";
import { RendererCrashError, render, renderFailure } from "../src/render.ts";
import { VIEWPORTS } from "../src/viewports.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "specs", "900-fixture");
const temp = mkdtempSync(join(tmpdir(), "panelator-design-test-"));
afterAll(() => rmSync(temp, { recursive: true, force: true }));

function copyFixture(name: string): string {
  const dir = join(temp, name);
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}

describe("design-stage render", () => {
  it("renders the fixture at three viewports with a signed PNG each", { timeout: 300_000 }, async () => {
    const dir = copyFixture("ok");
    const result = await render({ specDir: dir });
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe("sample");
    expect(result[0].stories.length).toBe(2);
    expect(result[0].renders).toHaveLength(6);
    const files = [
      "sample.png",
      "sample.mobile.png",
      "sample.tablet.png",
      "sample--empty.png",
      "sample--empty.mobile.png",
      "sample--empty.tablet.png",
    ];
    for (const f of files) expect(existsSync(join(dir, "design", f)), f).toBe(true);
    for (const vp of VIEWPORTS) {
      const png = readFileSync(join(dir, "design", `sample${vp.suffix}.png`));
      expect(png.readUInt32BE(16)).toBe(vp.width * 2);
      expect(png.readUInt32BE(20)).toBeGreaterThanOrEqual(vp.height * 2);
      const chunk = JSON.parse(readPngText(png).get("panelator-render") ?? "null");
      expect(chunk.viewport).toBe(vp.name);
      expect(chunk.story).toBe("sample--default");
      expect(typeof chunk.commit).toBe("string");
    }
  });

  it("fails naming a screen that has no story", { timeout: 300_000 }, async () => {
    const dir = copyFixture("missing");
    rmSync(join(dir, "design", "sample.stories.tsx"));
    await expect(render({ specDir: dir })).rejects.toThrow(/screen sample has no story/);
  });
});

describe("renderFailure", () => {
  const ctx = { story: "sample--default", viewport: "desktop", pageCrashed: false, browserConnected: true };

  it("names a Target crashed message as a renderer crash", () => {
    const e = renderFailure(new Error("page.evaluate: Target crashed"), ctx);
    expect(e).toBeInstanceOf(RendererCrashError);
    const c = e as RendererCrashError;
    expect(c.name).toBe("RendererCrashError");
    expect(c.process).toBe("renderer");
    expect(c.story).toBe("sample--default");
    expect(c.viewport).toBe("desktop");
    expect(
      c.message.startsWith(
        "Chromium's renderer process crashed while rendering story sample--default at viewport desktop",
      ),
    ).toBe(true);
    for (const t of [
      "this is not an error in the story",
      "page.evaluate: Target crashed",
      "coredumpctl list chrome-headless-shell",
      "spec 540",
    ])
      expect(c.message).toContain(t);
    expect(c.message).not.toMatch(/threw|has no story/);
    expect(c.message.indexOf("not an error")).toBeLessThan(c.message.indexOf("Target crashed"));
  });

  it("treats any failure of a crashed page as a renderer crash", () => {
    const e = renderFailure(new Error("page.screenshot: Timeout 30000ms exceeded"), { ...ctx, pageCrashed: true });
    expect((e as RendererCrashError).process).toBe("renderer");
    expect((e as Error).message).toContain("Timeout 30000ms exceeded");
  });

  it("names a gone browser first, and carries a non-Error as text", () => {
    const e = renderFailure("gone", { ...ctx, pageCrashed: true, browserConnected: false }) as RendererCrashError;
    expect(e.process).toBe("browser");
    expect(e.message.startsWith("Chromium's browser process exited while rendering story")).toBe(true);
    expect(e.message).toContain("gone");
  });

  it("returns other failures as the same object", () => {
    const story = new Error("story sample--default threw: boom");
    expect(renderFailure(story, ctx)).toBe(story);
    const timeout = new Error("page.goto: Timeout 30000ms exceeded");
    expect(renderFailure(timeout, ctx)).toBe(timeout);
  });

  it("carries a story error verbatim when the page crashed", () => {
    const e = renderFailure(new Error("story a threw: boom"), { ...ctx, pageCrashed: true });
    expect((e as Error).message).toContain("story a threw: boom");
  });
});
