// The built-in widgets' manifests against the committed manifest schema (spec 216 AC-9 a): every
// widgets/*/manifest.json validates against schemas/product/widget-manifest.schema.json, its config_schema compiles as
// a draft 2020-12 schema, and `{}` and the configs of the widget's conformance scenes validate against it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { productDir, root } from "../src/generate.ts";

type Manifest = { name: string; config_schema: object };
type Scene = { placements: { module: string; config: unknown }[] };

const widgetsDir = join(root, "widgets");
const manifests = readdirSync(widgetsDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && existsSync(join(widgetsDir, entry.name, "manifest.json")))
  .map((entry) => entry.name)
  .sort();

const scenesDir = join(root, "sdk/conformance/scenes");
const sceneConfigs = (module: string) =>
  readdirSync(scenesDir)
    .filter((file) => file.endsWith(".json"))
    .sort()
    .flatMap((file) =>
      (JSON.parse(readFileSync(join(scenesDir, file), "utf8")) as Scene).placements
        .filter((p) => p.module === module)
        .map((p, i) => ({ where: `${file} placement ${i}`, config: p.config })),
    );

// The integer formats schemars writes for Rust's integer types, as schema-types.test.ts sets them up.
const ajv = new Ajv2020({
  allErrors: true,
  formats: { uint8: true, uint16: true, uint32: true, int16: true },
});
const validateManifest = ajv.compile(
  JSON.parse(readFileSync(join(productDir, "widget-manifest.schema.json"), "utf8")) as object,
);

describe("the built-in widgets' manifests (spec 216 AC-9 a)", () => {
  it("there is at least one", () => {
    expect(manifests.length).toBeGreaterThan(0);
  });

  for (const dir of manifests) {
    const manifest = JSON.parse(readFileSync(join(widgetsDir, dir, "manifest.json"), "utf8")) as Manifest;

    it(`widgets/${dir}/manifest.json validates against the manifest schema`, () => {
      if (!validateManifest(manifest)) throw new Error(ajv.errorsText(validateManifest.errors));
    });

    it(`widgets/${dir}: its config_schema compiles and accepts {} and its scenes' configs`, () => {
      const config = new Ajv2020({ allErrors: true, strict: true }).compile(manifest.config_schema);
      expect(config({}), "{}").toBe(true);
      for (const { where, config: c } of sceneConfigs(manifest.name)) {
        const invalid = (c as { timezone?: string }).timezone === "Mars/Olympus";
        expect(config(c), `${where}: ${JSON.stringify(c)}`).toBe(!invalid);
      }
    });
  }

  it("the clock's scenes hold its configs, one of them written to be invalid", () => {
    const configs = sceneConfigs("clock");
    expect(configs.length).toBe(14);
    expect(configs.filter((c) => (c.config as { timezone?: string }).timezone === "Mars/Olympus").length).toBe(1);
  });
});
