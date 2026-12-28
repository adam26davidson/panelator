import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { describe, expect, it, onTestFinished } from "vitest";
import { agentsDir, loadConfig } from "../src/config.ts";
import { approveParty } from "../src/contacts/approve.ts";
import { contactsCommand } from "../src/contacts/commands.ts";
import { checkContact, readParties } from "../src/contacts/gate.ts";
import { readContactLog } from "../src/contacts/log.ts";
import { checkInstallationScope, expectedRepos } from "../src/contacts/scope.ts";
import { createAppClient } from "../src/github/auth.ts";
import { ensureStateDirs, statePaths } from "../src/state/paths.ts";
import { stageEnv } from "../src/runner/credentials.ts";
import { fakeGh } from "./helpers/fake-gh.ts";
import { testApp, testKey } from "./helpers/github-app.ts";
import { mockGitHub, tokenRoute } from "./helpers/mock-github.ts";

const here = dirname(fileURLToPath(import.meta.url));
const mk = async () => {
  const root = mkdtempSync(join(tmpdir(), "contacts-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const paths = statePaths(join(root, "state"));
  await ensureStateDirs(paths);
  return { root, paths };
};
const entry = { party: "example.org", channel: "email", approved_at: "2026-11-20T10:00:00Z", question_comment_id: 5, issue: 9 };
const params = (v: boolean) => ({ read: async () => v }) as never;

describe("contacts gate (spec 099 AC-8, AC-9)", () => {
  it("allows with the parameter off or a listed party, refuses otherwise naming the party", async () => {
    const { paths } = await mk();
    expect(await checkContact({ paths, parameters: params(false) }, "a.org")).toEqual({ status: "allowed" });
    const r = await checkContact({ paths, parameters: params(true) }, "a.org");
    expect(r.status).toBe("refused");
    expect((r as { text: string }).text).toContain("a.org");
    expect((r as { text: string }).text).toContain("first_contact");
    await approveParty(paths, entry);
    expect(await checkContact({ paths, parameters: params(true) }, "example.org")).toEqual({ status: "allowed" });
    expect(await readParties(paths)).toEqual([entry]);
  });
  it("lists and removes, writing the removed line", async () => {
    const { paths } = await mk();
    const deps = { paths, now: () => new Date("2026-11-21T00:00:00Z") };
    expect((await contactsCommand("list", undefined, deps)).lines[0]).toBe("[]");
    await approveParty(paths, entry);
    expect((await contactsCommand("list", undefined, deps)).lines[0]).toContain("example.org");
    expect(await contactsCommand("remove", "nope", deps)).toEqual({ lines: ["unknown party nope"], exitCode: 1 });
    expect(await contactsCommand("remove", "example.org", deps)).toEqual({ lines: [JSON.stringify(entry)], exitCode: 0 });
    expect(await readParties(paths)).toEqual([]);
    expect(await readContactLog(paths)).toMatchObject([{ event: "removed", actor: "maintainer", party: "example.org", entry }]);
  });
  it("no action kind writes parties.json", () => {
    const dir = join(here, "..", "src", "actions");
    for (const f of readdirSync(dir)) expect(readFileSync(join(dir, f), "utf8")).not.toContain("parties.json");
  });
});

describe("installation scope (spec 099 AC-11)", () => {
  const app = (installs: { id: number; repository_selection: string }[], repos: string[]) => ({ appInstallations: async () => installs, installationRepositories: async () => repos });
  const ctx = (a: ReturnType<typeof app>) => ({ app: a, installationId: 7, repo: "o/r" });
  it("passes for the configured repository alone", async () => {
    expect(await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "selected" }], ["o/r"])))).toEqual({ status: "ok" });
  });
  it("fails naming a second repository, `all`, and a second installation", async () => {
    const two = await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "selected" }], ["o/r", "o/other"])));
    expect(two).toMatchObject({ status: "failed" });
    expect((two as { reason: string }).reason).toContain("o/other");
    const all = await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "all" }], ["o/r"])));
    expect((all as { reason: string }).reason).toContain("all");
    const second = await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "selected" }, { id: 8, repository_selection: "selected" }], ["o/r"])));
    expect((second as { reason: string }).reason).toContain("8");
  });
  it("spec 550 AC-5: with the lane set the two repositories pass, the public one alone passes, a third fails naming it", async () => {
    const c = (repos: string[], expected?: string[]) => checkInstallationScope({ ...ctx(app([{ id: 7, repository_selection: "selected" }], repos)), expected });
    const both = ["o/r", "o/r-private"];
    expect(await c(both, both)).toEqual({ status: "ok" });
    expect(await c(["o/r"], both)).toEqual({ status: "ok" });
    const third = await c(["o/r", "o/r-private", "o/third"], both);
    expect((third as { reason: string }).reason).toContain("o/third");
    expect((third as { found: { repositories: string[] } }).found.repositories).toEqual(["o/r", "o/r-private", "o/third"]);
    expect((await c(["o/r-private"], both)).status).toBe("failed");
  });
  it("spec 550 AC-5: with the lane unset the private repository fails naming it", async () => {
    const r = await checkInstallationScope(ctx(app([{ id: 7, repository_selection: "selected" }], ["o/r", "o/r-private"])));
    expect((r as { reason: string }).reason).toContain("o/r-private");
  });
  it("calls GET /app/installations and GET /installation/repositories and never GET /app", async () => {
    const cfg = { repo: "o/r", app: testApp };
    const gh = mockGitHub([
      tokenRoute,
      { method: "GET", path: /^\/app\/installations$/, reply: () => ({ body: [{ id: cfg.app.installation_id, repository_selection: "selected" }] }) },
      { method: "GET", path: /^\/installation\/repositories$/, reply: () => ({ body: { total_count: 1, repositories: [{ full_name: cfg.repo }] } }) },
    ]);
    const client = createAppClient(cfg.app, testKey, gh.fetch, { retry: false });
    expect(await checkInstallationScope({ app: client, installationId: cfg.app.installation_id, repo: cfg.repo, expected: expectedRepos(cfg) })).toEqual({ status: "ok" });
    const seen = gh.calls.map((c) => `${c.method} ${new URL(c.url, "https://api.github.com").pathname}`);
    expect(seen).toContain("GET /app/installations");
    expect(seen).toContain(`POST /app/installations/${cfg.app.installation_id}/access_tokens`);
    expect(seen).toContain("GET /installation/repositories");
    expect(seen).not.toContain("GET /app");
    expect(gh.unmatched).toEqual([]);
  });
  it("the github-app-key entry names exactly the repositories of the committed configuration (spec 550 AC-5)", () => {
    const cfg = loadConfig(join(agentsDir, "scheduler.yaml"));
    const names = expectedRepos(cfg).join(" and ");
    const text = readFileSync(join(agentsDir, "credentials.yaml"), "utf8");
    expect(text).toContain(`installed on ${names} only (repository_selection: selected); each token a stage run gets reaches one of them`);
    expect(text).not.toContain("installed on adam26davidson/panelator only");
  });
});

