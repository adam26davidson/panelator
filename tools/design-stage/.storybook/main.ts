import { existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { StorybookConfig } from "@storybook/react-vite";
import tailwindcss from "@tailwindcss/vite";
import type { InlineConfig } from "vite";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const designDir = process.env.PANELATOR_DESIGN_DIR;

// Full catalogue: each spec's design directory gets its own title prefix (the spec directory
// name), so two specs may use the same story title. Fixture specs live in their own namespace.
function catalogueStories(): NonNullable<StorybookConfig["stories"]> {
  const roots = [
    { root: join(here, "..", "..", "..", "specs"), rel: "../../../specs", prefix: "" },
    { root: join(here, "..", "test", "fixtures", "specs"), rel: "../test/fixtures/specs", prefix: "fixtures/" },
  ];
  const entries: { directory: string; files: string; titlePrefix: string }[] = [];
  for (const { root, rel, prefix } of roots) {
    if (!existsSync(root)) continue;
    for (const spec of readdirSync(root).sort()) {
      const dir = join(root, spec, "design");
      if (!existsSync(dir)) continue;
      if (!readdirSync(dir).some((f) => f.endsWith(".stories.tsx"))) continue;
      entries.push({ directory: `${rel}/${spec}/design`, files: "*.stories.tsx", titlePrefix: `${prefix}${spec}` });
    }
  }
  return entries;
}

const config: StorybookConfig = {
  framework: "@storybook/react-vite",
  stories: designDir ? [{ directory: designDir, files: "*.stories.tsx", titlePrefix: "" }] : catalogueStories(),
  addons: [],
  core: { disableTelemetry: true },
  async viteFinal(base: InlineConfig): Promise<InlineConfig> {
    // A story under a temporary directory cannot resolve bare imports from where it lives.
    // Exact matches: a plain "react" key would also rewrite "react/jsx-runtime".
    const alias = ["react", "react/jsx-runtime", "react/jsx-dev-runtime", "react-dom", "react-dom/client"].map(
      (id) => ({
        find: new RegExp(`^${id}$`),
        replacement: require.resolve(id),
      }),
    );
    const allow = [join(here, ".."), join(here, "..", "..", "..")];
    if (designDir) allow.push(designDir);
    return {
      ...base,
      plugins: [...(base.plugins ?? []), tailwindcss()],
      resolve: { ...base.resolve, alias },
      server: { ...base.server, fs: { ...base.server?.fs, allow } },
    };
  },
};

export default config;
