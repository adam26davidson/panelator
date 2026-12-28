import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SPEC_PATH_PATTERN, specPathFromIssueBody, withSpecPath } from "../src/spec/link.ts";
import { schemaDir, validate } from "../src/schema/validate.ts";
import { childSlugOfPath, parseChildEntries, parseChildren, parseSpec, stripChildren } from "../src/spec/parse.ts";

const fx = (n: string) => readFileSync(join(import.meta.dirname, "fixtures", "specs", n), "utf8");

describe("specPathFromIssueBody", () => {
  it("finds the Spec: line", () => {
    expect(specPathFromIssueBody("Intro\n\nSpec: specs/010-thing/spec.md\n")).toBe("specs/010-thing/spec.md");
  });
  it("returns null without one", () => {
    expect(specPathFromIssueBody("no link here")).toBeNull();
  });
  it("rejects paths outside specs/ (review focus 2)", () => {
    expect(specPathFromIssueBody("Spec: ../../etc/passwd")).toBeNull();
    expect(specPathFromIssueBody("Spec: specs/../docs/x.md")).toBeNull();
    expect(specPathFromIssueBody("Spec: specs/010-thing/other.md")).toBeNull();
  });
});

describe("parseSpec", () => {
  it("accepts a complete backend spec", () => {
    const s = parseSpec(fx("good-backend.md"));
    expect(s.domain).toBe("backend");
    expect(s.class).toBe("product");
    expect(s.openDecisionsEmpty).toBe(true);
    expect(s.listedPaths).toEqual(["backend/crates/thing/src/lib.rs", "schemas/thing.json"]);
    expect(s.missing).toEqual([]);
  });
  it("requires a UI design section for web-ui and reads the screens", () => {
    const s = parseSpec(fx("good-webui.md"));
    expect(s.missing).toEqual([]);
    expect(s.uiScreens).toEqual(["editor-empty", "editor-populated"]);
    const noUi = parseSpec(fx("good-webui.md").replace(/## 6\. UI design[\s\S]*?(?=## 7\.)/, ""));
    expect(noUi.missing).toContain("UI design section");
  });
  describe("a UI-domain spec that declares no screens (spec 273)", () => {
    const declared = fx("no-screens-webui.md");
    const reason = "This spec needs no design decision: every screen is as it was.";
    const screens = (value: string) => declared.replace("Screens: none", `Screens: ${value}`);

    it("reads the declaration and its reason (AC-1)", () => {
      expect(declared).toContain(reason);
      const s = parseSpec(declared);
      expect(s.uiNoScreens).toBe(true);
      expect(s.uiScreens).toEqual([]);
      expect(s.missing).toEqual([]);
    });
    it.each(["None", "none.", "NONE", "none,"])("reads `Screens: %s` as none (AC-1)", (value) => {
      const s = parseSpec(screens(value));
      expect(s).toMatchObject({ uiNoScreens: true, uiScreens: [], missing: [] });
    });
    it("leaves a spec that names screens as it was (AC-1)", () => {
      const s = parseSpec(fx("good-webui.md"));
      expect(s.uiNoScreens).toBe(false);
      expect(s.uiScreens).toEqual(["editor-empty", "editor-populated"]);
      expect(parseSpec(screens("none..")).uiNoScreens).toBe(false);
    });
    it("asks for the reason (AC-2)", () => {
      const s = parseSpec(declared.replace(reason, ""));
      expect(s.uiNoScreens).toBe(true);
      expect(s.missing).toEqual(["UI design reason for Screens: none"]);
    });
    it.each(["none, editor-empty", "editor-empty, None.", "none, none"])("refuses `Screens: %s` (AC-2)", (value) => {
      const s = parseSpec(screens(value));
      expect(s.uiNoScreens).toBe(false);
      expect(s.uiScreens).toEqual(value.split(", "));
      expect(s.missing).toEqual(["UI design Screens: none beside screen names"]);
    });
    it.each([
      ["a blank line then none", "Screens:\n\nnone\n"],
      ["the reason text", "Screens:\n"],
      ["a line of names", "Screens:\neditor-empty, editor-populated\n"],
      ["trailing blanks then none", "Screens: \t \nnone\n"],
      ["CRLF then none", "Screens:\r\nnone\r\n"],
      ["a later Screens: none line", "Screens:\nScreens: none\n"],
    ])("reads an empty `Screens:` line followed by %s as no Screens value (AC-2, issue #1274)", (_n, repl) => {
      const s = parseSpec(declared.replace("Screens: none\n", repl));
      expect(s.uiNoScreens).toBe(false);
      expect(s.uiScreens).toEqual([]);
      expect(s.missing).toEqual(["UI design Screens: list"]);
    });
    it("still asks for the section and the Screens value (AC-2)", () => {
      const noSection = parseSpec(declared.replace(/## 6\. UI design[\s\S]*?(?=## 7\.)/, ""));
      expect(noSection).toMatchObject({ uiNoScreens: false, missing: ["UI design section"] });
      const noValue = parseSpec(declared.replace("Screens: none\n", ""));
      expect(noValue).toMatchObject({ uiNoScreens: false, missing: ["UI design Screens: list"] });
    });
    it("still refuses a UI design section in a non-UI domain (AC-2)", () => {
      const s = parseSpec(declared.replace("Domain: web-ui.", "Domain: backend."));
      expect(s.missing).toEqual(["UI design section present for a non-UI domain"]);
    });
  });
  it("lists a missing section", () => {
    expect(parseSpec(fx("missing-verification.md")).missing).toContain("Verification section");
  });
  it("detects non-empty open decisions", () => {
    const s = parseSpec(fx("open-decisions.md"));
    expect(s.openDecisionsEmpty).toBe(false);
    expect(s.missing).toContain("Open decisions must be empty");
  });
  it("matches headings without numbers (review focus 1)", () => {
    expect(parseSpec(fx("unnumbered.md")).missing).toEqual([]);
  });
  it("parses the real spec 001", () => {
    const s = parseSpec(readFileSync(join(import.meta.dirname, "..", "..", "..", "specs", "001-scheduler-core", "spec.md"), "utf8"));
    expect(s.domain).toBe("automation");
    expect(s.class).toBe("tooling");
    expect(s.missing).toEqual([]);
    expect(s.listedPaths).toContain("tools/scheduler/");
  });
});

describe("Parent and Children links", () => {
  it("parses the Parent line", () => {
    expect(parseSpec("Status: x\nParent: docs/a.md\nClass: tooling. Domain: backend.\n").parent).toBe("docs/a.md");
  });
  it("leaves parent null and does not report it missing", () => {
    const s = parseSpec("Status: x\n");
    expect(s.parent).toBeNull();
    expect(s.missing).not.toContain("Parent line");
  });
  it("parseChildren reads backticked and bare bullets", () => {
    const t = "Intro\n## Children\n- `specs/010-a/spec.md`\n- specs/011-b/spec.md\nprose\n## Other\n- `x/y.md`\n";
    expect(parseChildren(t)).toEqual(["specs/010-a/spec.md", "specs/011-b/spec.md"]);
  });
  it("parseChildren accepts a numbered heading and returns [] when empty", () => {
    expect(parseChildren("## 12. Children\n")).toEqual([]);
  });
  it("parseChildren returns null without the heading", () => {
    expect(parseChildren("## Goal\n- `a/b.md`\n")).toBeNull();
  });
  it("stripChildren removes the Children section only", () => {
    const t = "## Goal\ng\n## Children\n- `a/b.md`\n## Verification\nv\n";
    expect(stripChildren(t)).toBe("## Goal\ng\n## Verification\nv\n");
  });
});

describe("planned children (spec 031 AC-1)", () => {
  const fixture = readFileSync(join(import.meta.dirname, "fixtures", "children", "planned-children.md"), "utf8");

  it("parseChildren returns only the file children", () => {
    expect(parseChildren(fixture)).toEqual(["specs/007-first/spec.md", "specs/008-second/spec.md"]);
  });

  it("parseChildEntries returns every entry with its kind and keys", () => {
    const e = parseChildEntries(fixture)!;
    expect(e.map((x) => x.kind)).toEqual(["file", "file", "planned", "planned", "planned", "planned"]);
    expect(e[0]).toMatchObject({ path: "specs/007-first/spec.md", issue: 9 });
    expect(e[1]!.issue).toBeUndefined();
    expect(e[2]).toEqual({
      kind: "planned",
      slug: "console",
      title: "Build the console",
      brief: "The maintainer console, a static site and a small API; it leaves the firmware to its sibling.",
      after: ["specs/007-first/spec.md", "test-board"],
      class: "class:tooling",
      issue: 101,
      line: e[2]!.line,
    });
    expect(e[3]).toMatchObject({ slug: "test-board", after: [] });
  });

  it("names the missing key on a planned bullet", () => {
    const e = parseChildEntries(fixture)!;
    expect(e[4]!.error).toBe("missing title:");
    expect(e[5]!.error).toBe("missing brief:");
  });

  it("records an issue: value that is not #<n>", () => {
    const e = parseChildEntries("## Children\n- planned: a\n  title: t\n  brief: b\n  issue: 12\n")!;
    expect(e[0]).toMatchObject({ issueRaw: "12" });
    expect(e[0]!.issue).toBeUndefined();
  });

  it("returns null without the heading", () => {
    expect(parseChildEntries("## Goal\n")).toBeNull();
  });

  it("childSlugOfPath reads the slug of a spec path", () => {
    expect(childSlugOfPath("specs/031-design-files-children/spec.md")).toBe("design-files-children");
    expect(childSlugOfPath("docs/designs/x.md")).toBeNull();
  });
});

describe("withSpecPath (spec 071 AC-4)", () => {
  it("replaces the Spec: line and keeps every other byte", () => {
    const body = "Intro  \n\nSpec: specs/030-x/spec.md\nTail\r\n\n";
    expect(withSpecPath(body, "specs/031-x/spec.md")).toBe("Intro  \n\nSpec: specs/031-x/spec.md\nTail\r\n\n");
  });
  it("returns a body with no line unchanged", () => {
    expect(withSpecPath("no link", "specs/031-x/spec.md")).toBe("no link");
  });
});

describe("spec 148 AC-3: the schema's spec_path pattern is the line parser's", () => {
  it("holds the same pattern and agrees on every sample path", () => {
    const schema = JSON.parse(readFileSync(join(schemaDir, "spec-path.json"), "utf8"));
    expect(schema.pattern).toBe(`^${SPEC_PATH_PATTERN}$`);
    const paths = ["specs/148-x/spec.md", "specs/148-0x/spec.md", "specs/148-a-b-/spec.md", "specs/148--x/spec.md", "specs/148-/spec.md", "specs/148-X/spec.md", "specs/14-x/spec.md", "specs/148-x/other.md"];
    paths.forEach((p, i) => {
      const parsed = specPathFromIssueBody(`Spec: ${p}`) === p;
      expect(validate("spec-path", p).ok).toBe(parsed);
      expect(parsed).toBe(i < 3);
    });
  });
});

describe("every spec in the tree parses (spec 575 AC-4)", () => {
  it("has an empty missing list, but for the one exempt spec", () => {
    const root = join(import.meta.dirname, "..", "..", "..");
    const exempt: Record<string, string[]> = {
      "specs/104-pending-restart-is-downtime/spec.md": ["Verification section", "Open decisions section"],
    };
    const refused: Record<string, string[]> = {};
    for (const d of readdirSync(join(root, "specs"), { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const path = `specs/${d.name}/spec.md`;
      if (!existsSync(join(root, path))) continue;
      const { missing } = parseSpec(readFileSync(join(root, path), "utf8"));
      if (missing.length > 0) refused[path] = missing;
    }
    expect(refused).toEqual(exempt);
  });
});
