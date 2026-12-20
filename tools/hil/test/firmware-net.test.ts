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

/** The one Kconfig symbol of this firmware's the rule below would otherwise refuse (spec 235 AC-15): its value is a public address. */
const ALLOWED_SYMBOL = "PANELATOR_DEFAULT_BACKEND_URL";
const ALLOWED = new RegExp(`(?<![A-Za-z0-9_])(CONFIG_)?${ALLOWED_SYMBOL}(?![A-Za-z0-9_])`, "g");
const withoutAllowed = (text: string) => text.replace(ALLOWED, "");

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
    expect(all.filter((f) => SECRETS.some((pattern) => pattern.test(withoutAllowed(read(f)))))).toEqual([]);
  });

  it("allows exactly one such symbol: any other whose name ends in URL is refused", () => {
    const refused = (text: string) => SECRETS.some((pattern) => pattern.test(withoutAllowed(text)));
    expect(refused(`config ${ALLOWED_SYMBOL}\n`)).toBe(false);
    expect(refused(`CONFIG_${ALLOWED_SYMBOL}=""\n`)).toBe(false);
    expect(refused("config PANELATOR_BACKEND_URL\n")).toBe(true);
    expect(refused(`config ${ALLOWED_SYMBOL}_EXTRA_URL\n`)).toBe(true);
    expect(refused("config PANELATOR_DEFAULT_BACKEND_URL2_PASS\n")).toBe(true);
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
    // Spec 294 AC-3: plain allocations go to PSRAM first, so internal RAM is left to the requests that ask for it by capability.
    "CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=0",
  ])("sets %s", (setting) => {
    expect(read("firmware/sdkconfig.defaults").split("\n")).toContain(setting);
  });

  it("keeps no second threshold for plain allocations (spec 294 AC-3)", () => {
    expect(read("firmware/sdkconfig.defaults").split("\n").filter((l) => l.startsWith("CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL="))).toEqual(["CONFIG_SPIRAM_MALLOC_ALWAYSINTERNAL=0"]);
  });

  it("has the portal's open hook decide by pc_ap_serves, which reads both forms of the local address (spec 294 AC-11)", () => {
    const portal = read("firmware/main/provisioning/portal.c");
    const hook = /static esp_err_t on_open\([^)]*\) \{\n[\s\S]*?\n\}\n/.exec(portal)?.[0] ?? "";
    expect(hook).toContain("return pc_ap_serves(family, bytes, count, AP_ADDRESS) ? ESP_OK : ESP_FAIL;");
    expect(portal).toContain("config.open_fn = on_open;");
  });

  // Spec 356 AC-2: the WebSocket reads through the read-ahead, never the TLS transport itself, which waits for a whole record.
  it("puts the read-ahead transport between the TLS and the WebSocket transport", () => {
    const relay = read("firmware/main/relay.c");
    expect([...relay.matchAll(/esp_transport_ws_init\(([^)]*)\)/g)].map((m) => m[1])).toEqual(["link->ahead"]);
  });

  it("opens the connection in relay.c only, with the bundle only for an absent CA, no global store or skipped check", () => {
    const code = files().filter((f) => /\.(c|cpp|h)$/.test(f));
    expect(code.filter((f) => /esp_transport_(connect|ssl_init|ws_init)\b/.test(read(f)))).toEqual(["firmware/main/relay.c"]);
    // Spec 235 AC-15: with no `ca` the chain is verified against ESP-IDF's bundle, attached in relay.c only.
    expect(code.filter((f) => /esp_crt_bundle_attach\(/.test(read(f)))).toEqual(["firmware/main/relay.c"]);
    expect(code.filter((f) => /global_ca_store|skip_common_name|VERIFY_(NONE|OPTIONAL)/.test(read(f)))).toEqual([]);
  });
});

describe("the filler's rate is read once, for the trust's rule (spec 309 AC-14)", () => {
  const sources = () => files().filter((f) => /\.(c|h|cpp)$/.test(f));
  const symbol = "CONFIG_PANELATOR_RELAY_UP_RATE";

  it("is named by relay.c alone, once", () => {
    expect(sources().filter((f) => read(f).includes(symbol))).toEqual(["firmware/main/relay.c"]);
    expect(read("firmware/main/relay.c").split(symbol)).toHaveLength(2);
  });

  it("is used only as the argument of pc_net_up_rate", () => {
    expect(read("firmware/main/relay.c")).toContain(`s_up_rate = pc_net_up_rate(s_trust, (uint32_t)${symbol});`);
  });
});