describe("gh shim authentication and opaque forwarding (spec 580 AC-1)", () => {
  // These are forwarding examples, not a classification of approved contacts. The fake is not GitHub authorization.
  const examples = [
    { name: "issue create with a separate repository selector", argv: ["issue", "create", "-R", "other/repo", "--title", "a title with spaces", "--body", ""] },
    { name: "an attached repository selector", argv: ["issue", "view", "12", "--repo=other/repo", "--json", "title,body"] },
    { name: "an API repository path", argv: ["api", "repos/other/repo/issues", "--method", "POST", "-f", "title=two words"] },
    { name: "GraphQL query, variables and free text", argv: ["api", "graphql", "-f", "query=query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { name } }", "-F", "owner=other", "-F", "name=repo", "-f", "body=Discuss other/repo with two words and --repo=not/a-selector"] },
  ];
  it.each(examples)("authenticates from the selected file and forwards $name unchanged", async ({ argv }) => {
    const { paths } = await mk();
    writeFileSync(paths.token, JSON.stringify({ token: "TOK123", expires_at: "2030-01-01T00:00:00Z" }));
    const down = fakeGh();
    const bin = join(here, "..", "bin");
    const env = { ...process.env, ...stageEnv(bin, paths.root), PATH: `${bin}:${down.bin}:/usr/bin:/bin`, GH_TOKEN: "ambient-gh", GITHUB_TOKEN: "ambient-github" };
    const r = spawnSync(join(bin, "gh"), argv, { env, input: "", encoding: "utf8", timeout: 5000 });
    expect(r.error).toBeUndefined();
    expect(r.status).toBe(0);
    expect(down.record()).toEqual({ argv, ghToken: "TOK123", githubTokenPresent: false, stdin: "" });
  });
  it("forwards stdin, stdout, stderr and the downstream nonzero status", async () => {
    const { paths } = await mk();
    writeFileSync(paths.token, JSON.stringify({ token: "TOK123" }));
    const down = fakeGh({ stdout: "downstream output\n", stderr: "downstream diagnostic\n", status: 23 });
    const bin = join(here, "..", "bin");
    const env = { ...process.env, ...stageEnv(bin, paths.root), PATH: `${bin}:${down.bin}:/usr/bin:/bin`, GH_TOKEN: "ambient-gh", GITHUB_TOKEN: "ambient-github" };
    const argv = ["api", "repos/other/repo/issues", "--input", "-"];
    const input = '{"title":"stdin with spaces and other/repo"}\n';
    const r = spawnSync(join(bin, "gh"), argv, { env, input, encoding: "utf8", timeout: 5000 });
    expect(r.error).toBeUndefined();
    expect(r.status).toBe(23);
    expect(r.stdout).toBe("downstream output\n");
    expect(r.stderr).toBe("downstream diagnostic\n");
    expect(down.record()).toEqual({ argv, ghToken: "TOK123", githubTokenPresent: false, stdin: input });
  });
});

