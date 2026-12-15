import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const path = (file: string) => join(root, file);
const read = (file: string) => readFileSync(path(file), "utf8");

/** The text under a second-level heading, up to the next one. */
function section(markdown: string, heading: string): string {
  const found = markdown.split(/^(?=## )/m).find((part) => part.startsWith(`## ${heading}\n`));
  if (found === undefined) throw new Error(`no "## ${heading}" section`);
  return found;
}

const notice = `Copyright Adam Davidson 2026.

This source describes Open Hardware and is licensed under the CERN-OHL-S v2.

You may redistribute and modify this source and make products using it
under the terms of the CERN-OHL-S v2 (https://ohwr.org/cern_ohl_s_v2.txt).

This source is distributed WITHOUT ANY EXPRESS OR IMPLIED WARRANTY,
INCLUDING OF MERCHANTABILITY, SATISFACTORY QUALITY AND FITNESS FOR A
PARTICULAR PURPOSE. Please see the CERN-OHL-S v2 for applicable conditions.

Source location: https://github.com/adam26davidson/panelator

As per CERN-OHL-S v2 section 4, should You produce hardware based on this
source, You must where practicable maintain the Source Location visible on
the external case of the panelator carrier board or other products you
make using this source.`;

// Signal, HUB75 pin, GPIO, socket pin, buffer (spec 119 AC-5).
const pins = [
  ["R1", "1", "GPIO42", "J2.6", "U1 channel 1"],
  ["G1", "2", "GPIO41", "J2.7", "U1 channel 2"],
  ["B1", "3", "GPIO40", "J2.8", "U1 channel 3"],
  ["R2", "5", "GPIO2", "J2.3", "U1 channel 4"],
  ["G2", "6", "GPIO1", "J2.2", "U1 channel 5"],
  ["B2", "7", "GPIO39", "J2.9", "U1 channel 6"],
  ["E", "8", "GPIO14", "J2.19", "U2 channel 3"],
  ["A", "9", "GPIO45", "J2.15", "U1 channel 7"],
  ["B", "10", "GPIO48", "J2.16", "U1 channel 8"],
  ["C", "11", "GPIO47", "J2.17", "U2 channel 1"],
  ["D", "12", "GPIO21", "J2.18", "U2 channel 2"],
  ["CLK", "13", "GPIO12", "J1.20", "U2 channel 4"],
  ["LAT", "14", "GPIO11", "J1.19", "U2 channel 5"],
  ["OE", "15", "GPIO10", "J1.18", "U2 channel 6"],
];

describe("hardware/ (spec 119)", () => {
  it("has CERN's CERN-OHL-S v2 text as its licence", () => {
    const hash = createHash("sha256").update(readFileSync(path("hardware/LICENSE"))).digest("hex");
    expect(hash).toBe("253ad3f89603e728abfa60c36fbcaf8225cf55c1eab12725f19fb3d74d647f3a");
  });

  it("has a README with the seven sections in order", () => {
    const headings = [...read("hardware/README.md").matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings).toEqual([
      "What this is",
      "Status",
      "Pin mapping",
      "Design notes",
      "Files",
      "Provenance",
      "Licence",
    ]);
  });

  it("carries the licence notice", () => {
    expect(section(read("hardware/README.md"), "Licence")).toContain(notice);
  });

  it("gives the fourteen signals of the pin mapping, in one table", () => {
    const table = section(read("hardware/README.md"), "Pin mapping")
      .split("\n")
      .filter((line) => line.startsWith("|"))
      .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
    const [header, , ...rows] = table;
    expect(header).toEqual(["Signal", "HUB75 pin", "GPIO", "Socket pin", "Buffer"]);
    expect(rows.sort()).toEqual([...pins].sort());
  });

  it("holds the moved design files", () => {
    for (const file of [
      "hardware/carrier/kicad/carrier/carrier.kicad_sch",
      "hardware/carrier/kicad/carrier/review/carrier.xml",
      "hardware/carrier/README.md",
    ]) {
      expect(existsSync(path(file)), file).toBe(true);
    }
  });

  it("keeps the A2 sources and quotation files together at their recorded hashes", () => {
    const project = "hardware/carrier/kicad/carrier";
    const pkg = `${project}/manufacturing`;
    const manifest = JSON.parse(read(`${pkg}/manifest.json`)) as {
      sources: Record<string, string>;
      outputs: Record<string, string>;
    };
    expect(Object.keys(manifest.sources).sort()).toEqual(["carrier.kicad_pcb", "carrier.kicad_pro", "carrier.kicad_sch"]);
    expect(Object.keys(manifest.outputs)).toEqual(expect.arrayContaining([
      "carrier-A2-gerbers.zip", "carrier-A2-bom.csv", "carrier-A2-cpl-DRAFT.csv", "placement-audit.csv", "ASSEMBLY-NOTES.md",
    ]));
    for (const [dir, hashes] of [[project, manifest.sources], [pkg, manifest.outputs]] as const) {
      for (const [file, hash] of Object.entries(hashes)) {
        expect(createHash("sha256").update(readFileSync(path(`${dir}/${file}`))).digest("hex"), file).toBe(hash);
      }
    }
    expect(read(`${pkg}/ASSEMBLY-NOTES.md`)).toBe(read("hardware/carrier/assembly-notes.md"));
  });

  it("leaves out other parties' files and the placeholder", () => {
    for (const file of [
      "hardware/carrier/reference/C18077853.pdf",
      "hardware/carrier/reference/dev-board-pinout.png",
      "hardware/carrier/reference/dev-board-pinout.avif",
      "hardware/.gitkeep",
    ]) {
      expect(existsSync(path(file)), file).toBe(false);
    }
  });

  it("says there is no layout only while there is none", () => {
    if (!/no PCB layout/i.test(section(read("hardware/README.md"), "Status"))) return;
    const outputs = readdirSync(path("hardware"), { recursive: true, encoding: "utf8" }).filter(
      (file) => /\.(kicad_pcb|gbr|drl)$/i.test(file),
    );
    expect(
      outputs,
      "layout or fabrication files were added: correct hardware/README.md (Status, Files) with them",
    ).toEqual([]);
  });
});

describe("root README (spec 119)", () => {
  it("states both licences", () => {
    const readme = read("README.md");
    const licence = section(readme, "Licence");
    for (const text of ["Apache-2.0", "CERN-OHL-S v2", "hardware/LICENSE"]) {
      expect(licence).toContain(text);
    }
    expect(readme).not.toContain("added when the hardware files move in");
  });
});

describe("root README (spec 142)", () => {
  const flat = (text: string): string => text.replace(/\s+/g, " ").trim();

  it("records that the predecessor is frozen and private, without a link", () => {
    const readme = read("README.md");
    const predecessor = section(readme, "Predecessor");
    const named = `Panelator grows out of char-matrix-dashboard, a desktop dashboard that
streamed 1-bit frames to the same panel over UDP. Its repository,
\`adam26davidson/char-matrix-dashboard\`, is private.`;
    const paragraph = `char-matrix-dashboard is frozen: the repository is archived and read-only,
and its README points here. Issues and pull requests belong in panelator.`;
    expect(flat(predecessor)).toContain(flat(named));
    expect(flat(predecessor)).toContain(flat(paragraph));
    // The predecessor is private, so a link to it is a 404 for public readers
    // (spec 179, docs/decisions/0024-readme-names-private-predecessor-without-link.md).
    expect(readme).not.toContain("github.com/adam26davidson/char-matrix-dashboard");
  });
});
