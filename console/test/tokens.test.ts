import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as ts from "typescript/unstable/ast";
import { createVirtualFileSystem } from "typescript/unstable/fs";
import { API } from "typescript/unstable/sync";
import { describe, expect, it } from "vitest";

// Spec 215: every colour of the console comes from a token of spec 051's design.
const root = join(import.meta.dirname, "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8");

const TOKENS_HTML = "specs/051-console/design/tokens.html";
const KIT = "specs/051-console/design/console-kit.tsx";
const STYLES = "console/src/app/styles.css";

const kitCss = (): string => {
  const m = /const CSS = `([\s\S]*?)`;/.exec(read(KIT));
  if (!m) throw new Error(`${KIT}: no CSS template string`);
  return m[1] ?? "";
};
const htmlRoot = (): string => {
  const m = /:root\s*\{([\s\S]*?)\n\s*\}/.exec(read(TOKENS_HTML));
  if (!m) throw new Error(`${TOKENS_HTML}: no :root block`);
  return m[1] ?? "";
};

const declarations = (css: string): Map<string, string[]> => {
  const out = new Map<string, string[]>();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    const list = out.get(m[1] as string) ?? [];
    list.push((m[2] as string).trim().replace(/\s+/g, " ").toLowerCase());
    out.set(m[1] as string, list);
  }
  return out;
};
const colours = (css: string) => new Map([...declarations(css)].filter(([name]) => name.startsWith("--color-")));

