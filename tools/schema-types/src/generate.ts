/**
 * Generates web/'s TypeScript wire types from the committed schemas of schemas/product/ (spec 210 AC-11).
 *
 * As a script (`pnpm -F @panelator/schema-types generate`, from any directory) it runs the emitter, which writes
 * schemas/product/ from the Rust types, and then writes web/src/shared/api/wire.gen.ts. As a module it exports the
 * generation as a function, which the test of AC-12 calls without running cargo.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { compile, type JSONSchema } from "json-schema-to-typescript";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const productDir = join(root, "schemas/product");
export const outputFile = join(root, "web/src/shared/api/wire.gen.ts");
export const regenerateCommand = "pnpm -F @panelator/schema-types generate";

/**
 * The root types and their schema files, in the order they are generated: the four wire types of spec 210 and the
 * API bodies of spec 217 AC-13. These are every schema of schemas/product/.
 */
export const schemaFiles = {
  ScreenConfig: "screen-config.schema.json",
  WidgetManifest: "widget-manifest.schema.json",
  BoardMessage: "board-message.schema.json",
  BackendMessage: "backend-message.schema.json",
  BoardList: "api-board-list.schema.json",
  Board: "api-board.schema.json",
  ScreenList: "api-screen-list.schema.json",
  Screen: "api-screen.schema.json",
  ScreenWrite: "api-screen-write.schema.json",
  ApplyRequest: "api-apply-request.schema.json",
  ApplyResult: "api-apply-result.schema.json",
  AppliedScreen: "api-applied-screen.schema.json",
  WidgetList: "api-widget-list.schema.json",
  ApiError: "api-error.schema.json",
  EmailLoginRequest: "api-email-login-request.schema.json",
  EmailVerifyRequest: "api-email-verify-request.schema.json",
  LoginMethods: "api-login-methods.schema.json",
  Account: "api-account.schema.json",
  ClaimRequest: "api-claim-request.schema.json",
  FactoryResetResult: "api-factory-reset-result.schema.json",
  BoardTimezone: "api-board-timezone.schema.json",
  TimezoneResult: "api-timezone-result.schema.json",
  TimezoneList: "api-timezone-list.schema.json",
  Asset: "api-asset.schema.json",
  AssetList: "api-asset-list.schema.json",
  ImageAsset: "image-asset.schema.json",
  ImageFrames: "image-frames.schema.json",
  BoardReports: "api-board-reports.schema.json",
  BoardLiveEvent: "api-board-live-event.schema.json",
} as const;

type Schema = Record<string, unknown>;

/** Reads every committed schema. */
export function readSchemas(): Record<keyof typeof schemaFiles, Schema> {
  const read = (file: string) => JSON.parse(readFileSync(join(productDir, file), "utf8")) as Schema;
  return Object.fromEntries(Object.entries(schemaFiles).map(([name, file]) => [name, read(file)])) as Record<
    keyof typeof schemaFiles,
    Schema
  >;
}

/** Whether two converted definitions are the same type: equal once their `title` is set aside. */
function sameType(a: unknown, b: unknown): boolean {
  const { title: _a, ...restA } = a as Schema;
  const { title: _b, ...restB } = b as Schema;
  return JSON.stringify(restA) === JSON.stringify(restB);
}

/**
 * A copy of `value` the generator reads as schemars means it: every `$ref` to `#/$defs/<name>` points at
 * `#/definitions/<name>`, and a `$ref` loses its sibling keywords (a field's `description`), which would otherwise make
 * the generator declare a copy of the referenced type under a numbered name.
 */
function toDefinitions(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toDefinitions);
  if (value === null || typeof value !== "object") return value;
  const ref = (value as Schema).$ref;
  if (typeof ref === "string") return { $ref: ref.replace(/^#\/\$defs\//, "#/definitions/") };
  const out: Schema = {};
  for (const [key, member] of Object.entries(value)) {
    out[key] = toDefinitions(member);
  }
  return out;
}

/**
 * The text of wire.gen.ts for the given schemas. The schemas are merged in memory into one document whose
 * definitions are every root type and every named definition, so a definition several schemas share (`Panel`) is
 * exported once, and so is a root type that another schema holds as a definition (`Board` in `BoardList`), the two
 * differing only by `title`; any other difference is an error. `$defs` is read as `definitions`, which the generator
 * follows. The schemas themselves are not changed.
 */
export async function generate(schemas: Record<keyof typeof schemaFiles, Schema>): Promise<string> {
  const definitions: Schema = {};
  for (const [name, schema] of Object.entries(schemas)) {
    const { $schema: _schema, $defs, ...rootType } = schema;
    for (const [defName, def] of Object.entries(($defs ?? {}) as Schema)) {
      const converted = toDefinitions(def);
      const known = definitions[defName];
      if (known === undefined) {
        definitions[defName] = converted;
      } else if (!sameType(known, converted)) {
        throw new Error(`the definition ${defName} differs between the schemas`);
      }
    }
    const root = { ...(toDefinitions(rootType) as Schema), title: name };
    const known = definitions[name];
    if (known !== undefined && !sameType(known, root)) {
      throw new Error(`the root type ${name} differs from the definition of that name in another schema`);
    }
    definitions[name] = root;
  }
  // The document's root is ScreenConfig, so a reference to that definition is a reference to the root.
  const { ScreenConfig: rootType, ...others } = JSON.parse(
    JSON.stringify(definitions).replaceAll('"$ref":"#/definitions/ScreenConfig"', '"$ref":"#"'),
  ) as Schema;
  const document = { ...(rootType as Schema), definitions: others } as JSONSchema;
  const body = await compile(document, "ScreenConfig", {
    bannerComment: "",
    unreachableDefinitions: true,
    maxItems: -1,
    additionalProperties: false,
    strictIndexSignatures: true,
    cwd: productDir,
    format: true,
    style: { printWidth: 120, singleQuote: false, trailingComma: "all" },
  });
  // Every type is a definition of the merged document, which no reader sees: drop the generator's note naming it.
  const text = body.replace(/\n \*\n \* This interface was referenced by `ScreenConfig`'s JSON-Schema\n \* via the `definition` "\w+"\./g, "");
  return `// Generated from schemas/product/ by tools/schema-types: do not edit. Regenerate with \`${regenerateCommand}\`.\n\n${text.trimStart()}`;
}

async function main(): Promise<void> {
  execFileSync("cargo", ["run", "--locked", "--quiet", "--bin", "panelator-emit-schemas"], {
    cwd: join(root, "backend"),
    stdio: "inherit",
  });
  writeFileSync(outputFile, await generate(readSchemas()));
  console.log(`wrote ${outputFile}`);
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
