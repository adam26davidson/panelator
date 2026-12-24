import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { afterEach, describe, expect, it } from "vitest";
import { EXPORT_KINDS } from "../src/evidence-summary.ts";
import { loadPackage } from "../src/supplier-reconciliation.ts";
import {
  AUTOMATION_LEVELS, CAPABILITY_INPUTS, EXPORT_TABLE_COLUMNS, parseCapabilities,
} from "../src/supplier-capabilities.ts";
import { removeMade } from "./fixtures/registers.ts";
import { reasonsOf, rowsOf, sha, states, World } from "./fixtures/reconciliation.ts";

afterEach(() => removeMade());

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const mapText = () => readFileSync(join(REPO, "hardware/supplier-capabilities.yaml"), "utf8");

type Doc = any;
const input = (name: string, over: Record<string, unknown> = {}) => ({
  input: name, automation: "none-documented", sources: ["faq"], gaps: ["no-export-format"], manual: "save-unopened", ...over,
});
/** A fictional valid document. */
function good(): Doc {
  return {
    schema: "panelator-supplier-capabilities", version: 1, supplier: "jlcpcb", read_on: "2026-12-24",
    sources: [
      { id: "overview", kind: "api-overview", needs: "approved-application", read: "read", label: "Fictional overview", url: "https://api.jlcpcb.com/", updated: null },
      { id: "reference", kind: "api-reference", needs: "approved-application", read: "not-readable", label: "Fictional reference", url: "https://api.jlcpcb.com/docs/start", updated: null },
      { id: "upload", kind: "upload-format", needs: "nothing", read: "read", label: "Fictional upload", url: "https://jlcpcb.com/help/article/x", updated: "2026-09-09" },
      { id: "faq", kind: "help-article", needs: "nothing", read: "read", label: "Fictional FAQ", url: "https://jlcpcb.com/help/article/y", updated: null },
    ],
    formats: [{ id: "fmt", source: "upload", file_types: ["csv"], columns: [{ name: "Designator", maps_to: "Designator" }, { name: "Skipped", maps_to: null }] }],
    inputs: CAPABILITY_INPUTS.map((n) =>
      n.startsWith("observation:")
        ? input(n, { automation: "named-unspecified", sources: ["overview", "reference"], gaps: ["reference-not-read", "access-not-granted"], manual: "record-observation" })
        : input(n)),
    proposals: [
      { id: "live", kind: "live-connector", inputs: ["observation:shipment"], needs: ["maintainer-approval", "own-spec", "credential-request", "security-review"], state: "proposed" },
      { id: "fallback", kind: "supervised-fallback", inputs: ["selected_bom"], needs: ["maintainer-approval", "own-spec"], state: "proposed" },
    ],
  };
}
const parse = (d: unknown) => parseCapabilities(typeof d === "string" ? d : stringify(d));
const edit = (f: (d: Doc) => void): Doc => {
  const d = good();
  f(d);
  return d;
};
const entry = (d: Doc, name: string) => d.inputs.find((e: any) => e.input === name);