const LITERAL = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![0-9a-f])|\b(?:rgba?|hsla?)\(/gi;
const NEW_TOKENS: Record<string, string> = {
  "--color-on-solid": "#ffffff",
  "--color-warn-border": "#f0d4a4",
  "--color-danger-border": "#f4c1bc",
};

// Spec 364: metadata describes the landed measurements, not new layout choices.
const SIZE_SCALE = [
  1, 2, 3, 5, 10, 18, 22, 30, 36, 38, 40, 44, 48, 50, 52, 56, 60, 72, 120, 128, 132, 140, 148, 150, 168, 180, 200, 224,
  230, 300, 420, 440, 480, 880, 1160,
];
const MEASUREMENTS: Record<string, string> = {
  ...Object.fromEntries(SIZE_SCALE.map((n) => [`--size-${n}`, `${n}px`])),
  "--text-page-mobile": "24px",
  "--radius-2": "2px",
  "--radius-3": "3px",
  "--radius-5": "5px",
  "--radius-pill": "999px",
  "--radius-circle": "50%",
};
const BREAKPOINTS = { "--bp-tablet": "720px", "--bp-desktop": "1200px", "--bp-tablet-max": "1199px" };
const BASE = "tools/design-stage/src/tokens.css";
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const mediaConditions = (css: string) =>
  [...withoutComments(css).matchAll(/@media\s+([^{}]+)\{/g)].map((m) => (m[1] ?? "").trim());
const checkMedia = (source: string, css: string): string[] => {
  const allowed = new Set([
    "(min-width: 720px)",
    "(min-width: 1200px)",
    "(max-width: 1199px)",
    "(min-width: 720px) and (max-width: 1199px)",
  ]);
  return mediaConditions(css)
    .filter((condition) => !allowed.has(condition.replace(/\s+/g, " ")))
    .map((condition) => `${source}: media condition ${condition} is outside the named direction/bounds`);
};
const tokenRows = () => [...read(TOKENS_HTML).matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => m[1] ?? "");

const checkRecord = (file: string, css: string) => {
  const decl = declarations(css);
  for (const [name, value] of Object.entries({ ...MEASUREMENTS, ...BREAKPOINTS })) {
    expect({ file, name, values: decl.get(name) }).toEqual({ file, name, values: [value] });
  }
};

describe("the console's measurement record (spec 364)", () => {
  it("mirrors the named metadata in app and kit without flattening the responsive rail width", () => {
    for (const [file, css] of [
      [STYLES, read(STYLES)],
      [KIT, kitCss()],
    ] as const) {
      checkRecord(file, css);
      expect(declarations(css).get("--rail-w"), file).toEqual(["208px", "240px"]);
      expect(css, file).toMatch(/@media\s*\(min-width:\s*1200px\)\s*\{\s*\.c-root\s*\{\s*--rail-w:\s*240px;/);
      for (const [condition, token] of [
        ["min-width: 720px", "--bp-tablet"],
        ["min-width: 1200px", "--bp-desktop"],
        ["max-width: 1199px", "--bp-tablet-max"],
      ]) {
        expect(css, file).toContain(`${condition} -> ${token}`);
      }
      for (const name of Object.keys({ ...MEASUREMENTS, ...BREAKPOINTS })) {
        expect(css, `${file} ${name} is metadata only`).not.toContain(`var(${name})`);
      }
    }
  });
  it("keeps base measurement definitions, with only the console breakpoint overrides", () => {
    const base = declarations(read(BASE));
    expect(base.get("--bp-tablet")).toEqual(["820px"]);
    expect(base.get("--bp-desktop")).toEqual(["1440px"]);
    for (const [file, css] of [
      [TOKENS_HTML, htmlRoot()],
      [STYLES, read(STYLES)],
      [KIT, kitCss()],
    ] as const) {
      const own = declarations(css);
      // Kit intentionally inherits the base properties that it does not declare.
      const effective = file === KIT ? new Map([...base, ...own]) : own;
      for (const [name, values] of base) {
        if (!values.every((value) => /^\d+(?:\.\d+)?(?:px|%)$/.test(value))) continue;
        expect({ file, name, values: effective.get(name) }).toEqual({
          file,
          name,
          values: name in BREAKPOINTS ? [BREAKPOINTS[name as keyof typeof BREAKPOINTS]] : values,
        });
      }
    }
  });

  it("checks every real media condition, its direction and its conjunctions, not mapping comments", () => {
    for (const [file, css, expectedCount] of [
      [STYLES, read(STYLES), 28], // spec 446 adds ten, all of the named directions
      [KIT, kitCss(), 15],
    ] as const) {
      expect(mediaConditions(css), file).toHaveLength(expectedCount);
      expect(checkMedia(file, css)).toEqual([]);
      for (const condition of [
        "(min-width: 720px)",
        "(min-width: 1200px)",
        "(max-width: 1199px)",
        "(min-width: 720px) and (max-width: 1199px)",
      ]) {
        expect(mediaConditions(css), file).toContain(condition);
      }
    }
  });

  it.each([
    "(min-width: 820px)",
    "(max-width: 720px)",
    "(min-width: var(--bp-tablet))",
    "(min-width: 720px) or (max-width: 1199px)",
    "(width < 1200px)",
  ])("rejects changed media condition %s with a source diagnostic", (condition) => {
    expect(
      checkMedia("negative.css", `/* @media (min-width: 720px) {} */ @media ${condition} { .x { width: 8px; } }`),
    ).toEqual([`negative.css: media condition ${condition} is outside the named direction/bounds`]);
  });

  it("explicitly declares and names each measurement and console breakpoint on the token page", () => {
    checkRecord(TOKENS_HTML, htmlRoot());
    expect(declarations(htmlRoot()).get("--rail-w")).toEqual(["208px"]);
    for (const [name, value] of Object.entries({ ...MEASUREMENTS, ...BREAKPOINTS, "--rail-w": "208px" })) {
      const rows = tokenRows().filter((row) => row.includes(`<code>${name}</code>`));
      expect(rows, name).toHaveLength(1);
      expect(rows[0], name).toContain(value);
      const cells = [...(rows[0] ?? "").matchAll(/<td(?:\s[^>]*)?>([\s\S]*?)<\/td>/g)].map((m) => m[1] ?? "");
      expect(cells[2]?.replace(/<[^>]*>/g, "").trim().length, `${name} names existing uses`).toBeGreaterThan(0);
    }
    const html = read(TOKENS_HTML);
    for (const text of [
      "&lt; 720px",
      "720–1199px",
      "≥ 1200px",
      "Rendered at",
      "820 × 1180",
      "1440 × 900",
      "inclusive",
      "render sizes, not thresholds",
      "240px",
      "blocked-row",
      "waiting-message",
      "exact value and unit",
      "radius token",
    ]) {
      expect(html, text).toContain(text);
    }
    expect(tokenRows().find((row) => row.includes("--text-page-mobile"))).toContain("page title (mobile)");
    expect(tokenRows().find((row) => row.includes("--radius-pill"))).toContain("pill");
    expect(tokenRows().find((row) => row.includes("--size-44"))).toContain("tap target");
    const rail = tokenRows().find((row) => row.includes("<code>--rail-w</code>"));
    expect(rail).toContain("208px default; 240px at min-width: 1200px");
    for (const [name, meaning] of [
      ["--bp-tablet", "inclusive tablet lower bound; min-width: 720px"],
      ["--bp-desktop", "inclusive desktop lower bound; min-width: 1200px"],
      ["--bp-tablet-max", "retained inclusive upper bound for narrow/tablet-only rules; max-width: 1199px"],
      ["--size-224", "blocked-row column in the later console addition"],
      ["--size-480", "waiting-message limit in the later console addition"],
    ])
      expect(
        tokenRows().find((row) => row.includes(`<code>${name}</code>`)),
        name,
      ).toContain(meaning);
    for (const [name, range, render] of [
      ["mobile", "&lt; 720px", "390 × 844"],
      ["tablet", "720–1199px", "820 × 1180"],
      ["desktop", "≥ 1200px", "1440 × 900"],
    ])
      expect(tokenRows().find((row) => row.startsWith(`<td>${name}</td>`))).toContain(
        `<td>${range}</td><td>${render}</td>`,
      );
  });
});

const singleLength = /^([+-]?(?:\d*\.)?\d+)([a-z]+|%)$/i;
const canonicalLength = (value: string) => {
  const match = singleLength.exec(value);
  return match ? `${Number(match[1])}${match[2]?.toLowerCase()}` : value;
};

// Only explicit named rows and inherited base definitions admit values. In particular,
// a number in a colour, compound shadow, sample or explanatory prose is not a token.
const measurementSet = (recordCss = htmlRoot()) => {
  const named = new Set(tokenRows().flatMap((row) => [...row.matchAll(/<code>(--[\w-]+)<\/code>/g)].map((m) => m[1])));
  const measurements = new Set<string>();
  const radii = new Set<string>();
  const add = (name: string, values: string[]) => {
    if (name.startsWith("--bp-")) return;
    for (const value of values) {
      if (!singleLength.test(value)) continue;
      measurements.add(canonicalLength(value));
      if (name.startsWith("--radius-")) radii.add(canonicalLength(value));
    }
  };
  for (const [name, values] of declarations(read(BASE))) add(name, values);
  for (const [name, values] of declarations(recordCss)) if (named.has(name)) add(name, values);
  // The one scoped measurement override is explicitly named in the rail's value cell.
  const railRow = tokenRows().find((row) => row.includes("<code>--rail-w</code>")) ?? "";
  const railDesktop = /; (\d+px) at min-width: 1200px/.exec(railRow)?.[1];
  if (railDesktop) add("--rail-w", [railDesktop]);
  return { measurements, radii };
};
type MeasurementSet = ReturnType<typeof measurementSet>;
const cssProperty = (property: string) => property.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const negativeOffset =
  /^(?:margin(?:-|$)|top$|right$|bottom$|left$|inset(?:-|$)|outline-offset$|text-indent$|translate$|transform$|box-shadow$|text-shadow$|background-position(?:-|$)|object-position$)/;

const checkValue = (source: string, property: string, value: string, tokens: MeasurementSet): string[] => {
  const prop = cssProperty(property);
  const radius = prop.includes("radius");
  const errors: string[] = [];
  // Ignore quoted content and simple token references, not var() fallback measurements.
  const stripped = value.replace(/var\(\s*--[\w-]+\s*\)|"[^"]*"|'[^']*'/g, "");
  for (const match of stripped.matchAll(/(?<![\w.-])([+-]?(?:\d*\.)?\d+)([a-z]+|%)(?![\w-])/gi)) {
    const literal = match[0];
    const n = Number(match[1]);
    const unit = (match[2] ?? "").toLowerCase();
    if (n === 0) continue;
    if (unit === "%" && !radius) continue; // chart, transform, layout and skeleton geometry
    if (unit === "fr" && !radius) continue;
    if (n === 100 && /^(?:vh|vw)$/.test(unit) && /(?:width|height|block-size|inline-size)$/.test(prop)) continue;
    const allowed = radius ? tokens.radii : tokens.measurements;
    const negative = n < 0;
    const key = `${negative ? Math.abs(n) : n}${unit}`;
    if ((negative && !negativeOffset.test(prop)) || !allowed.has(key)) {
      errors.push(`${source}: ${prop}: ${literal} is not a named ${radius ? "radius" : "measurement"}`);
    }
  }
  return errors;
};

const checkCssMeasurements = (source: string, css: string, recordCss = htmlRoot()): string[] => {
  const tokens = measurementSet(recordCss);
  const errors: string[] = [];
  // Leaf blocks are ordinary CSS rules, including those nested inside media rules.
  // This deliberately excludes conditions, selectors, comments and token definitions.
  for (const block of withoutComments(css).matchAll(/\{([^{}]*)\}/g)) {
    for (const declaration of (block[1] ?? "").split(";")) {
      const match = /^\s*([\w-]+)\s*:\s*([\s\S]*)$/.exec(declaration);
      if (!match || match[1]?.startsWith("--")) continue;
      errors.push(...checkValue(source, match[1] ?? "", match[2] ?? "", tokens));
    }
  }
  return errors;
};

function* tsxFiles(directory: string): Generator<string> {
  for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
    const path = `${directory}/${entry.name}`;
    if (entry.isDirectory()) yield* tsxFiles(path);
    else if (entry.isFile() && /\.tsx?$/.test(entry.name)) yield path;
  }
}

// React numbers in these properties are not pixel dimensions. Everything else in
// an inline style is checked as a length; string values are always scanned for units.
const unitlessProperties = new Set([
  "aspectRatio",
  "animationIterationCount",
  "columnCount",
  "fillOpacity",
  "flex",
  "flexGrow",
  "flexShrink",
  "fontWeight",
  "gridArea",
  "gridColumn",
  "gridColumnEnd",
  "gridColumnStart",
  "gridRow",
  "gridRowEnd",
  "gridRowStart",
  "lineHeight",
  "opacity",
  "order",
  "orphans",
  "scale",
  "strokeOpacity",
  "strokeWidth",
  "tabSize",
  "widows",
  "zIndex",
]);

// TypeScript 7 exposes its compiler through the native API and AST subpaths.
// This virtual project loads only the text under inspection, never its imports.
const VIRTUAL_CONFIG = "/panelator-token-check/tsconfig.json";
const VIRTUAL_SOURCE = "/panelator-token-check/source.tsx";
const checkTsxMeasurements = (source: string, text: string): string[] => {
  const virtualFs = createVirtualFileSystem({
    [VIRTUAL_CONFIG]: JSON.stringify({
      compilerOptions: { noLib: true, noResolve: true, jsx: "preserve", types: [] },
      files: ["source.tsx"],
    }),
    [VIRTUAL_SOURCE]: text,
  });
  const compiler = new API({ cwd: "/panelator-token-check", fs: virtualFs });
  try {
    using snapshot = compiler.updateSnapshot({ openProjects: [VIRTUAL_CONFIG] });
    const project = snapshot.getProject(VIRTUAL_CONFIG);
    const file = project?.program.getSourceFile(VIRTUAL_SOURCE);
    if (!project || !file) throw new Error(`${source}: compiler did not load the virtual source`);
    // The binder resolves local aliases and lexical scopes, not textually similar names
    // elsewhere in the file. No design code is executed.
    const checker = project.checker;
    if (file.text !== text)
      throw new Error(`${source}: stale virtual source: ${JSON.stringify(file.text.slice(0, 100))}`);
    const tokens = measurementSet();
    const errors: string[] = [];
    const at = (node: ts.Node) => `${source}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`;

    const initializer = (node: ts.Expression): ts.Expression | undefined => {
      const symbol = ts.isShorthandPropertyAssignment(node.parent)
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(ts.isPropertyAccessExpression(node) ? node.name : node);
      const decl = symbol?.valueDeclaration?.resolve();
      if (
        decl &&
        (ts.isVariableDeclaration(decl) ||
          ts.isParameterDeclaration(decl) ||
          ts.isBindingElement(decl) ||
          ts.isPropertyAssignment(decl))
      )
        return decl.initializer;
      return undefined;
    };
    const unwrap = (node: ts.Expression): ts.Expression => {
      if (
        ts.isParenthesizedExpression(node) ||
        ts.isAsExpression(node) ||
        ts.isSatisfiesExpression(node) ||
        ts.isNonNullExpression(node)
      )
        return unwrap(node.expression);
      return node;
    };

    const expression = (
      input: ts.Expression,
      property: string,
      numericString = false,
      seen = new Set<ts.Node>(),
    ): void => {
      const node = unwrap(input);
      if (seen.has(node)) return;
      seen.add(node);
      const check = (value: string) => errors.push(...checkValue(at(node), property, value, tokens));
      if (ts.isNumericLiteral(node) || (ts.isPrefixUnaryExpression(node) && ts.isNumericLiteral(node.operand))) {
        if (!unitlessProperties.has(property)) check(`${node.getText(file)}px`);
      } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
        check(numericString && /^\d+(?:\.\d+)?$/.test(node.text) ? `${node.text}px` : node.text);
      } else if (ts.isTemplateExpression(node)) {
        check(node.head.text);
        for (const span of node.templateSpans) check(span.literal.text);
      } else if (ts.isConditionalExpression(node)) {
        expression(node.whenTrue, property, numericString, seen);
        expression(node.whenFalse, property, numericString, seen);
      } else if (
        ts.isBinaryExpression(node) &&
        [
          ts.SyntaxKind.QuestionQuestionToken,
          ts.SyntaxKind.BarBarToken,
          ts.SyntaxKind.AmpersandAmpersandToken,
        ].includes(node.operatorToken.kind)
      ) {
        expression(node.left, property, numericString, seen);
        expression(node.right, property, numericString, seen);
      } else if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
        const value = initializer(node);
        if (value) expression(value, property, numericString, seen);
      }
      // Arithmetic, data lookups and calls are not literal fixed dimensions. Their
      // chart/metric operands must not be reinterpreted as React pixel dimensions.
    };

    const style = (input: ts.Expression, seen = new Set<ts.Node>()): void => {
      const node = unwrap(input);
      if (seen.has(node)) return;
      seen.add(node);
      if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
        const value = initializer(node);
        if (value) style(value, seen);
      } else if (ts.isObjectLiteralExpression(node)) {
        for (const prop of node.properties) {
          if (ts.isSpreadAssignment(prop)) style(prop.expression, seen);
          else if (ts.isPropertyAssignment(prop))
            expression(prop.initializer, prop.name.getText(file).replace(/^['"]|['"]$/g, ""));
          else if (ts.isShorthandPropertyAssignment(prop) && ts.isIdentifier(prop.name))
            expression(prop.name, prop.name.text);
        }
      } else if (ts.isConditionalExpression(node)) {
        style(node.whenTrue, seen);
        style(node.whenFalse, seen);
      }
    };

    const skeletonProperties: Record<string, string> = { h: "height", w: "width", r: "borderRadius" };
    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(file);
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr) || !attr.initializer) continue;
          const name = attr.name.getText(file);
          const value = ts.isJsxExpression(attr.initializer) ? attr.initializer.expression : attr.initializer;
          if (!value) continue;
          if (name === "style") style(value);
          else if (tag === "Skel" && name in skeletonProperties) expression(value, skeletonProperties[name] ?? name);
          else if (["svg", "img", "canvas", "video"].includes(tag) && ["width", "height"].includes(name))
            expression(value, name, true);
        }
      } else if (ts.isCallExpression(node)) {
        const callee = node.expression;
        const icon =
          (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
          ["Icon", "ICON", "TAB_ICON"].includes(callee.expression.getText(file));
        const size = icon
          ? node.arguments[0]
          : ts.isIdentifier(callee) && callee.text === "svg"
            ? node.arguments[1]
            : undefined;
        if (size) expression(size, "width");
      } else if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node) || ts.isArrowFunction(node)) {
        const name =
          (!ts.isArrowFunction(node) ? node.name?.getText(file) : undefined) ??
          (ts.isVariableDeclaration(node.parent) ? node.parent.name.getText(file) : "");
        if (name === "Skel") {
          for (const parameter of node.parameters) {
            if (!ts.isObjectBindingPattern(parameter.name)) continue;
            for (const binding of parameter.name.elements) {
              if (!binding.name) continue;
              const property = skeletonProperties[(binding.propertyName ?? binding.name).getText(file)];
              if (binding.initializer && property) expression(binding.initializer, property);
            }
          }
        } else if (name === "svg") {
          const size = node.parameters[1]?.initializer;
          if (size) expression(size, "width");
        }
      }
      node.forEachChild(visit);
    };
    visit(file);
    return errors;
  } finally {
    compiler.close();
  }
};

