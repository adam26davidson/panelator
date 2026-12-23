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
      // `x-picker` is an annotation for the config form (spec 349 AC-14), not a constraint.
      const config = new Ajv2020({ allErrors: true, strict: true })
        .addKeyword({ keyword: "x-picker", schemaType: "string" })
        .compile(manifest.config_schema);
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

  it("the image widget's config takes an ImageAsset and an ImageFrames under image, and nothing else", () => {
    const manifest = JSON.parse(readFileSync(join(widgetsDir, "image", "manifest.json"), "utf8")) as Manifest;
    const config = new Ajv2020({ allErrors: true, strict: true })
      .addKeyword({ keyword: "x-picker", schemaType: "string" })
      .compile(manifest.config_schema);
    const asset = { asset: "6f1c1c2e-5a0b-4f0e-9d52-0c7a4f7f2b11", fit: "cover" };
    expect(config({ image: asset })).toBe(true);
    expect(config({ image: { name: "a-8x8-cover", width: 8, height: 8, frames: 1, delays_ms: [] } })).toBe(true);
    expect(config(asset)).toBe(false);
    expect(config({ image: "x" })).toBe(false);
    expect(sceneConfigs("image").length).toBe(8);
  });
});
