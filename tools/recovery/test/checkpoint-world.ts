// Test-only (spec 457): an export of a synthetic scheduler state root, and a capture plan over the catalog's sources.
import { join } from "node:path";
import { exportCheckpoint } from "../../scheduler/src/recovery/checkpoint.ts";
import { buildSyntheticState } from "../../scheduler/test/helpers/synthetic-state.ts";
import type { Catalog } from "../src/catalog.ts";
import { planOf, type CapSpec } from "./capture-helpers.ts";
import { mainCatalog, tempDir } from "./helpers.ts";

export const WC = ["scheduler-work-state", "scheduler-notification-state", "scheduler-approvals"];
export const AT = Date.parse("2026-12-25T12:00:00Z");
export const LIMITS = { max_entries: 10_000, max_depth: 16, max_bytes: 1 << 26, attempts: 3 };

export async function syntheticExport(before?: (root: string) => void): Promise<{ root: string; dest: string }> {
  const root = join(tempDir(), "state");
  await buildSyntheticState(root);
  before?.(root);
  const dest = join(tempDir(), "export");
  const r = exportCheckpoint(root, dest, { now: () => AT, randomId: () => "gen-one", limits: LIMITS });
  if (r.outcome !== "exported") throw new Error(`export failed: ${r.outcome}`);
  return { root, dest };
}

/** The sources of a dataset in the catalog's match order, as the plan names them. */
export const sourcesOf = (catalog: Catalog, id: string, root: string): string[] =>
  catalog.datasets.find((d) => d.id === id)!.match.filter((m) => m.root === "scheduler-state").map((m) => join(root, m.path));

/** A plan over datasets of the catalog on main, each with its catalog method; `excludes` names a dataset's excluded paths. */
export function plan(root: string, ids: string[], excludes: Record<string, string[]> = {}): Record<string, unknown> {
  const catalog = mainCatalog();
  const caps: CapSpec[] = ids.map((id) => ({ dataset: id, sources: sourcesOf(catalog, id, root), snapshot: catalog.datasets.find((d) => d.id === id)!.snapshot!, excludes: excludes[id] ?? [] }));
  const p = planOf(caps, { catalog_version: catalog.version }) as { captures: Array<{ snapshot: string; contract: Record<string, string> }> };
  for (const c of p.captures) if (c.snapshot === "writer-checkpoint") c.contract = { ...c.contract, source: "local-root", consistency: "owner-checkpoint", incomplete_tail: "none" };
  return p as unknown as Record<string, unknown>;
}
