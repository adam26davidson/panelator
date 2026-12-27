import { describe, expect, it } from "vitest";
import { bootLines, FakeClock, FakeSerial, lengthened, SHA } from "./fakes.ts";

/** Reads a whole script through a passive session and gives the fake time it took. */
const readAll = async (lines: string[]): Promise<number> => {
  const clock = new FakeClock();
  const serial = new FakeSerial(clock, [], [[...lines]]);
  const t0 = clock.t;
  const session = await serial.open("p", { reset: false });
  const given = lines.filter((l) => !l.startsWith("gap:")).length;
  for (let n = 0; n < given; n++) expect(await session.nextLine(1e9)).not.toBeNull();
  return clock.t - t0;
};
const isFrame = (l: string) => l.startsWith("panelator frame ");

describe("the fake serial session's clock (spec 536 AC-1)", () => {
  it("gives frame lines no fake time", async () => {
    const boot = bootLines(SHA);
    expect(boot.some(isFrame)).toBe(true);
    const same = await readAll(boot);
    expect(await readAll(boot.filter((l) => !isFrame(l)))).toBe(same);
    expect(await readAll(boot.flatMap((l) => (isFrame(l) ? [l, l, l] : [l])))).toBe(same);
  });

  it("still charges a frame-dump line 50 ms", async () => {
    expect(await readAll(["panelator frame-dump begin"])).toBe(50);
  });
});

describe("a lengthened boot (spec 536 AC-2)", () => {
  it("adds filler lines before the conformance line, 50 ms each", async () => {
    const boot = bootLines(SHA);
    expect(lengthened(boot, 0)).toEqual(boot);
    const long = lengthened(boot, 13);
    expect(long).toHaveLength(boot.length + 13);
    const at = boot.findIndex((l) => l.startsWith("panelator conformance "));
    expect(long.slice(at, at + 13)).toEqual(Array.from({ length: 13 }, (_, i) => `panelator filler i=${i}`));
    expect(long[at + 13]).toBe(boot[at]);
    expect(long.slice(0, at)).toEqual(boot.slice(0, at));
    expect(await readAll(long)).toBe((await readAll(boot)) + 650);
  });
});