describe("named measurement membership (spec 364 AC-5)", () => {
  it("checks every ordinary app and kit CSS declaration", () => {
    for (const [file, css] of [
      [STYLES, read(STYLES)],
      [KIT, kitCss()],
    ] as const) {
      expect(checkCssMeasurements(file, css)).toEqual([]);
    }
  });

  it("checks inline styles, referenced style objects, skeletons and displayed icons without executing TSX", () => {
    const files = [...tsxFiles("console/src"), ...tsxFiles("specs/051-console/design")];
    expect(files).toContain("console/src/shared/ui/Icon.tsx");
    expect(files).toContain(KIT);
    expect(files).toContain("specs/051-console/design/home.stories.tsx");
    for (const file of files) expect(checkTsxMeasurements(file, read(file)), file).toEqual([]);
  });

  it.each([
    ["width: 23px", "23px"],
    ["padding: 0 23px 8px", "23px"],
    ["font-size: 23px", "23px"],
    ["border: 23px solid currentColor", "23px"],
    ["outline: 23px solid currentColor", "23px"],
    ["box-shadow: 0 -23px 8px currentColor", "-23px"],
    ["border-radius: 23%", "23%"],
    ["border-radius: 8px", "8px"],
    ["width: 8rem", "8rem"],
    ["height: 23vh", "23vh"],
    ["width: -8px", "-8px"],
  ])("rejects CSS %s and names the source and value", (declaration, value) => {
    const errors = checkCssMeasurements("negative.css", `.x { ${declaration}; }`);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).toContain("negative.css:");
    expect(errors.join("\n")).toContain(value);
  });

  it.each([
    "width: 8px",
    "border-radius: 999px",
    "border-radius: 50%",
    "top: -8px",
    "outline-offset: -3px",
    "padding: 0",
    "left: 23%",
    "line-height: 1.23",
    "height: 100vh",
    "width: 100vw",
    "grid-template-columns: minmax(0, 1.3fr) 8px",
    "box-shadow: 0 1px 2px currentColor",
    "padding: var(--space-2)",
    "display: grid",
  ])("admits structural or named CSS %s", (declaration) => {
    expect(checkCssMeasurements("positive.css", `.x { ${declaration}; }`)).toEqual([]);
  });

  it("does not invent measurement tokens from prose, colours, samples, shadows or unnamed declarations", () => {
    expect(
      checkCssMeasurements("negative.css", ".x { width: 23px; }", `${htmlRoot()} --unrecorded: 23px;`),
    ).not.toEqual([]);
    expect(
      checkCssMeasurements(
        "positive.css",
        "/* width: 23px */ :root { --shadow-example: 0 23px 0; } @media (min-width: 720px) { .x { width: 8px; } }",
      ),
    ).toEqual([]);
  });

  it.each([
    ["<div style={{ width: 23 }} />", "23px"],
    ['<div style={{ padding: "8px 23px" }} />', "23px"],
    ['<div style={{ borderRadius: "23%" }} />', "23%"],
    ["const dims = { height: 23 }; const el = <div style={dims} />;", "23px"],
    ["const dims = { width: 23 }; const el = <div style={{ ...dims }} />;", "23px"],
    ["const styles = { card: { width: 23 } }; const el = <div style={styles.card} />;", "23px"],
    ["<Skel h={23} />", "23px"],
    ["<Skel w={23} />", "23px"],
    ["<Skel r={23} />", "23px"],
    ['function Skel({ h = 23, w = "100%", r = 6 }) { return null; }', "23px"],
    ["function Skel({ h = 16, w = 23, r = 6 }) { return null; }", "23px"],
    ['function Skel({ h = 16, w = "100%", r = 23 }) { return null; }', "23px"],
    ['<svg width={23} height="23" viewBox="0 0 23 23" />', "23px"],
    ["<svg width={s ?? 23} />", "23px"],
    ["Icon.lock(23)", "23px"],
    ['Icon["lock"](23)', "23px"],
    ["ICON[id](23)", "23px"],
    ["TAB_ICON[id](23)", "23px"],
    ["const svg = (d, size = 23) => <svg width={size} />;", "23px"],
    ['svg(<path d="M23 23" />, 23)', "23px"],
  ])("rejects TSX measurement in %s", (text, value) => {
    const errors = checkTsxMeasurements("negative.tsx", text);
    expect(errors.length).toBeGreaterThan(0);
    expect(errors.join("\n")).toContain("negative.tsx:");
    expect(errors.join("\n")).toContain(value);
  });

  it.each([
    '<div style={{ width: 8, borderRadius: "999px", top: -8 }} />',
    '<div style={{ borderRadius: "50%", height: 0, left: "23%", lineHeight: 1.23 }} />',
    "<div style={{ fontWeight: 650, flex: 1, opacity: 0.23, zIndex: 23 }} />",
    '<Skel h={8} w="23%" r={6} />',
    'function Skel({ h = 16, w = "100%", r = 6 }) { return null; }',
    'const svg = (d, size = 18) => <svg width={size} height={size}><rect width="23" height="23" rx="23" /><path d="M23 23" /></svg>;',
    'const data = { value: 23, timestamp: 123 }; const el = <svg viewBox="0 0 23 23"><circle r={23} /></svg>;',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is TSX source to parse, not execute.
    "const cols = { gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }; const el = <div style={cols} />;",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: this is TSX source to parse, not execute.
    "<div style={{ left: `${x(23)}%`, width: `${data.value}%` }} />",
    'Icon.lock(8); ICON[id](22); TAB_ICON[id](22); svg(<path d="M23 23" />, 18);',
  ])("admits named TSX dimensions and structural/drawing geometry in %s", (text) => {
    expect(checkTsxMeasurements("positive.tsx", text)).toEqual([]);
  });
});

