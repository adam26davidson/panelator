import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { describe, expect, it } from "vitest";
import { CHECKLIST_HEAD, conformCustody, custodyPath, loadCustody, renderChecklist, type Custody } from "../src/custody-register.ts";
import { dataset, excluded, fixtureCatalog, loaded, mainCatalog, mainRegister, registerText } from "./helpers.ts";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const changed = (fn: (r: any) => void): string => { const r = parse(registerText()); fn(r); return stringify(r); };
const keys = (text: string): string[] => { const r = loadCustody(text); return r.ok ? [] : r.problems.map((p) => p.key); };
const cls = (r: any, id: string): any => r.classes.find((c: any) => c.id === id);

describe("spec 447 AC-1: validation", () => {
  it("accepts the register on main", () => { expect(loadCustody(registerText()).ok).toBe(true); });
  const cases: Array<[string, (r: any) => void, string]> = [
    ["unknown top key", (r) => { r.extra = 1; }, "file"],
    ["missing classes", (r) => { delete r.classes; }, "classes"],
    ["missing version", (r) => { delete r.version; }, "version"],
    ["version 2", (r) => { r.version = 2; }, "version"],
    ["empty classes", (r) => { r.classes = []; }, "classes"],
    ["unknown class key", (r) => { r.classes[0].zzz = 1; }, "classes"],
    ["missing holds", (r) => { delete r.classes[0].holds; }, "holds"],
    ["bad id", (r) => { r.classes[0].id = "Bad_Id"; }, "id"],
    ["duplicate id", (r) => { r.classes[1].id = r.classes[0].id; }, "id"],
    ["bad method", (r) => { r.classes[0].method = "keep"; }, "method"],
    ["recover without copies", (r) => { delete cls(r, "backup-repository-key").copies; }, "copies"],
    ["copies 0", (r) => { cls(r, "backup-repository-key").copies = 0; }, "copies"],
    ["recover without lost", (r) => { delete cls(r, "backup-repository-key").lost; }, "lost"],
    ["reissue with copies", (r) => { cls(r, "rig-ca").copies = 1; }, "copies"],
    ["reissue with lost", (r) => { cls(r, "rig-ca").lost = "x."; }, "lost"],
    ["recover with needs", (r) => { cls(r, "backup-repository-key").needs = ["rig-ca"]; }, "needs"],
    ["needs unknown", (r) => { cls(r, "rig-ca").needs = ["nothing"]; }, "needs"],
    ["needs itself", (r) => { cls(r, "rig-ca").needs = ["rig-ca"]; }, "needs"],
    ["needs cycle", (r) => { cls(r, "rig-ca").needs = ["aws-session"]; cls(r, "aws-session").needs = ["rig-ca"]; }, "needs"],
    ["dataset twice", (r) => { cls(r, "rig-ca").datasets = ["hil-rig-ca", "hil-rig-ca"]; }, "datasets"],
    ["needs twice", (r) => { cls(r, "app-installation-token").needs = ["rig-ca", "rig-ca"]; }, "needs"],
    ["unknown procedure", (r) => { cls(r, "backup-repository-key").procedures.extra = [{ id: "a", text: "x." }]; }, "procedures"],
    ["missing procedure", (r) => { delete cls(r, "backup-repository-key").procedures.lost; }, "procedures"],
    ["reissue with establish", (r) => { cls(r, "rig-ca").procedures.establish = [{ id: "a", text: "x." }]; }, "procedures"],
    ["empty steps", (r) => { cls(r, "rig-ca").procedures.reissue = []; }, "steps"],
    ["unknown step key", (r) => { cls(r, "rig-ca").procedures.reissue[0].more = 1; }, "steps"],
    ["step without id", (r) => { delete cls(r, "rig-ca").procedures.reissue[0].id; }, "id"],
    ["step bad id", (r) => { cls(r, "rig-ca").procedures.reissue[0].id = "A b"; }, "id"],
    ["step duplicate id", (r) => { const s = cls(r, "catalogued-credentials").procedures.reissue; s[1].id = s[0].id; }, "id"],
    ["step without text", (r) => { delete cls(r, "rig-ca").procedures.reissue[0].text; }, "text"],
    ["step text numbered", (r) => { cls(r, "rig-ca").procedures.reissue[0].text = "1. Do it."; }, "text"],
  ];
  for (const [name, fn, key] of cases) {
    it(`refuses ${name}`, () => { expect(keys(changed(fn))).toContain(key); });
  }
  it("names an unknown key by a fixed name, never its own", () => {
    const r = loadCustody(changed((r) => { r.classes[0].CANARY_KEY = 1; }));
    expect(JSON.stringify(r)).not.toContain("CANARY");
  });
  it("refuses text that is not a mapping or not YAML", () => {
    expect(keys("- a")).toEqual(["file"]);
    expect(keys("a: [")).toEqual(["file"]);
  });
});