describe("stage prompts (spec 099 AC-14)", () => {
  it("spec 329, spec 489: each of the six says the token reaches one repository, and the four with a shell what a 404 means", () => {
    for (const f of ["plan", "implement", "fix", "review", "spec", "design"]) {
      const text = readFileSync(join(agentsDir, "stages", `${f}.md`), "utf8");
      const norm = text.replace(/\s+/g, " ");
      expect(norm, f).toContain("`adam26davidson/panelator` only");
      if (["implement", "fix", "spec", "design"].includes(f)) expect(norm, f).toContain("`404` or `403`");
      expect(norm, f).toContain("`first_contact` request");
    }
    expect(readFileSync(join(agentsDir, "standing", "credential-check.md"), "utf8")).toContain("renew_credential");
  });

  it("spec 261, spec 329, spec 489, spec 502: the four with a shell tell an own repository from an outside party's", () => {
    const paragraphs: string[] = [];
    for (const f of ["implement", "fix", "spec", "design"]) {
      const raw = readFileSync(join(agentsDir, "stages", `${f}.md`), "utf8");
      const norm = raw.replace(/\s+/g, " ");
      for (const s of [
        "`adam26davidson/panelator` only",
        "`404` or `403`",
        "`first_contact` request",
        "under the maintainer's own account `adam26davidson`",
        "raise no `first_contact` request for it",
        "a capability question with no `request`",
        "the branch `ref/<repository>` of `adam26davidson/panelator`, which is public",
        "Do not offer granting the App access to the repository",
        "Any other repository belongs to an outside party",
      ]) {
        expect(norm, `${f}: ${s}`).toContain(s);
      }
      const start = raw.indexOf("**Reach of the App's token.**");
      expect(start, f).toBeGreaterThanOrEqual(0);
      const end = raw.indexOf("\n\n", start);
      const para = raw.slice(start, end).replace(/\s+/g, " ");
      paragraphs.push(para);
      expect(para, f).toContain(
        "who is asked once about each distinct scope and whose answer is recorded (ADR 0014, ADR 0030)",
      );
      expect(para, f).not.toContain("every day");
      if (f === "design") {
        expect(raw.split("**Reach of the App's token.**"), f).toHaveLength(2);
        expect(raw.slice(end).trimStart().startsWith("**Mentions.**"), f).toBe(true);
      }
    }
    for (const p of paragraphs) expect(p).toBe(paragraphs[0]);
    const qc = readFileSync(join(agentsDir, "stages", "question-check.md"), "utf8").replace(/\s+/g, " ");
    expect(qc).toContain(
      "the maintainer's own account `adam26davidson` asks neither for a credential nor for a first contact",
    );
    expect(qc).toContain("lacking one is not `incomplete`");
  });

  it("spec 489: plan and review, which have no shell, carry their own paragraph", () => {
    const heading = "**Reach of the App's token.**";
    const paras: Record<string, string> = {};
    for (const f of ["plan", "review"]) {
      const raw = readFileSync(join(agentsDir, "stages", `${f}.md`), "utf8");
      expect(raw.split(heading), f).toHaveLength(2);
      const start = raw.indexOf(heading);
      const end = raw.indexOf("\n\n", start);
      const p = raw.slice(start, end).replace(/\s+/g, " ");
      paras[f] = p;
      expect(raw.slice(end).trimStart().startsWith("**Mentions.**"), f).toBe(true);
      for (const s of [
        "`adam26davidson/panelator` only",
        "you have no shell",
        "you can read no other repository and no other branch of this one",
        "the branch `ref/<repository>` of `adam26davidson/panelator`",
        "under the maintainer's own account `adam26davidson`",
        "raise no capability question to read another repository, whoever owns it",
        "raise no `first_contact` request for it",
        "Any other repository belongs to an outside party",
      ]) {
        expect(p, `${f}: ${s}`).toContain(s);
      }
      for (const s of ["git fetch", "git show", "FETCH_HEAD", "gh api", "`404` or `403`"]) {
        expect(p, `${f}: ${s}`).not.toContain(s);
      }
    }
    for (const s of [
      "return `spec_gap` with a question that names the repository",
      "the implement stage reads them or asks for them itself",
    ]) {
      expect(paras.plan, s).toContain(s);
    }
    for (const s of [
      "say so in a `declined_to_judge` entry",
      "set `spec_change` to that criterion",
      "No change to the pull request can settle that",
    ]) {
      expect(paras.review, s).toContain(s);
    }
    const a = "whoever owns it.";
    const b = "For anything other than reading";
    const head = (p: string) => p.slice(0, p.indexOf(a) + a.length);
    const tail = (p: string) => p.slice(p.indexOf(b));
    expect(paras.plan).toContain(a);
    expect(paras.review).toContain(a);
    expect(paras.plan).toContain(b);
    expect(paras.review).toContain(b);
    expect(head(paras.review)).toBe(head(paras.plan));
    expect(tail(paras.review)).toBe(tail(paras.plan));
  });
});
