// The link probe and the link-degraded rule (spec 276 AC-1, AC-9).
import { describe, expect, it } from "vitest";
import { linkDegraded, LinkSampler, parseSs, spanFigures, spanSamples, ssArgs, ssProbe, summarize, type LinkSample } from "../src/link.ts";

const WITH = [
  "0      0      192.168.7.20:8443   192.168.7.31:51234",
  "\t cubic wscale:7,7 rto:204 rtt:3.5/1.2 mss:1448 pmtu:1500 cwnd:10 bytes_sent:123456 bytes_retrans:1234 bytes_acked:122222 segs_out:90",
].join("\n");
const WITHOUT = "0 0 192.168.7.20:8443 192.168.7.31:51234\n\t cubic rto:204 rtt:12/4 mss:1448 bytes_sent:500 bytes_acked:500\n";
const TWO = [
  "0 0 192.168.7.20:8443 192.168.7.31:1000", "\t cubic rtt:1/1 bytes_sent:100 bytes_retrans:5",
  "0 0 192.168.7.20:8443 192.168.7.31:1001", "\t cubic rtt:9.5/2 bytes_sent:900",
].join("\n");

describe("parsing ss output (AC-1)", () => {
  it("reads rtt, bytes_sent and bytes_retrans", () => {
    expect(parseSs(WITH)).toEqual({ rtt_ms: 3.5, bytes_sent: 123456, bytes_retrans: 1234 });
  });
  it("takes bytes_retrans as 0 when ss leaves it out", () => {
    expect(parseSs(WITHOUT)).toEqual({ rtt_ms: 12, bytes_sent: 500, bytes_retrans: 0 });
  });
  it("gives the connection with the most bytes_sent of several", () => {
    expect(parseSs(TWO)).toEqual({ rtt_ms: 9.5, bytes_sent: 900, bytes_retrans: 0 });
  });
  it("gives null for no connection and for text it cannot parse", () => {
    expect(parseSs("")).toBeNull();
    expect(parseSs("\n")).toBeNull();
    expect(parseSs("Error: something\n")).toBeNull();
    expect(parseSs("0 0 a:1 b:2\n\t cubic minrtt:3/1 bytes_sent:7")).toBeNull();
    expect(parseSs("0 0 a:1 b:2\n\t cubic rtt:3/1")).toBeNull();
  });
});

describe("the real probe (AC-1)", () => {
  it("runs ss with the fixed argument array and the port as one element", async () => {
    const calls: { file: string; args: string[]; timeout: number }[] = [];
    const probe = ssProbe(async (file, args, timeout) => {
      calls.push({ file, args, timeout });
      return WITH;
    });
    expect(await probe(8443)).toEqual({ rtt_ms: 3.5, bytes_sent: 123456, bytes_retrans: 1234 });
    expect(calls).toEqual([{ file: "ss", args: ["-H", "-t", "-i", "-n", "state", "established", "sport", "=", ":8443"], timeout: 2000 }]);
    expect(ssArgs(1)).toHaveLength(9);
  });
  it.each([
    ["a missing ss", async () => { throw Object.assign(new Error("spawn ss ENOENT"), { code: "ENOENT" }); }],
    ["a non-zero exit", async () => { throw Object.assign(new Error("exit 1"), { code: 1 }); }],
    ["no answer in time", async () => { throw Object.assign(new Error("timed out"), { killed: true }); }],
    ["output it cannot parse", async () => "garbage"],
    ["no connection", async () => ""],
  ])("gives null for %s", async (_n, run) => {
    expect(await ssProbe(run)(8443)).toBeNull();
  });
  it("accepts only a port from 1 to 65535", async () => {
    let ran = 0;
    const probe = ssProbe(async () => { ran++; return WITH; });
    for (const bad of [0, 65536, -1, 1.5, NaN]) expect(await probe(bad)).toBeNull();
    expect(ran).toBe(0);
    expect(await probe(65535)).not.toBeNull();
  });
});