describe("spec 447 AC-2: the classes on main", () => {
  const reg = (): any => parse(registerText());
  it("holds the table", () => {
    const table = [
      ["backup-repository-key", "recover", [], [], 2],
      ["account-access", "recover", ["account-recovery"], [], 2],
      ["rig-network-settings", "recover", ["hil-rig-network"], [], 1],
      ["catalogued-credentials", "reissue", ["credential-store", "delivery-service-credentials", "scheduler-app-key"], ["account-access"], undefined],
      ["app-installation-token", "reissue", ["scheduler-app-token"], ["catalogued-credentials"], undefined],
      ["rig-ca", "reissue", ["hil-rig-ca"], [], undefined],
      ["aws-session", "reissue", ["aws-sso-session"], ["account-access"], undefined],
    ];
    expect(reg().classes.map((c: any) => [c.id, c.method, c.datasets, c.needs, c.copies])).toEqual(table);
  });
  it("starts with the public-text comment", () => {
    expect(registerText().split("\n")[0]).toMatch(/^#.*[Pp]ublic text.*no value, account name or host name/);
  });
  it("holds the rotation order", () => {
    expect(cls(reg(), "backup-repository-key").procedures.rotate.map((s: any) => s.id)).toEqual([
      "generate-new", "add-new", "verify-new-opens", "hold-new", "verify-holding", "switch-store", "retire-old", "destroy-old-holdings",
    ]);
  });
  it("says the four statements of the key's procedures", () => {
    const p = cls(reg(), "backup-repository-key").procedures;
    const t = (n: string): string => p[n].map((s: any) => s.text).join(" ");
    expect(t("establish")).toMatch(/outside the laptop, the delivery AWS account, version control and the archive the key unlocks/);
    expect(t("verify")).toMatch(/opening the repository from that holding alone, without the host's store/);
    expect(t("lost")).toMatch(/cannot be read.*start a new repository.*no retry and no bypass/);
    expect(t("rotate")).toMatch(/does not re-encrypt what a copy of the repository taken earlier already exposes/);
  });
  it("names the accounts by kind", () => {
    expect(cls(reg(), "account-access").holds).toContain("hosting, cloud, chat, model provider");
  });
  it("points the credential class at the catalogue and the console key at console deploy", () => {
    const entries = parse(readFileSync(join(repo, "agents/credentials.yaml"), "utf8")) as any[];
    expect(entries.length).toBeGreaterThanOrEqual(1);
    for (const e of entries) expect(Array.isArray(e.setup) && e.setup.length > 0, e.name).toBe(true);
    const steps = cls(reg(), "catalogued-credentials").procedures.reissue as Array<{ id: string; text: string }>;
    const text = steps.map((s) => s.text).join(" ");
    expect(text).toContain("setup steps of its entry in agents/credentials.yaml");
    expect(text).toContain("cred set");
    expect(text).toContain("aws ssm put-parameter");
    expect(text).toContain("console-github-oauth");
    const c = steps.find((s) => s.id === "console-api-key");
    expect(c).toBeDefined();
    expect(c!.text).toContain("panelator-scheduler console deploy");
    expect(c!.text).toContain("console.json");
  });
});

describe("spec 447 AC-3: conformance", () => {
  const sec = (id: string, ex = "secret-reissue"): any => excluded(id, [["alpha", id]], { privacy: "secret", exclusion: ex });
  const cat = (...d: any[]) => loaded(fixtureCatalog(d));
  const reg = (classes: Array<[string, string, string[]]>): Custody => ({
    version: 1,
    classes: classes.map(([id, method, datasets]) => ({
      id, holds: "x.", method: method as "recover", datasets, needs: [], ...(method === "recover" ? { copies: 1, lost: "x." } : {}), procedures: {},
    })),
  });
  it("is empty on main", () => { expect(conformCustody(mainRegister(), mainCatalog())).toEqual([]); });
  it("dataset-unknown", () => { expect(conformCustody(reg([["a", "reissue", ["nope"]]]), cat())).toEqual([{ code: "dataset-unknown", id: "nope" }]); });
  it("dataset-not-secret", () => {
    expect(conformCustody(reg([["a", "reissue", ["d"]]]), cat(dataset("d", [["alpha", "d"]])))).toEqual([{ code: "dataset-not-secret", id: "d" }]);
  });
  it("dataset-unclaimed", () => { expect(conformCustody(reg([["a", "reissue", []]]), cat(sec("s")))).toEqual([{ code: "dataset-unclaimed", id: "s" }]); });
  it("dataset-claimed-twice", () => {
    expect(conformCustody(reg([["a", "reissue", ["s"]], ["b", "reissue", ["s"]]]), cat(sec("s")))).toEqual([{ code: "dataset-claimed-twice", id: "s" }]);
  });
  it("recover-in-reissue-dataset, one way only", () => {
    expect(conformCustody(reg([["a", "recover", ["s"]]]), cat(sec("s")))).toEqual([{ code: "recover-in-reissue-dataset", id: "a" }]);
    expect(conformCustody(reg([["a", "reissue", ["s"]]]), cat(sec("s", "secret-independent-recovery")))).toEqual([]);
    expect(conformCustody(reg([["a", "recover", ["s"]]]), cat(sec("s", "secret-independent-recovery")))).toEqual([]);
  });
  it("sorts", () => {
    const r = conformCustody(reg([["a", "reissue", ["z-unknown", "a-unknown"]]]), cat());
    expect(r.map((p) => p.id)).toEqual(["a-unknown", "z-unknown"]);
  });
});

describe("spec 447 AC-5: the checklist", () => {
  const reg = mainRegister();
  const out = renderChecklist(reg);
  it("holds the head verbatim", () => {
    const head = [
      "Recovery material is never placed in version control, agent inputs, CI, metrics, the console, logs or the archive it unlocks.",
      "Every holding is independent of the laptop and of the delivery AWS account.",
      "This checklist records no arrangement and approves none: recovery-key arrangements need the maintainer's explicit approval.",
      "Live access to a key goes through the scheduler's credential store and wrappers, requested as a credential request.",
      "Keep a printed copy with each holding: the checklist must be readable without the laptop.",
    ];
    expect([...CHECKLIST_HEAD]).toEqual(head);
    for (const s of head) expect(out).toContain(s + "\n");
    expect(out.indexOf(head[0]!)).toBeLessThan(out.indexOf("## backup-repository-key"));
  });
  it("holds every class id and step text, numbered, with a box", () => {
    for (const c of reg.classes) {
      expect(out).toContain(`## ${c.id}\n`);
      for (const steps of Object.values(c.procedures)) steps.forEach((s, i) => expect(out).toContain(`${i + 1}. [ ] ${s.text}\n`));
    }
    expect(out).toContain("copies: 2");
    expect(out).toContain("### rotate");
  });
  it("orders recover classes first, then reissue after what they need", () => {
    const order = [...out.matchAll(/^## (.*)$/gm)].map((m) => m[1]);
    expect(order.slice(0, 3)).toEqual(["backup-repository-key", "account-access", "rig-network-settings"]);
    expect(order.indexOf("catalogued-credentials")).toBeLessThan(order.indexOf("app-installation-token"));
    expect(order.indexOf("account-access")).toBeLessThan(order.indexOf("aws-session"));
    const swapped = JSON.parse(JSON.stringify(reg)) as Custody;
    const [tok] = swapped.classes.splice(4, 1);
    swapped.classes.splice(3, 0, tok!);
    const o2 = [...renderChecklist(swapped).matchAll(/^## (.*)$/gm)].map((m) => m[1]);
    expect(o2.indexOf("catalogued-credentials")).toBeLessThan(o2.indexOf("app-installation-token"));
  });
  it("is the same on a second call", () => { expect(renderChecklist(reg)).toBe(out); });
});