describe("AC-1 the map's form", () => {
  it("accepts a valid document", () => {
    const r = parse(good());
    expect(r.ok).toBe(true);
  });
  it("never throws and refuses text that is not the document", () => {
    for (const t of ["", "{{{", "- a", "a: 1", "---\na: 1\n---\nb: 2\n", "null", "\u0000"]) expect(parse(t).ok).toBe(false);
    expect(parseCapabilities(undefined as unknown as string).ok).toBe(false);
  });
  it("has three automation levels", () => {
    expect(AUTOMATION_LEVELS).toHaveLength(3);
  });
  const bad: [string, Doc][] = [
    ["an unknown top key", edit((d) => { d.extra = 1; })],
    ["a missing top key", edit((d) => { delete d.formats; })],
    ["wrong schema", edit((d) => { d.schema = "x"; })],
    ["wrong version", edit((d) => { d.version = 2; })],
    ["wrong supplier", edit((d) => { d.supplier = "other"; })],
    ["a read_on that is no day", edit((d) => { d.read_on = "2026-02-30"; })],
    ["an unknown source key", edit((d) => { d.sources[0].extra = 1; })],
    ["a missing source key", edit((d) => { delete d.sources[0].label; })],
    ["a source id with capitals", edit((d) => { d.sources[3].id = "Faq"; })],
    ["a source id of 33 characters", edit((d) => { d.sources[3].id = "a".repeat(33); })],
    ["a repeated source id", edit((d) => { d.sources[3].id = "upload"; })],
    ["a source kind outside the list", edit((d) => { d.sources[0].kind = "blog"; })],
    ["a source needs outside the list", edit((d) => { d.sources[0].needs = "money"; })],
    ["a source read outside the list", edit((d) => { d.sources[0].read = "maybe"; })],
    ["a label of 81 characters", edit((d) => { d.sources[0].label = "a".repeat(81); })],
    ["an empty label", edit((d) => { d.sources[0].label = ""; })],
    ["a label that is not ASCII", edit((d) => { d.sources[0].label = "a \u2013 b"; })],
    ["a url outside the two prefixes", edit((d) => { d.sources[0].url = "https://example.com/"; })],
    ["an http url", edit((d) => { d.sources[0].url = "http://jlcpcb.com/x"; })],
    ["an updated that is no day", edit((d) => { d.sources[2].updated = "yesterday"; })],
    ["an unknown format key", edit((d) => { d.formats[0].extra = 1; })],
    ["a format of a source that is no upload format", edit((d) => { d.formats[0].source = "faq"; })],
    ["a format of a missing source", edit((d) => { d.formats[0].source = "nope"; })],
    ["a repeated format id", edit((d) => { d.formats.push({ ...d.formats[0] }); })],
    ["a file type outside the list", edit((d) => { d.formats[0].file_types = ["pdf"]; })],
    ["a maps_to outside the list", edit((d) => { d.formats[0].columns[0].maps_to = "Mid X"; })],
    ["an unknown column key", edit((d) => { d.formats[0].columns[0].extra = 1; })],
    ["an input missing", edit((d) => { d.inputs.pop(); })],
    ["inputs out of order", edit((d) => { d.inputs.reverse(); })],
    ["an unknown input key", edit((d) => { d.inputs[0].extra = 1; })],
    ["an automation outside the list", edit((d) => { d.inputs[0].automation = "automatic"; })],
    ["a manual step outside the list", edit((d) => { d.inputs[0].manual = "guess"; })],
    ["a gap outside the list", edit((d) => { d.inputs[0].gaps = ["unknown-gap"]; })],
    ["gaps out of list order", edit((d) => { d.inputs[0].gaps = ["no-export-format", "no-read-back"]; })],
    ["a repeated gap", edit((d) => { d.inputs[0].gaps = ["no-read-back", "no-read-back"]; })],
    ["an unknown proposal key", edit((d) => { d.proposals[0].extra = 1; })],
    ["a proposal kind outside the list", edit((d) => { d.proposals[0].kind = "robot"; })],
    ["a proposal with no inputs", edit((d) => { d.proposals[0].inputs = []; })],
    ["a proposal input outside the list", edit((d) => { d.proposals[0].inputs = ["x"]; })],
    ["a proposal need outside the list", edit((d) => { d.proposals[0].needs.push("luck"); })],
    ["a proposal state other than proposed", edit((d) => { d.proposals[0].state = "approved"; })],
    ["a repeated proposal id", edit((d) => { d.proposals[1].id = "live"; })],
  ];
  it.each(bad)("refuses %s", (_n, d) => {
    expect(parse(d).ok).toBe(false);
  });
  it("refuses two documents", () => {
    expect(parse(`${stringify(good())}---\n${stringify(good())}`).ok).toBe(false);
  });
});

