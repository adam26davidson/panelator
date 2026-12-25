import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { issue, routes, setup } from "./helpers/loop-harness.ts";

describe("the default children scan ranks a split issue's first child (spec 454 AC-4)", () => {
  it("files both planned children and labels the first with bottleneck", async () => {
    const closed = { ...issue(10, ["bottleneck"]), state: "closed" };
    let next = 700;
    const h = await setup([
      { method: "POST", path: /^\/repos\/o\/r\/issues$/, reply: () => ({ status: 201, body: { number: ++next, html_url: "u" } }) },
      ...routes([closed]),
    ]);
    writeFileSync(join(h.pair.repo, "docs", "delivery-system-design.md"), "Parent: docs/charter.md\n## Children\n- `docs/designs/sub.md` (issue #10)\n");
    mkdirSync(join(h.pair.repo, "docs", "designs"), { recursive: true });
    writeFileSync(
      join(h.pair.repo, "docs", "designs", "sub.md"),
      "Parent: docs/delivery-system-design.md\n## Children\n- planned: a\n  title: A\n  brief: Brief a.\n- planned: b\n  title: B\n  brief: Brief b.\n",
    );
    delete (h.deps as { scanChildren?: unknown }).scanChildren;
    h.allowErrors();
    await h.s.tick();
    const posts = h.gh.calls.filter((c) => c.method === "POST");
    expect(posts.filter((c) => c.url === "/repos/o/r/issues")).toHaveLength(2);
    const labelled = posts.filter((c) => /^\/repos\/o\/r\/issues\/\d+\/labels$/.test(c.url) && (c.body as { labels: string[] }).labels.includes("bottleneck"));
    expect(labelled.map((c) => c.url)).toEqual(["/repos/o/r/issues/701/labels"]);
  }, 30_000);
});
