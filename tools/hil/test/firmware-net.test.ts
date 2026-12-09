// Static checks on the firmware's networking (spec 182 AC-1, AC-4, AC-5, AC-8).
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

/** What a build leaves under firmware/, and the host tests: not the firmware's own sources. */
const SKIPPED = /^firmware\/(build|managed_components|test\/host)\/|^firmware\/sdkconfig(\.old)?$/;

const files = () =>
  readdirSync(join(ROOT, "firmware"), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(ROOT, join(e.parentPath, e.name)))
    .filter((f) => !SKIPPED.test(f));

const SECRETS = [
  /BEGIN CERTIFICATE/,
  /CONFIG_ESP_WIFI_SSID/,
  /CONFIG_ESP_WIFI_PASSWORD/,
  /(\bconfig[ \t]+|CONFIG_)PANELATOR_\w*(WIFI|SSID|PASS|URL|CA_)/,
];

describe("the network configuration is never in the image (AC-1)", () => {
  it("holds no WiFi name, password, URL or certificate under firmware/", () => {
    const all = files();
    expect(all).toContain("firmware/main/relay.c");
    expect(all).toContain("firmware/sdkconfig.defaults");
    expect(all.filter((f) => SECRETS.some((pattern) => pattern.test(read(f))))).toEqual([]);
  });

  it("holds no backend URL", () => {
    const sources = files().filter((f) => /\.(c|h|defaults|aot|projbuild|sh|txt)$/.test(f));
    expect(sources.filter((f) => /wss:\/\/[A-Za-z0-9]/.test(read(f)))).toEqual([]);
  });
});

describe("networking is on core 0 and trusts the configured CA only (AC-4, AC-5, AC-8)", () => {
  it("has the relay task in the table, on core 0", () => {
    expect(read("firmware/main/tasks.h")).toMatch(/\[TASK_RELAY\] = \{\.name = "relay", \.core = NET_CORE,/);
  });

  it.each([
    "CONFIG_ESP_WIFI_TASK_PINNED_TO_CORE_0=y",
    "CONFIG_LWIP_TCPIP_TASK_AFFINITY_CPU0=y",
    "CONFIG_FREERTOS_TIMER_TASK_AFFINITY_CPU0=y",
    "CONFIG_ESP_WIFI_NVS_ENABLED=n",
    "CONFIG_ESP_PHY_CALIBRATION_AND_DATA_STORAGE=n",
  ])("sets %s", (setting) => {
    expect(read("firmware/sdkconfig.defaults").split("\n")).toContain(setting);
  });

  it("opens the connection in relay.c only, with no bundle, global store or skipped check", () => {
    const code = files().filter((f) => /\.(c|cpp|h)$/.test(f));
    expect(code.filter((f) => /esp_transport_(connect|ssl_init|ws_init)\b/.test(read(f)))).toEqual(["firmware/main/relay.c"]);
    expect(code.filter((f) => /esp_crt_bundle_attach\(|global_ca_store|skip_common_name|VERIFY_(NONE|OPTIONAL)/.test(read(f)))).toEqual([]);
  });
});