describe("the console's colours come from tokens (spec 215)", () => {
  it("has no colour literal outside a token declaration", () => {
    const stripped = (css: string) => css.replace(/--[\w-]+\s*:[^;]*;/g, "");
    const found: string[] = [];
    for (const [file, css] of [
      [KIT, kitCss()],
      [STYLES, read(STYLES)],
    ] as const) {
      for (const lit of stripped(css).match(LITERAL) ?? []) found.push(`${file}: ${lit}`);
    }
    expect(found).toEqual([]);
  });

  it("declares the three new tokens in all three places", () => {
    const places = { [TOKENS_HTML]: htmlRoot(), [KIT]: kitCss(), [STYLES]: read(STYLES) };
    for (const [file, css] of Object.entries(places)) {
      const decl = declarations(css);
      for (const [name, value] of Object.entries(NEW_TOKENS)) {
        expect({ file, name, values: decl.get(name) }).toEqual({ file, name, values: [value] });
      }
    }
  });

  it("keeps one token set across tokens.html, the kit and the stylesheet", () => {
    const html = colours(htmlRoot());
    const styles = colours(read(STYLES));
    expect([...styles].sort()).toEqual([...html].sort());
    for (const [name, values] of colours(kitCss())) expect({ name, values }).toEqual({ name, values: html.get(name) });
  });
});
