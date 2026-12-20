// Publication, including late-discovered secrets and error paths, rather than only a test's returned message.
import { describe, expect, it } from "vitest";
import { Log } from "../src/board.ts";
import { runHil } from "../src/run.ts";
import { portalScreen } from "../src/suite/portal-screen.ts";
import { bootLines, FakeNm, makeBuild, NET, PORTAL_PASSWORD, rig, SHA } from "./fakes.ts";

const MAC = "aa:bb:cc:dd:ee:ff";
function safe(value: unknown): void {
  const text = JSON.stringify(value);
  for (const bad of [PORTAL_PASSWORD, NET.psk, NET.ssid, MAC, "data="]) expect(text).not.toContain(bad);
}

describe("portal publication at the run boundary", () => {
  it("retroactively scrubs a secret, malformed dump lines and flasher MAC addresses", () => {
    const log = new Log();
    log.add(`earlier note ${PORTAL_PASSWORD}\nMAC: ${MAC}\npanelator frame-dump id=bad data=private\npanelator frame-dump data=private`);
    log.registerSecret(PORTAL_PASSWORD);
    safe(log.text());
    expect(log.text()).toContain("earlier note <secret>");
    expect(log.text()).toContain("MAC: <mac>");
  });

  it.each([false, true])("publishes no portal secret outside a dump, before decode (write-result failure=%s)", async (writeFails) => {
    // Inject into the real portal test's boot, before it requests and decodes the QR.
    const lines = bootLines(SHA);
    const lastUp = lines.findLastIndex((l) => l.startsWith("panelator portal state=up"));
    expect(lastUp).toBeGreaterThan(0);
    lines.splice(lastUp + 1, 0, `panelator note ${PORTAL_PASSWORD} ${MAC}`);
    const r = rig([lines]);
    const baseWrite = r.deps.writeResult;
    let writes = 0;
    r.deps.writeResult = (result) => {
      safe(result);
      if (writeFails && writes++ === 0) throw new Error(`cannot write ${PORTAL_PASSWORD} ${MAC}`);
      baseWrite(result);
    };
    const result = await runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);
    safe(result);
    safe(r.written);
    // The note is in the last portal boot, which portal-join reads (portal-screen read the boot before it).
    if (!writeFails) expect(result.tests.find((t) => t.name === "portal-join")).toMatchObject({ status: "fail", message: expect.stringContaining("holds the portal's password") });
    else expect(result.tests).toMatchObject([{ name: "harness", status: "fail" }]);
  });

  it("scrubs all messages, the log and exceptions after the password was registered", async () => {
    const r = rig([bootLines(SHA)]);
    r.deps.tests = [{ name: "publication-regression", async run(board) {
      await board.waitForLine(/panelator boot /, 1000);
      board.registerSecret(PORTAL_PASSWORD);
      throw new Error(`${PORTAL_PASSWORD} ${NET.psk} ${NET.ssid} ${MAC}\npanelator frame-dump id=oops data=private`);
    } }];
    const result = await runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);
    expect(result.outcome).toBe("fail");
    safe(result);
    safe(r.written);
  });

  it("scrubs a disclosure while nmcli runs and still diagnoses from raw board evidence", async () => {
    const r = rig([bootLines(SHA)]);
    const nm = new FakeNm({ device: true, onPortalUp: () => r.serial.inject(`panelator note ${PORTAL_PASSWORD} ${MAC}`) });
    r.deps.commands = nm.run;
    const result = await runHil({ kind: "pr", sha: SHA, runId: 9, buildDir: makeBuild() }, r.deps);
    expect(result.tests.find((t) => t.name === portalScreen.name)).toMatchObject({ status: "fail", message: expect.stringContaining("holds the portal's password") });
    safe(result);
    safe(r.written);
  });
});