describe("the sampler (AC-2)", () => {
  it("samples once a second from start, drops nulls and survives a throw", async () => {
    let t = 100;
    let n = 0;
    const answers = [{ rtt_ms: 1, bytes_sent: 1, bytes_retrans: 0 }, null, "throw", { rtt_ms: 2, bytes_sent: 5, bytes_retrans: 0 }] as const;
    const s = new LinkSampler(async () => {
      const a = answers[n++];
      if (a === "throw") throw new Error("x");
      return a ?? null;
    }, () => t);
    await s.tick();
    expect(s.samples()).toEqual([]);
    expect(s.nextIn()).toBe(Infinity);
    s.start(8443);
    for (let i = 0; i < 4; i++) {
      await s.tick();
      await s.tick(); // not due again at the same time
      t += 1000;
    }
    expect(n).toBe(4);
    expect(s.samples()).toEqual([
      { at_ms: 100, rtt_ms: 1, bytes_sent: 1, bytes_retrans: 0 }, { at_ms: 3100, rtt_ms: 2, bytes_sent: 5, bytes_retrans: 0 },
    ]);
  });
  it("does nothing without a probe", async () => {
    const s = new LinkSampler(undefined, () => 0);
    s.start(1);
    await s.tick();
    expect(s.nextIn()).toBe(Infinity);
    expect(s.samples()).toEqual([]);
  });
});

const smp = (at_ms: number, bytes_sent: number, bytes_retrans = 0, rtt_ms = 5): LinkSample => ({ at_ms, rtt_ms, bytes_sent, bytes_retrans });
const L = { retrans_share: 0.02, rtt_ms: 500 };

describe("the link-degraded rule (section 3)", () => {
  it("is not degraded with fewer than two samples or none within the span", () => {
    expect(linkDegraded([smp(1000, 100, 100)], 0, 2000, L)).toBe(false);
    expect(linkDegraded([smp(1000, 100, 100), smp(2000, 200, 200)], 5000, 6000, L)).toBe(false);
    expect(linkDegraded([], 0, 1000, L)).toBe(false);
  });
  it("counts the last sample before the span with the ones within it", () => {
    const all = [smp(0, 0), smp(1000, 1000, 100)];
    expect(spanSamples(all, 500, 1500)).toEqual(all);
    expect(linkDegraded(all, 500, 1500, L)).toBe(true);
    expect(linkDegraded(all, 0, 1500, L)).toBe(true);
  });
  it("is degraded by retransmissions alone, and not at exactly the share", () => {
    expect(linkDegraded([smp(0, 0), smp(1000, 1000, 21)], 0, 1000, L)).toBe(true);
    expect(linkDegraded([smp(0, 0), smp(1000, 1000, 20)], 0, 1000, L)).toBe(false);
  });
  it("is degraded by one sample's rtt alone, at the bound", () => {
    expect(linkDegraded([smp(0, 0), smp(1000, 1000, 0, 500)], 0, 1000, L)).toBe(true);
    expect(linkDegraded([smp(0, 0, 0, 499), smp(1000, 1000, 0, 499)], 0, 1000, L)).toBe(false);
    expect(linkDegraded([smp(0, 0, 0, 900), smp(1000, 1000)], 0, 1000, L)).toBe(true);
  });
  it("takes the connection of the last sample within the span; a lower bytes_sent starts a new one", () => {
    const all = [smp(0, 0), smp(1000, 1000, 500), smp(2000, 10), smp(3000, 1010)];
    expect(spanSamples(all, 1500, 3500).map((s) => s.at_ms)).toEqual([2000, 3000]);
    expect(linkDegraded(all, 1500, 3500, L)).toBe(false);
    expect(linkDegraded(all, 0, 1500, L)).toBe(true);
    // The last sample of a new connection is the only one within the span: the one before it is of another connection.
    expect(linkDegraded(all, 1500, 2500, L)).toBe(false);
  });
  it("holds when the connection's last sample is before the span's end", () => {
    const all = [smp(0, 0), smp(1000, 1000, 500)];
    expect(linkDegraded(all, 0, 9000, L)).toBe(true);
    expect(spanFigures(all, 0, 9000)).toEqual({ samples: 2, bytes_sent: 1000, bytes_retrans: 500, rtt_ms_max: 5 });
    expect(spanFigures([], 0, 1)).toEqual({ samples: 0, bytes_sent: 0, bytes_retrans: 0, rtt_ms_max: null });
  });
});

describe("the run's summary (AC-6)", () => {
  it("sums the rises between consecutive samples of one connection", () => {
    const all = [smp(0, 100, 1, 10), smp(1000, 300, 3, 20), smp(2000, 50, 0, 7), smp(3000, 150, 5, 8)];
    expect(summarize(all)).toEqual({ samples: 4, bytes_sent: 300, bytes_retrans: 7, rtt_ms_max: 20 });
    expect(summarize([])).toEqual({ samples: 0, bytes_sent: 0, bytes_retrans: 0, rtt_ms_max: null });
  });
});
