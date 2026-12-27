import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { mentionAccounts, mentionName } from "../src/contacts/mentions.ts";
import { renderPrompt } from "../src/stages/prompt.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";

const cfg = { maintainer: "the-maintainer", app: { id: 1, installation_id: 1, private_key_path: "", bot_login: "the-app[bot]" } };
const BASE = "`@the-maintainer` (the maintainer), `@the-app[bot]` (the App)";
const entry = (party: string, channel: string) => ({ party, channel, approved_at: "2026-12-01T00:00:00.000Z", question_comment_id: 1, issue: 1 });

async function world(content?: string) {
  const paths = statePaths(join(mkdtempSync(join(tmpdir(), "mentions-")), "state"));
  await ensureStateDirs(paths);
  if (content !== undefined) {
    await mkdir(dirname(paths.contactsParties), { recursive: true });
    await writeFile(paths.contactsParties, content);
  }
  return paths;
}

describe("mentionName (spec 175 AC-3)", () => {
  it("names a login or an org/team of a github party", () => {
    expect(mentionName("github:octo-cat")).toBe("octo-cat");
    expect(mentionName("github:acme/core-team")).toBe("acme/core-team");
    expect(mentionName(`github:${"a".repeat(39)}`)).toBe("a".repeat(39));
  });
  it.each([
    "octocat", "email:a@example.org", "github:", "github:-a", "github:a-", "github:a--b", "github:a b", "github:a_b",
    "github:a/b/c", "github:a/", "github:/b", "github:@a", "github:a`b", "github:a\n", `github:${"a".repeat(40)}`,
  ])("refuses %j", (party) => {
    expect(mentionName(party)).toBeNull();
  });
});

describe("mentionAccounts (spec 175 AC-3)", () => {
  it("lists the maintainer, the App and the approved github-mention names in file order", async () => {
    const paths = await world(JSON.stringify([
      entry("github:zed", "github-mention"), entry("github:other-repo-owner", "github"), entry("a@example.org", "email"),
      entry("github:bad name", "github-mention"), entry("github:acme/core", "github-mention"),
    ]));
    expect(await mentionAccounts(paths, cfg)).toBe(`${BASE}, \`@zed\`, \`@acme/core\``);
  });
  it.each([["absent", undefined], ["not JSON", "{"], ["not a party list", "{\"a\":1}"]])("gives the maintainer and the App only when the file is %s", async (_, content) => {
    expect(await mentionAccounts(await world(content), cfg)).toBe(BASE);
  });
});

describe("renderPrompt mention_accounts (spec 175 AC-3)", () => {
  const input = { issue: { number: 1, title: "t", body: "b" }, spec: "S", result_path: "/r", profile_instructions: "p" };
  it("fills the value, and refuses a template that needs it when the input lacks it", () => {
    expect(renderPrompt("{{mention_accounts}}", { ...input, mention_accounts: "X" })).toBe("X");
    expect(() => renderPrompt("{{mention_accounts}}", input as never)).toThrow(/unknown placeholder/);
  });
});

/** Spec 175 AC-6: the paragraph opening `**Mentions.**`, or null. */
const paragraph = (text: string) => text.split(/\n[ \t]*\n/).find((p) => p.startsWith("**Mentions.**")) ?? null;
function lacking(dir: "stages" | "standing"): string[] {
  const files = readdirSync(join(agentsDir, dir)).filter((f) => f.endsWith(".md") && f !== "private-lane.md"); // spec 558 AC-8: a fragment prepended to a stage prompt
  expect(files.length).toBeGreaterThanOrEqual(7);
  return files.flatMap((f) => {
    const p = paragraph(readFileSync(join(agentsDir, dir, f), "utf8"));
    if (p === null) return [`${dir}/${f}: no **Mentions.** paragraph`];
    const needs = dir === "standing" ? ["adam26davidson", "panelator-pipeline[bot]"] : f === "question-check.md" ? [] : ["{{mention_accounts}}", "github-mention"];
    return needs.filter((n) => !p.includes(n)).map((n) => `${dir}/${f}: paragraph lacks ${n}`);
  });
}

describe("every prompt carries the mention rule (spec 175 AC-6)", () => {
  it.each(["stages", "standing"] as const)("agents/%s", (dir) => {
    expect(lacking(dir)).toEqual([]);
  });
});
