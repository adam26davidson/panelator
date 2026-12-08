import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import type { Profile } from "../types.ts";
import { validateSchema } from "../credentials/catalogue.ts";

export function listProfiles(agentsDir: string): string[] {
  return readdirSync(join(agentsDir, "profiles"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

export const STAGE_PROFILES: readonly string[] = ["design", "security", "spec"];

export function implementationProfiles(agentsDir: string): string[] {
  return listProfiles(agentsDir).filter((n) => !STAGE_PROFILES.includes(n));
}

// The path is the repository's, not agentsDir's: it is what a finding cites (spec 176 AC-1).
export function criteriaCitation(name: string, file: string): string {
  const path = `agents/profiles/${name}/${file}`;
  return `Review criteria: \`${path}\`. A finding that rests on one of the numbered criteria below cites it as \`rule:${path} criterion N\`, with N its number (for example \`rule:${path} criterion 2\`); a bare \`criterion N\` does not validate.`;
}

export function resolveProfile(agentsDir: string, name: string): Profile {
  const dir = join(agentsDir, "profiles", name);
  if (!/^[a-z][a-z0-9-]*$/.test(name) || !existsSync(join(dir, "profile.yaml"))) throw new Error(`unknown profile: ${name}`);
  const y = parse(readFileSync(join(dir, "profile.yaml"), "utf8")) as Record<string, unknown>;
  if (Object.hasOwn(y, "credential_hook")) throw new Error(`profile ${name}: unknown key credential_hook (use credentials: [<name>, ...])`);
  const v = validateSchema("profile", y);
  if (!v.ok) throw new Error(`profile ${name}: ${v.errors.join("; ")}`);
  const tools = Array.isArray(y.tools) ? (y.tools as string[]) : [];
  const criteriaFile = typeof y.review_criteria === "string" ? y.review_criteria : null;
  return {
    name,
    dir,
    skillsDir: join(dir, "skills"),
    instructions: existsSync(join(dir, "instructions.md")) ? readFileSync(join(dir, "instructions.md"), "utf8") : "",
    tools,
    credentials: y.credentials as string[],
    reviewCriteria: criteriaFile ? `${criteriaCitation(name, criteriaFile)}\n\n${readFileSync(join(dir, criteriaFile), "utf8")}` : undefined,
  };
}

export function readSensitiveGlobs(agentsDir: string): string[] {
  return readFileSync(join(agentsDir, "sensitive-paths.txt"), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}