describe("AC-2 the rules that keep the map honest", () => {
  const bad: [string, Doc][] = [
    ["an input that names a missing source", edit((d) => { d.inputs[3].sources = ["nope"]; })],
    ["named-unspecified citing no api-overview", edit((d) => { entry(d, "observation:shipment").sources = ["reference"]; })],
    ["named-unspecified lacking both gaps", edit((d) => { entry(d, "observation:shipment").gaps = ["status-words-undocumented"]; })],
    ["none-documented citing an api-overview", edit((d) => { d.inputs[3].sources = ["overview"]; })],
    ["none-documented citing an api-reference", edit((d) => { d.inputs[3].sources = ["reference"]; })],
    ["not-applicable citing an api-overview", edit((d) => { d.inputs[0].automation = "not-applicable"; d.inputs[0].sources = ["overview"]; })],
    ["a readable api-reference while an input carries reference-not-read", edit((d) => { d.sources[1].read = "read"; })],
    ["a proposal without maintainer-approval", edit((d) => { d.proposals[1].needs = ["own-spec"]; })],
    ["a proposal without own-spec", edit((d) => { d.proposals[1].needs = ["maintainer-approval"]; })],
    ["a live-connector without credential-request", edit((d) => { d.proposals[0].needs = ["maintainer-approval", "own-spec", "security-review"]; })],
    ["a live-connector without security-review", edit((d) => { d.proposals[0].needs = ["maintainer-approval", "own-spec", "credential-request"]; })],
  ];
  it.each(bad)("refuses %s", (_n, d) => {
    expect(parse(d).ok).toBe(false);
  });
  it("accepts a named-unspecified input with access-not-granted alone", () => {
    expect(parse(edit((d) => { entry(d, "observation:shipment").gaps = ["access-not-granted"]; })).ok).toBe(true);
  });
  it("accepts a supervised-fallback without credential-request", () => {
    expect(parse(good()).ok).toBe(true);
  });
});

