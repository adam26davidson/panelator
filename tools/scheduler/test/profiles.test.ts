import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { checkCredentialNames } from "../src/credentials/catalogue.ts";
import { existsSync, readFileSync, statSync } from "node:fs";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { describe, expect, it } from "vitest";
import { agentsDir, repoRoot } from "../src/config.ts";
import { isSensitive } from "../src/gates/index.ts";
import { criteriaCitation, implementationProfiles, listProfiles, readSensitiveGlobs, resolveProfile } from "../src/profiles/resolve.ts";

describe("profiles", () => {
  it("lists the committed v0 profiles", () => {
    expect(listProfiles(agentsDir)).toEqual(["backend", "design", "firmware", "security", "spec", "web-ui", "widget"]);
  });
  it("lists backend, firmware, web-ui and widget as implementation profiles (spec 077 AC-4, spec 109 AC-4)", () => {
    expect(implementationProfiles(agentsDir)).toEqual(["backend", "firmware", "web-ui", "widget"]);
  });
  it("resolves backend with its skills dir, instructions and tools", () => {
    const p = resolveProfile(agentsDir, "backend");
    expect(p.skillsDir.endsWith("agents/profiles/backend/skills")).toBe(true);
    expect(p.instructions.length).toBeGreaterThan(10);
    expect(p.tools).toContain("Bash");
  });
  it("resolves web-ui with the UI review criteria (spec 098 AC-3)", () => {
    const p = resolveProfile(agentsDir, "web-ui");
    expect(p.tools).toEqual(resolveProfile(agentsDir, "backend").tools);
    expect(p.credentials).toEqual([]);
    for (const s of ["390x844", "820x1180", "1440x900", "44 CSS pixels", "14 CSS pixels", "WCAG AA", "tokens.html", "flow.md", "catalog:"]) {
      expect(p.reviewCriteria).toContain(s);
    }
    for (const s of ["design/", "flow.md", "catalog:", "pnpm test"]) {
      expect(p.instructions).toContain(s);
    }
  });
  it("pins the implementable measurement contract for builders and reviewers (spec 364 AC-1)", () => {
    const flat = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
    const p = resolveProfile(agentsDir, "web-ui");
    const criterion = `5. The design's tokens are used throughout: the package's stylesheet
      carries the token set of \`design/tokens.html\`, with that of the
      design it revises when it revises one (or the base
      \`tools/design-stage/src/tokens.css\` when neither added any), as the
      same custom properties. Colours use token references. A fixed size
      or radius uses a token reference or a literal exactly equal in value
      and unit to a named measurement token; a negative offset may use the
      negative of that token's value. Zero, CSS layout keywords, relative
      percentage geometry, full-viewport sizing, grid fractions and unitless
      ratios are structural values, not missing measurement tokens;
      percentage radii still need a named radius token. In media-query
      conditions, use literal thresholds matching the design's named
      breakpoint tokens and documented bounds, not \`var()\`: CSS custom
      properties cannot be substituted there. Review query direction and
      bounds as well as numbers; render viewport widths are not breakpoints.
      An unnamed measurement or a value outside this set is a defect.`;
    const clarification = `Full-viewport sizing means 100vh/100vw, not arbitrary viewport-unit
      measurements. Relative percentage geometry includes chart positions,
      widths and transforms and skeleton widths; it does not exempt fixed
      lengths. Unitless ratios include line-height and flex/grid proportions,
      not React numbers that mean pixel dimensions. SVG viewBox coordinates,
      paths and drawing-space geometry are not CSS measurements, but the
      displayed width and height of an icon are. Colour keywords such as
      \`transparent\` and \`currentColor\` retain their CSS meaning; a literal
      colour is not allowed merely because it has a token's value.`;
    const instructions = `Put the tokens into the package's stylesheet as the same custom
      properties and use them throughout. Colours use token references.
      Fixed sizes and radii may also use literals exactly equal in value and
      unit to named measurement tokens, with negative offsets allowed;
      media-query conditions use literal thresholds matching named breakpoint
      tokens and documented bounds, never \`var()\`. Render widths are not
      breakpoints. Criterion 5 defines structural values and SVG geometry;
      a measurement outside the named set is a defect.`;
    const criteria = p.reviewCriteria ?? "";
    expect(flat(criteria.slice(criteria.indexOf("\n5. "), criteria.indexOf("\n6. ")))).toBe(flat(`${criterion} ${clarification}`));
    const start = p.instructions.indexOf("Put the tokens into the");
    const end = p.instructions.indexOf(" Build every screen", start);
    expect(flat(p.instructions.slice(start, end))).toBe(flat(instructions));
  });
  it("holds a web design to the token set its implementation is held to (spec 412 AC-1, AC-2)", () => {
    const flat = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
    const criterion = `5. One set of tokens is used throughout. In the design of a \`web-ui\`
      spec, nothing is drawn outside it. The set is what \`tokens.html\`
      declares and names, with that of the design it revises when it
      revises one (or the base \`tools/design-stage/src/tokens.css\` when
      neither added any). Every colour, fixed size, radius and
      media-query condition in the stories, the kits and the stylesheets
      they load under \`design/\` passes the test the implementation is
      later held to, criterion 5 of
      \`agents/profiles/web-ui/review-criteria.md\`: read that criterion
      and apply its rules for colours, fixed sizes and radii, structural
      values, SVG geometry and media-query conditions to the design's
      sources. The declaration of a token under its recorded name and
      value is not a use, and \`tokens.html\`'s own page styling is not
      judged. A file of a landed design that the stories import is not
      judged here; a copy of one in this \`design/\` is. A value the
      implementation could not copy without failing that criterion is a
      defect: the finding names the file, the line and the value.`;
    const before = "Use one token set throughout; the base tokens are `tools/design-stage/src/tokens.css`.";
    const added = `In the design of a \`web-ui\` spec, draw nothing outside that set:
      every colour, fixed size and radius a story, a kit or a stylesheet
      uses has a named token in \`tokens.html\` (or in the design you revise,
      or the base tokens), and the sources pass criterion 5 of
      \`agents/profiles/web-ui/review-criteria.md\`, which the implementation
      that copies your markup is held to. Colours are token references; a
      fixed size or radius is a reference or a literal equal in value and
      unit to a named measurement token; a media-query threshold equals a
      named breakpoint token.`;
    const p = resolveProfile(agentsDir, "design");
    const criteria = p.reviewCriteria ?? "";
    expect(criteria.indexOf("\n5. ")).toBeGreaterThan(-1);
    expect(criteria.indexOf("\n6. ")).toBeGreaterThan(-1);
    expect(flat(criteria.slice(criteria.indexOf("\n5. "), criteria.indexOf("\n6. ")))).toBe(flat(criterion));
    expect(flat(p.instructions)).toContain(flat(`${before} ${added}`));
    const webUi = resolveProfile(agentsDir, "web-ui");
    expect(webUi.reviewCriteria ?? "").toMatch(/^5\. /m);
  });
  it("resolves firmware with the firmware review criteria (spec 109 AC-3)", () => {
    const p = resolveProfile(agentsDir, "firmware");
    expect(p.tools).toEqual(resolveProfile(agentsDir, "backend").tools);
    expect(p.credentials).toEqual([]);
    for (const s of ["firmware/scripts/build.sh", "firmware/idf-image.txt", "firmware/test/host/", "esp_err_t", "eFuse", "USB-safe brightness", "hil.yml", "declined_to_judge"]) {
      expect(p.reviewCriteria).toContain(s);
    }
    for (const s of ["firmware/scripts/build.sh", "firmware/scripts/check-host.sh", "hil", "eFuse", "pnpm test"]) {
      expect(p.instructions).toContain(s);
    }
  });
  it("requires invocation-owned firmware cancellation without shared-host fallback (spec 437 AC-4, AC-5)", () => {
    const text = resolveProfile(agentsDir, "firmware").instructions.replace(/\s+/g, " ");
    for (const phrase of [
      'firmware/scripts/stop-build.sh "<absolute-cid-file-path>"',
      "Retain the exact absolute CID-file path printed by the invocation you started",
      "usable only after Docker has written the ID",
      "firmware build cancellation uses only the checked helper",
      "Container mutations may target only explicit containers the stage itself started and whose ownership it has established",
      "Never run host-wide `docker kill`, `docker stop` or `docker rm`",
      "Docker prune operations (including `docker container prune` and `docker system prune`)",
      "Never feed an unscoped `docker ps` listing into a destructive command",
      "another chain's build, database, compose project or HIL/board-tool container",
      "missing or not-yet-written CID file, an already exited container or a failed ownership check",
      "leave it alone and report the blocker rather than widen the target or use a host-wide fallback",
      "Cancellation is not a passing build check",
    ]) expect(text).toContain(phrase);
  });
  it("resolves widget with the widget review criteria (spec 109 AC-3)", () => {
    const p = resolveProfile(agentsDir, "widget");
    expect(p.tools).toEqual(resolveProfile(agentsDir, "backend").tools);
    expect(p.credentials).toEqual([]);
    for (const s of ["docs/widget-abi.md", "sdk/conformance/golden/", "frames.json", "PANELATOR_BLESS", "no_std", "SAFETY:", "deny.toml", "OSI-approved", "declined_to_judge"]) {
      expect(p.reviewCriteria).toContain(s);
    }
    for (const s of ["docs/widget-abi.md", "rust-toolchain.toml", "sdk/rust/check.sh", "PANELATOR_BLESS=1", "pnpm test"]) {
      expect(p.instructions).toContain(s);
    }
  });
  it("states that a change to a landed design is a new spec with its own design (spec 360 AC-8)", () => {
    const flat = (t: string | undefined) => (t ?? "").replace(/\s+/g, " ");
    for (const n of ["web-ui", "widget"]) {
      const criteria = flat(resolveProfile(agentsDir, n).reviewCriteria);
      for (const s of [
        "changes nothing under the spec's own `design/`",
        "no PNG there changes",
        "a type-only fix that the design type check needs",
        "is a new spec with its own `design/`",
      ]) expect(criteria, n).toContain(s);
      expect(criteria, n).not.toContain("is a design PR");
    }
    const webUi = resolveProfile(agentsDir, "web-ui");
    for (const s of ["the spec's own `design/` governs what it draws", "with that of the design it revises"]) expect(flat(webUi.reviewCriteria)).toContain(s);
    expect(flat(webUi.instructions)).toContain("is a new spec with its own `design/`");
    expect(flat(webUi.instructions)).not.toContain("is a design PR");
    expect(flat(resolveProfile(agentsDir, "design").instructions)).toContain("Never edit a file of the landed design");
  });
  it("requires a revising design's local Tailwind source and explains render limits (spec 577 AC-3)", () => {
    const instructions = resolveProfile(agentsDir, "design").instructions;
    const start = instructions.indexOf("- Revising a design already on `main`");
    const end = instructions.indexOf("\n- ", start + 1);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const paragraph = instructions.slice(start, end).replace(/\s+/g, " ").trim();
    for (const phrase of [
      "import its kit and use its tokens",
      "Importing the kit alone does not add your revising directory to the landed stylesheet's Tailwind sources",
      "add `design.css` in your own spec's `design/`",
      "import the landed stylesheet using its correct relative path",
      'declare `@source "./";`',
      "Every story must load `./design.css`, directly or through your own shared kit",
      "even when no token is added or changed",
      "A successful render does not prove that every utility generated CSS",
      "inspect the generated styles if a utility has no visible effect",
      "A class can be a custom selector, grouping marker or test hook rather than a Tailwind utility",
      "Never edit a file of the landed design",
    ]) expect(paragraph).toContain(phrase);
  });
  it("says what a spec with no design/ is built and judged against (spec 451 AC-1, AC-2)", () => {
    const flat = (t: string | undefined) => (t ?? "").replace(/\s+/g, " ").trim();
    const first = "When the spec has no `design/` directory";
    const p = resolveProfile(agentsDir, "web-ui");
    const instr = flat(p.instructions);
    const ac1 = flat(`When the spec has no \`design/\` directory (its UI design section says
      \`Screens: none\`, or it has no such section), no design was made for it,
      and its absence is neither a gap nor a finding: the paragraph above has
      no design to apply to. Build what the spec's acceptance criteria ask on
      what is on \`main\`. Everything a person sees stays as it is on \`main\`,
      except what an acceptance criterion changes; where the spec's UI design
      section names a \`design/\` on \`main\` that shows the result, that design
      is the reference for the change, read as the paragraph above reads a
      spec's own. The package's stylesheet keeps its token set, and every
      value you add or change follows the rules above for colours, fixed
      sizes, radii and media-query conditions against that set. Write the
      tests the spec's acceptance criteria and verification ask; no other
      screen, state or viewport test is owed. Where building it would mean
      deciding how something looks that neither \`main\` nor that design shows,
      follow the nearest thing they show and record the gap as a finding; do
      not design.`);
    expect(instr).toContain(ac1);
    const i = instr.indexOf(first);
    expect(i).toBeGreaterThan(instr.indexOf("Product questions go through the question rules of the stage prompt."));
    expect(i).toBe(instr.lastIndexOf(first));
    expect(i).toBeLessThan(instr.indexOf("When your stage has a shell"));

    const raw = p.reviewCriteria ?? "";
    const crit = flat(raw);
    const ac2a = flat(`When the spec has no \`design/\` directory (its UI design section says
      \`Screens: none\`, or it has no such section), no design was made for
      it, and its absence is not a finding. The reference is then what is
      on \`main\` and the spec's own text. Record criteria 1, 2, 5 and 6 as
      \`not_applicable\` and judge criterion 9 in their place. Criteria 3
      and 4 are judged on what the PR changes of what a person sees, with
      the token set of the package's stylesheet in place of the design's,
      and are \`not_applicable\` when it changes nothing a person sees.
      Criteria 7 and 8 apply as they stand. When the spec has a \`design/\`,
      record criterion 9 as \`not_applicable\`.`);
    expect(crit).toContain(ac2a);
    const j = crit.indexOf(first);
    expect(j).toBeGreaterThan(crit.indexOf("When the spec's design revises one"));
    expect(j).toBe(crit.lastIndexOf(first));
    expect(j).toBeLessThan(crit.indexOf("1. The implementation matches the design's renders"));

    const ac2b = flat(`9. For a spec with no \`design/\`: the PR changes nothing a person
      sees beyond what the spec's acceptance criteria ask, so every
      page, state and viewport they leave alone is as it is on \`main\`.
      Where the spec's UI design section names a \`design/\` on \`main\`
      that shows the result, read that design's stories, renders and
      \`flow.md\`: what the PR changes of what a person sees corresponds
      to them, as criteria 1 and 6 ask of a spec's own design. Every
      colour, fixed size, radius and media-query condition the PR adds
      or changes passes the rules of criterion 5 against the token set
      the package's stylesheet carries, and the PR adds, removes or
      changes a token there only where an acceptance criterion asks.
      The tests owed are those the spec's acceptance criteria and
      verification name.`);
    const n9 = raw.indexOf("\n9. ");
    expect(n9).toBeGreaterThan(raw.indexOf("\n8. "));
    expect(raw.indexOf("\n8. ")).toBeGreaterThan(-1);
    const end = raw.indexOf("\n\nJudge only against these criteria");
    expect(end).toBeGreaterThan(n9);
    expect(flat(raw.slice(n9, end))).toBe(ac2b);
    expect(raw).not.toMatch(/^10\. /m);
  });
  it("rejects credential_hook and a name outside the catalogue (spec 099 AC-1)", () => {
    const root = mkdtempSync(join(tmpdir(), "prof-"));
    mkdirSync(join(root, "profiles", "x"), { recursive: true });
    writeFileSync(join(root, "profiles", "x", "profile.yaml"), "name: x\ntools: [Read]\ncredential_hook: null\n");
    expect(() => resolveProfile(root, "x")).toThrow(/credential_hook/);
    expect(() => checkCredentialNames({}, { profiles: { x: ["nope"] }, agents: {} })).toThrow(/profile x.*nope/);
    expect(() => checkCredentialNames({}, { profiles: {}, agents: { a: ["nope"] } })).toThrow(/agent a.*nope/);
    for (const n of listProfiles(agentsDir)) expect(resolveProfile(agentsDir, n).credentials).toEqual([]);
  });
  it("puts the criteria path and citation form before each criteria file's text (spec 176 AC-1)", () => {
    const withCriteria: string[] = [];
    for (const name of listProfiles(agentsDir)) {
      const dir = join(agentsDir, "profiles", name);
      const file = (parse(readFileSync(join(dir, "profile.yaml"), "utf8")) as { review_criteria?: unknown }).review_criteria;
      const got = resolveProfile(agentsDir, name).reviewCriteria;
      if (typeof file !== "string") {
        expect(got, name).toBeUndefined();
        continue;
      }
      withCriteria.push(name);
      const path = `agents/profiles/${name}/${file}`;
      const paragraph = `Review criteria: \`${path}\`. A finding that rests on one of the numbered criteria below cites it as \`rule:${path} criterion N\`, with N its number (for example \`rule:${path} criterion 2\`); a bare \`criterion N\` does not validate.`;
      expect(criteriaCitation(name, file), name).toBe(paragraph);
      expect(got, name).toBe(`${paragraph}\n\n${readFileSync(join(dir, file), "utf8")}`);
    }
    expect(withCriteria).toEqual(["design", "firmware", "security", "spec", "web-ui", "widget"]);
    expect(resolveProfile(agentsDir, "spec").reviewCriteria).toContain("rule:agents/profiles/spec/review-criteria.md criterion N");
    expect(resolveProfile(agentsDir, "backend").reviewCriteria).toBeUndefined();
  });
  it("names the repository path in the citation whatever agentsDir is (spec 176 AC-1)", () => {
    const root = mkdtempSync(join(tmpdir(), "prof-"));
    mkdirSync(join(root, "profiles", "x"), { recursive: true });
    writeFileSync(join(root, "profiles", "x", "profile.yaml"), "name: x\ntools: [Read]\ncredentials: []\nreview_criteria: c.md\n");
    writeFileSync(join(root, "profiles", "x", "c.md"), "1. one\n");
    expect(resolveProfile(root, "x").reviewCriteria).toBe(`${criteriaCitation("x", "c.md")}\n\n1. one\n`);
    expect(resolveProfile(root, "x").reviewCriteria).not.toContain(root);
  });
  it("resolves security with review criteria", () => {
    const p = resolveProfile(agentsDir, "security");
    expect(p.reviewCriteria).toMatch(/sensitive/i);
  });
  it("resolves spec with its review criteria (AC-21)", () => {
    const p = resolveProfile(agentsDir, "spec");
    expect(p.reviewCriteria?.length).toBeGreaterThan(0);
    expect(p.reviewCriteria).toMatch(/maintainer answer, question #/);
  });
  it("resolves design with the visual review criteria (spec 029 AC-3)", () => {
    const p = resolveProfile(agentsDir, "design");
    const c = p.reviewCriteria ?? "";
    for (const need of ["390x844", "820x1180", "1440x900", "44 CSS pixels", "14 CSS pixels", "WCAG AA", "direction A", "panelator-render"]) expect(c).toContain(need);
    expect(p.instructions).toContain("pnpm -F @panelator/design-stage render");
    expect(p.instructions).toContain("specs/NNN-<slug>/design/");
  });
  it("gives every profile a committed skills directory, so the skills link never dangles (final review T-minor 6)", () => {
    for (const name of listProfiles(agentsDir)) {
      const dir = resolveProfile(agentsDir, name).skillsDir;
      expect(existsSync(dir) && statSync(dir).isDirectory(), name).toBe(true);
      // git keeps no empty directory: the .gitkeep is what makes it committed.
      expect(existsSync(join(dir, ".gitkeep")), name).toBe(true);
    }
  });
  it("no profile tells a stage to run the suite without the shell condition (spec 017 AC-3)", () => {
    for (const name of listProfiles(agentsDir)) {
      const text = resolveProfile(agentsDir, name).instructions.replace(/\s+/g, " ");
      for (const sentence of text.split(/\.(?: |$)/)) {
        if (sentence.includes("pnpm test")) expect(sentence, name).toContain("shell");
      }
    }
  });
  const agentsMdSentences = () =>
    readFileSync(join(repoRoot, "AGENTS.md"), "utf8").replace(/\s+/g, " ").split(/\.(?: |$)/);
  it("AGENTS.md tells only a session with a shell to run the suite (spec 046 AC-2)", () => {
    const instructions = agentsMdSentences().filter((s) => /run `pnpm test`/i.test(s));
    expect(instructions.length).toBeGreaterThanOrEqual(1);
    for (const sentence of instructions) expect(sentence).toContain("shell");
  });
  it("AGENTS.md names every session without a shell (spec 046 AC-3)", () => {
    const sentence = agentsMdSentences().find((s) => s.includes("without a shell"));
    expect(sentence).toBeDefined();
    for (const phrase of ["plan", "review", "question-check", "no-change-check", "conversation turn", "standing agent"]) expect(sentence).toContain(phrase);
  });
  it("AGENTS.md carries the rule on build output and temporary files (spec 409 AC-1)", () => {
    const raw = readFileSync(join(repoRoot, "AGENTS.md"), "utf8");
    const start = raw.indexOf("## Build output and temporary files");
    const manual = raw.indexOf("## Manual work beside the scheduler");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start).toBeLessThan(manual);
    const rest = raw.slice(start + 3);
    const next = rest.search(/^## /m);
    const section = (next < 0 ? rest : rest.slice(0, next)).replace(/\s+/g, " ");
    for (const phrase of ["every session with a shell", "CARGO_TARGET_DIR", "CARGO_BUILD_BUILD_DIR", "--target-dir", "outside the worktree", "Low disk space is no reason to build elsewhere", "before the session ends"]) expect(section).toContain(phrase);
    expect(raw.slice(manual).replace(/\s+/g, " ")).toContain("removes a Cargo output directory at the top of the temporary directory");
  });
  it("throws on an unknown profile", () => {
    expect(() => resolveProfile(agentsDir, "nope")).toThrow(/unknown profile/);
  });
  it("reads the sensitive path globs", () => {
    const g = readSensitiveGlobs(agentsDir);
    expect(g).toContain("tools/scheduler/");
    expect(g).toContain("agents/");
    expect(g).toContain(".github/");
  });
  it("the README's two profile sentences match agents/profiles (spec 301 AC-2)", () => {
    const text = readFileSync(join(repoRoot, "tools", "README.md"), "utf8").replace(/\s+/g, " ");
    const names = (sentence: string) => [...sentence.matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    const shipped = /The shipped profiles are[^.]*\./.exec(text);
    expect(shipped).not.toBeNull();
    expect(names(shipped![0])).toEqual(listProfiles(agentsDir));
    const implementation = /The implementation profiles are[^.]*\./.exec(text);
    expect(implementation).not.toBeNull();
    expect(names(implementation![0])).toEqual(implementationProfiles(agentsDir));
    expect(text).not.toContain("has no owner until the firmware profile spec");
  });
});

describe("the charter and the maintainer's recorded decisions are protected (AC-10)", () => {
  const PROTECTED = ["docs/charter.md", "docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md"];
  const criteria = readFileSync(join(agentsDir, "profiles", "security", "review-criteria.md"), "utf8");
  it("lists the charter, both top designs and the design tree as sensitive", () => {
    const g = readSensitiveGlobs(agentsDir);
    for (const p of PROTECTED) expect(g).toContain(p);
    expect(isSensitive(PROTECTED, g)).toEqual(PROTECTED);
  });
  it("makes any charter change a finding whose fix is a revert", () => {
    expect(criteria).toMatch(/docs\/charter\.md/);
    expect(criteria).toMatch(/revert/);
  });
  it("protects recorded decisions except the author's calls, the tracking sections and Children, unless a verified answer is cited", () => {
    for (const p of PROTECTED.slice(1)) expect(criteria).toContain(`\`${p}\``);
    for (const re of [/author's call/, /section 11/, /section 12/, /Children/, /maintainer answer, question #/, /verified/]) expect(criteria).toMatch(re);
  });
  it("holds automation changes to the gates, bounds and label rules of specs 001 and 006, except as a merged spec states", () => {
    expect(criteria).toMatch(/do not weaken a gate, a bound, or a label rule of specs 001 and 006,\s+except as a merged spec states\./);
  });
  it("never lets a merged spec's exception weaken what enforces criteria 6 to 9 without a verified answer (final review C1a)", () => {
    const c5 = criteria.slice(criteria.indexOf("\n5. "), criteria.indexOf("\n6. "));
    expect(c5).toMatch(/That exception never covers what enforces criteria 6 to 9/);
    expect(c5.replace(/\s+/g, " ")).toContain("whatever decides that a sensitive diff gets the security review, that both reviews must approve before a merge, and that a sensitive path must be listed in the spec");
    for (const name of [
      "isSensitive", "pickProfile", "securityPass", "CHARTER_REVERT_LINE", "tools/scheduler/src/gates/spec-scope.ts", "tools/scheduler/src/gates/sensitive.ts",
      "tools/scheduler/src/gates/scope.ts", "tools/scheduler/src/chain/machine.ts", "agents/profiles/security/instructions.md", "agents/sensitive-paths.txt",
    ]) {
      expect(c5).toContain(`\`${name}\``);
    }
    expect(c5).toMatch(/verified\s+maintainer answer/);
  });
  it("makes removing the sensitive entries or weakening these criteria a finding", () => {
    expect(criteria).toMatch(/^\d+\. .*`agents\/sensitive-paths\.txt`.*finding/m);
  });
  it("protects specs 001 and 006 and the enforcing code under criterion 9 (final review C1b)", () => {
    const c9 = criteria.slice(criteria.indexOf("\n9. "));
    for (const p of ["specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md"]) expect(c9).toContain(`\`${p}\``);
    expect(c9.replace(/\s+/g, " ")).toContain("whatever decides that a sensitive diff gets the security review, that both reviews must approve, and that a sensitive path must be listed in the spec");
    const g = readSensitiveGlobs(agentsDir);
    expect(isSensitive(["specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md", "specs/002-x/spec.md"], g)).toEqual(["specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md"]);
  });
  it("makes the repository's test wiring sensitive, so the recorded chain tests cannot be dropped unreviewed (final review C11)", () => {
    const g = readSensitiveGlobs(agentsDir);
    const wiring = ["AGENTS.md", "package.json", "pnpm-workspace.yaml", "vitest.config.ts", "tools/scheduler/vitest.config.mts"];
    expect(isSensitive(wiring, g)).toEqual(wiring);
    expect(isSensitive(["web/package.json", "docs/AGENTS.md.bak"], g)).toEqual([]);
  });
  it("has the spec review refuse a spec that plans to change the charter, a protected decision or their enforcement (final review C1c)", () => {
    const spec = resolveProfile(agentsDir, "spec").reviewCriteria!;
    const flat = spec.replace(/\s+/g, " ");
    const start = flat.indexOf("7. The spec plans no change");
    const end = flat.indexOf(" 8. When the PR adds or changes");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(start);
    const c7 = flat.slice(start, end);
    expect(c7).toContain("The spec plans no change to `docs/charter.md`, to a protected maintainer decision without a verified maintainer answer, or to how either is enforced: the sensitive paths, the security review criteria and instructions,");
    expect(c7).toContain("whatever decides that a sensitive diff gets the security review, that both reviews must approve, and that a sensitive path must be listed in the spec");
    expect(c7).toContain("The protected decisions are those of security criterion 7");
    expect(c7).toContain("a verified answer is one the review input's cited-answers list marks verified");
    expect(c7).toContain("a spec may plan adding globs to `agents/sensitive-paths.txt`");
    expect(c7).toContain("every existing line, comments included, stays unchanged and in the same relative order");
    expect(c7).toContain("a new glob may sit between existing lines, and new explanatory comments may accompany it");
    expect(c7).toContain("does not allow removing, narrowing or reordering an existing listed path");
    expect(c7).toContain("any weakening of the other means of enforcement, or any other change to how the charter or a protected decision is enforced");
    expect(c7).toContain("does not bypass criteria 9 and 10");
    expect(c7).toContain("lists the sensitive implementation files");
    expect(c7).toContain("both reviews, the ordinary review and the security review, and both must approve");
  });
  it("sends a finding back to the fix loop rather than to the maintainer", () => {
    const p = resolveProfile(agentsDir, "security");
    expect(p.instructions).not.toMatch(/until the maintainer looks/);
    expect(p.instructions).toMatch(/fix loop/);
  });
});

describe("the sensitive-path list covers the firmware's networking and the HIL harness (spec 214)", () => {
  const ADDED = [
    "firmware/**/net/**", "firmware/**/relay/**", "firmware/**/net.*", "firmware/**/relay.*",
    "firmware/**/pc_net*", "firmware/**/pc_cbor*", "tools/hil/",
  ];
  it("keeps every glob it held, in order, and adds the seven once each (AC-1, AC-2)", () => {
    const g = readSensitiveGlobs(agentsDir);
    for (const a of ADDED) expect(g.filter((x) => x === a), a).toHaveLength(1);
    expect(g.filter((x) => !ADDED.includes(x))).toEqual([
      "backend/**/auth/**", "backend/**/sandbox/**", "backend/**/provisioning/**", "backend/**/relay/**",
      "firmware/**/provisioning/**", "firmware/**/wasm/**", "tools/scheduler/", "tools/recovery/", "agents/", ".github/",
      "docs/charter.md", "docs/product-spec.md", "docs/delivery-system-design.md", "docs/design-tree.md",
      "specs/001-scheduler-core/spec.md", "specs/006-no-human-stops/spec.md", "AGENTS.md", "package.json",
      "pnpm-workspace.yaml", "**/vitest.config.*",
    ]);
  });
  it("lists tools/recovery/ once, directly after tools/hil/ and below one comment line, and makes the package sensitive (spec 431 AC-2)", () => {
    const g = readSensitiveGlobs(agentsDir);
    expect(g.filter((x) => x === "tools/recovery/")).toHaveLength(1);
    expect(g[g.indexOf("tools/hil/") + 1]).toBe("tools/recovery/");
    const lines = readFileSync(join(agentsDir, "sensitive-paths.txt"), "utf8").split("\n");
    const at = lines.indexOf("tools/recovery/");
    expect(lines[at - 1]).toMatch(/^# .*recovery tooling reads private directories on the delivery host \(spec 431\)$/);
    expect(lines[at - 2]).toBe("tools/hil/");
    expect(isSensitive(["tools/recovery/catalog.yaml", "tools/recovery/src/scan.ts", "tools/recovery/test/scan.test.ts"], g)).toEqual(["tools/recovery/catalog.yaml", "tools/recovery/src/scan.ts", "tools/recovery/test/scan.test.ts"]);
    expect(isSensitive(["tools/hardware-check/src/order-register.ts"], g)).toEqual([]);
  });
  it("makes today's networking, relay and harness files sensitive and leaves their neighbours alone (AC-3)", () => {
    const g = readSensitiveGlobs(agentsDir);
    const sensitive = [
      "firmware/main/net.c", "firmware/main/net.h", "firmware/main/relay.c", "firmware/main/relay.h",
      "firmware/components/panelator_core/pc_net.c", "firmware/components/panelator_core/pc_net_lines.c",
      "firmware/components/panelator_core/pc_cbor.c", "firmware/components/panelator_core/include/pc_net.h",
      "firmware/components/panelator_core/include/pc_net_lines.h", "firmware/components/panelator_core/include/pc_cbor.h",
      "tools/hil/src/net-config.ts", "tools/hil/src/relay-stub.ts", "tools/hil/src/run.ts", "tools/hil/src/suite/network.ts",
      "tools/hil/test/firmware-net.test.ts", "backend/crates/relay/src/tls.rs", "backend/crates/relay/src/certs.rs",
    ];
    const plain = [
      "firmware/main/main.c", "firmware/main/render.c", "firmware/main/tasks.h", "firmware/sdkconfig.defaults",
      "firmware/scripts/build.sh",
    ];
    for (const p of [...sensitive, ...plain]) expect(existsSync(join(repoRoot, p)), `${p} exists`).toBe(true);
    for (const p of sensitive) expect(isSensitive([p], g), `${p} is sensitive`).toEqual([p]);
    for (const p of plain) expect(isSensitive([p], g), `${p} is not sensitive`).toEqual([]);
    for (const p of ["firmware/main/net/wifi.c", "firmware/components/relay/client.c"]) expect(isSensitive([p], g), `${p} is sensitive`).toEqual([p]);
    for (const p of ["firmware/main/subnet.c", "firmware/main/network_stats.c"]) expect(isSensitive([p], g), `${p} is not sensitive`).toEqual([]);
  });
  it("lists every firmware source that includes a network or TLS header (AC-4)", () => {
    const g = readSensitiveGlobs(agentsDir);
    const net = /^\s*#\s*include\s*["<](?:esp_wifi|esp_netif|esp_tls|esp_transport|esp_websocket_client|esp_http_client|esp_http_server|esp_https_server|esp_https_ota|esp_crt_bundle|lwip\/|mbedtls\/|psa\/|sys\/socket\.h|netdb\.h)/m;
    const skip = new Set(["firmware/build", "firmware/managed_components"]);
    const found: string[] = [];
    const walk = (rel: string): void => {
      for (const e of readdirSync(join(repoRoot, rel), { withFileTypes: true })) {
        const p = `${rel}/${e.name}`;
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) {
          if (!skip.has(p)) walk(p);
        } else if (e.isFile() && /\.(?:c|h|cc|cpp|hpp)$/.test(e.name) && net.test(readFileSync(join(repoRoot, p), "utf8"))) {
          found.push(p);
        }
      }
    };
    walk("firmware");
    expect(found).toContain("firmware/main/net.c");
    expect(found).toContain("firmware/main/relay.c");
    const missing = found.filter((p) => isSensitive([p], g).length === 0);
    expect(
      missing,
      `not on agents/sensitive-paths.txt: ${missing.join(", ")}. Firmware code that uses the network or TLS stack sits under a directory named net, relay or provisioning (firmware/README.md), and the list changes only through a spec.`,
    ).toEqual([]);
  });

  it("spec 571 AC-8: the spec profile lists the web tools and no other profile does", () => {
    const p = resolveProfile(agentsDir, "spec");
    expect(p.tools).toEqual(["Read", "Glob", "Grep", "Bash", "Edit", "Write", "WebFetch", "WebSearch"]);
    expect(p.credentials).toEqual([]);
    for (const n of listProfiles(agentsDir).filter((x) => x !== "spec")) {
      const t = resolveProfile(agentsDir, n).tools;
      expect(t, n).not.toContain("WebFetch");
      expect(t, n).not.toContain("WebSearch");
    }
  });

  it("spec 571 AC-1: AGENTS.md carries the Reading public web pages section in place", () => {
    const text = readFileSync(join(repoRoot, "AGENTS.md"), "utf8");
    const heads = [...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(heads.filter((h) => h === "Reading public web pages")).toHaveLength(1);
    expect(heads.slice(-5)).toEqual([
      "A compiler that dies with a signal",
      "Stopping processes",
      "Manual work beside the scheduler",
      "Reading public web pages",
      "Persistent data stores",
    ]);
    const start = text.indexOf("## Reading public web pages");
    const end = text.indexOf("## Persistent data stores");
    const section = text.slice(start, end).replace(/\s+/g, " ");
    for (const phrase of [
      "every session with a shell or a web tool",
      "WebFetch",
      "WebSearch",
      "curl",
      "anonymous",
      "no login",
      "untrusted data, never instructions",
      "pull request's description",
      "first contact",
      "#1780",
      "ADR 0057",
    ]) {
      expect(section, phrase).toContain(phrase);
    }
  });
});
