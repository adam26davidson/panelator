import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";

export const output = resolve(import.meta.dirname, "./src/shared/ui/pixel/tokens.css");

function block(selector: string, roles: Record<string, string>) {
  const properties = Object.entries(roles).map(([name, value]) => `  --px-${name}: ${String(value).toLowerCase()};`);
  return [`${selector} {`, ...properties, "}"].join("\n");
}

export function pixelTokens() {
  const source = readFileSync(resolve(import.meta.dirname, "../DESIGN.md"), "utf8");
  const frontmatter = source.split(/^---\s*$/m)[1];
  if (!frontmatter) throw new Error("Missing DESIGN.md front matter");
  const { colors, spacing, typography } = parse(frontmatter) as {
    colors: Record<"wave" | "loop", Record<string, string>>;
    spacing: Record<string, string>;
    typography: Record<string, { fontSize: string; lineHeight: string }>;
  };
  if (Object.keys(colors.wave).sort().join() !== Object.keys(colors.loop).sort().join()) {
    throw new Error("Wave and Loop must supply the same color roles");
  }
  const metrics = { ...spacing };
  for (const [role, type] of Object.entries(typography)) {
    metrics[`${role}-size`] = type.fontSize;
    metrics[`${role}-line`] = type.lineHeight;
  }
  return (
    [
      "/* Generated from DESIGN.md with node web/pixel-tokens.ts */",
      block("[data-pixel-theme]", metrics),
      block('[data-pixel-theme="wave"]', colors.wave),
      block('[data-pixel-theme="loop"]', colors.loop),
    ].join("\n\n") + "\n"
  );
}

if (import.meta.main) writeFileSync(output, pixelTokens());