describe("AC-3 the map's content", () => {
  const map = () => {
    const r = parseCapabilities(mapText());
    if (!r.ok) throw new Error("the map does not parse");
    return r.value;
  };
  it("parses and holds the read day", () => {
    expect(map().read_on).toBe("2026-12-24");
  });
  it("holds the seven sources", () => {
    const rows = map().sources.map((s) => [s.id, s.kind, s.needs, s.read, s.url, s.updated]);
    expect(rows).toEqual([
      ["api-platform", "api-overview", "approved-application", "read", "https://api.jlcpcb.com/", null],
      ["api-access-article", "api-overview", "approved-application", "read", "https://jlcpcb.com/help/article/jlcpcb-online-api-available-now", "2026-11-10"],
      ["api-reference", "api-reference", "approved-application", "not-readable", "https://api.jlcpcb.com/docs/start", null],
      ["bom-article", "upload-format", "nothing", "read", "https://jlcpcb.com/help/article/bill-of-materials-for-pcb-assembly", "2026-09-09"],
      ["placement-article", "upload-format", "nothing", "read", "https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly", "2026-09-09"],
      ["tracking-article", "help-article", "signed-in-account", "read", "https://jlcpcb.com/help/article/51-How-to-Track-My-Order", "2026-11-16"],
      ["assembly-faq", "help-article", "nothing", "read", "https://jlcpcb.com/help/article/pcb-assembly-faqs", null],
    ]);
  });
  it("holds the two formats", () => {
    expect(map().formats).toEqual([
      {
        id: "bom-upload", source: "bom-article", file_types: ["csv", "xls", "xlsx"],
        columns: [{ name: "Comment", maps_to: null }, { name: "Designator", maps_to: "Designator" }, { name: "Footprint", maps_to: null }],
      },
      {
        id: "placement-upload", source: "placement-article", file_types: ["csv", "xls", "xlsx"],
        columns: [
          { name: "Designator", maps_to: "Designator" }, { name: "Mid X", maps_to: null }, { name: "Mid Y", maps_to: null },
          { name: "Layer", maps_to: null }, { name: "Rotation", maps_to: "Rotation" },
        ],
      },
    ]);
  });
  it("holds the twelve inputs", () => {
    const e = (input: string, automation: string, manual: string, sources: string[], gaps: string[]) => ({ input, automation, sources, gaps, manual });
    expect(map().inputs).toEqual([
      e("submitted_file:bom", "not-applicable", "hash-own-file", ["bom-article"], ["no-read-back"]),
      e("submitted_file:placements", "not-applicable", "hash-own-file", ["placement-article"], ["no-read-back"]),
      e("submitted_file:fabrication", "not-applicable", "hash-own-file", [], ["no-read-back"]),
      e("selected_bom", "none-documented", "transcribe-table", ["bom-article", "assembly-faq"], ["no-assembly-interface", "no-export-format", "column-absent"]),
      e("placement_preview", "none-documented", "save-unopened", ["assembly-faq"], ["no-assembly-interface", "no-export-format"]),
      e("final_engineering_report", "none-documented", "transcribe-table", ["placement-article", "assembly-faq"], ["no-assembly-interface", "no-export-format", "column-absent", "rotation-basis-undocumented"]),
      e("confirmation:connector", "none-documented", "record-confirmation", ["assembly-faq"], ["no-assembly-interface", "no-export-format"]),
      e("confirmation:process", "none-documented", "record-confirmation", ["assembly-faq"], ["no-assembly-interface", "no-export-format"]),
      e("disposition", "not-applicable", "record-disposition", [], []),
      e("observation:fabrication", "named-unspecified", "record-observation", ["api-platform", "api-access-article", "api-reference", "tracking-article"], ["status-words-undocumented", "reference-not-read", "access-not-granted"]),
      e("observation:assembly", "none-documented", "record-observation", ["tracking-article"], ["no-assembly-interface", "no-export-format", "status-words-undocumented"]),
      e("observation:shipment", "named-unspecified", "record-observation", ["api-platform", "api-reference", "tracking-article"], ["status-words-undocumented", "reference-not-read", "access-not-granted"]),
    ]);
  });
  it("holds the two proposals, both proposed", () => {
    expect(map().proposals).toEqual([
      {
        id: "order-status-reader", kind: "live-connector", inputs: ["observation:fabrication", "observation:shipment"], state: "proposed",
        needs: ["supplier-grants-access", "reference-read", "maintainer-approval", "credential-request", "security-review", "own-spec"],
      },
      {
        id: "saved-page-reader", kind: "supervised-fallback", inputs: ["selected_bom", "final_engineering_report", "observation:assembly"], state: "proposed",
        needs: ["maintainer-approval", "security-review", "own-spec"],
      },
    ]);
  });
  it("ties the export kinds and the table columns to spec 429", () => {
    const kinds = new Set(CAPABILITY_INPUTS.filter((i) => !/^(confirmation:|disposition|observation:)/.test(i)).map((i) => i.split(":")[0]));
    expect([...kinds].sort()).toEqual([...EXPORT_KINDS].sort());
    expect([...EXPORT_TABLE_COLUMNS]).toEqual(["Designator", "LCSC Part #", "Assembled", "Rotation", "Rotation basis"]);
    const reader = readFileSync(join(REPO, "tools/hardware-check/src/supplier-reconciliation.ts"), "utf8");
    for (const c of EXPORT_TABLE_COLUMNS) expect(reader).toContain(`"${c}"`);
  });
});

describe("AC-4 a documented upload format is not supplier evidence", () => {
  const formats = () => {
    const r = parseCapabilities(mapText());
    if (!r.ok) throw new Error("the map does not parse");
    return r.value.formats;
  };
  const csv = (cols: string[], n: number) => `${[cols.join(","), ...rowsOf(n).map((r) => cols.map((c) => (c === "Designator" ? r.ref : c === "Layer" ? "Top" : "0")).join(","))].join("\n")}\n`;
  const unmapped = (f: ReturnType<typeof formats>[number]) => EXPORT_TABLE_COLUMNS.filter((c) => !f.columns.some((x) => x.maps_to === c));

  it("leaves a BOM-format file as selected_bom incomplete", () => {
    const f = formats().find((x) => x.id === "bom-upload")!;
    expect(unmapped(f)).toEqual(["LCSC Part #", "Assembled", "Rotation", "Rotation basis"]);
    const w = new World(7);
    const text = csv(f.columns.map((c) => c.name), 7);
    w.addExport("selected_bom", text);
    const v = w.run();
    expect(states(v).selected_bom).toBe("open");
    expect(reasonsOf(v, "selected_bom")).toContain("export-incomplete");
    expect(reasonsOf(v, "selected_bom")).not.toContain("omission");
    expect(reasonsOf(v, "selected_bom")).not.toContain("substitution");
    expect(v.counts.selected).toBeNull();
    expect(sha(text)).toBe((w.reg.exports[0] as any).sha256);
  });
  it("leaves a placement-format file as a report incomplete", () => {
    const f = formats().find((x) => x.id === "placement-upload")!;
    expect(unmapped(f)).toEqual(["LCSC Part #", "Assembled", "Rotation basis"]);
    const w = new World(7);
    w.addExport("final_engineering_report", csv(f.columns.map((c) => c.name), 7));
    const v = w.run();
    for (const c of ["all_placements", "matching_parts", "orientations"]) {
      expect(states(v)[c]).toBe("open");
      expect(reasonsOf(v, c)).toContain("export-incomplete");
      expect(reasonsOf(v, c)).not.toContain("omission");
      expect(reasonsOf(v, c)).not.toContain("substitution");
    }
    expect(v.counts.assembled).toBeNull();
  });
  it("leaves an .xlsx-like container incomplete", () => {
    const w = new World(7);
    w.addExport("selected_bom", Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from([0, 1, 2, 3])]), {}, "sheet.xlsx");
    const v = w.run();
    expect(states(v).selected_bom).toBe("open");
    expect(v.counts.selected).toBeNull();
    expect(reasonsOf(v, "selected_bom")).not.toContain("omission");
  });
});

describe("AC-5 the manual step is read", () => {
  it("reads a hand-written table and report as met", () => {
    const w = new World(7);
    w.selected();
    w.report();
    const s = states(w.run());
    expect(s.selected_bom).toBe("met");
    expect(s.all_placements).toBe("met");
    expect(s.matching_parts).toBe("met");
    expect(s.orientations).toBe("met");
  });
  it("keeps orientations open when the rotation basis is empty", () => {
    const w = new World(7);
    w.selected();
    w.report({ rotation: Object.fromEntries(w.fx.rows.map((r) => [r.ref, [r.rotation, null]])) });
    const v = w.run();
    expect(states(v).orientations).toBe("open");
    expect(reasonsOf(v, "orientations")).toContain("rotation-basis-unknown");
    expect(states(v).all_placements).toBe("met");
  });
});

describe("AC-7 references survive capitalisation", () => {
  it("keeps every required reference upper-case", () => {
    const p = loadPackage(join(REPO, "hardware/carrier/assembly-requirements.yaml"));
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    for (const ref of p.value.required.keys()) expect(ref).toBe(ref.toUpperCase());
  });
});

describe("AC-8 no access beyond what is named", () => {
  it("imports nothing but yaml", () => {
    const src = readFileSync(join(REPO, "tools/hardware-check/src/supplier-capabilities.ts"), "utf8");
    const imports = [...src.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports).toEqual(["yaml"]);
    expect(src).not.toMatch(/\bimport\s*\(|\brequire\s*\(|process\.|Date\.now|new Date\(\)|fetch\(/);
  });
});
