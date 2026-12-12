import type { Problem } from "@/shared/api";

const PLACEMENT = /^\/config\/placements\/(\d+)(\/.*)?$/;

/** A problem at a placement: the rest of its pointer (`/x`, `/config/hour_format`, `""`) and its message. */
export interface PlacementProblem {
  index: number;
  rest: string;
  message: string;
}

/** Splits the problems of an `invalid` answer into those under `/config/placements/<i>/` and the others (AC-17). */
export function splitProblems(problems: readonly Problem[]): { placements: PlacementProblem[]; others: Problem[] } {
  const placements: PlacementProblem[] = [];
  const others: Problem[] = [];
  for (const p of problems) {
    const m = PLACEMENT.exec(p.pointer);
    if (m) placements.push({ index: Number(m[1]), rest: m[2] ?? "", message: p.message });
    else others.push(p);
  }
  return { placements, others };
}

/** The config key a placement problem names (`/config/<key>`), null for the config as a whole, undefined otherwise. */
export function configKey(rest: string): string | null | undefined {
  if (rest === "/config") return null;
  if (rest.startsWith("/config/")) return rest.slice("/config/".length).split("/")[0];
  return undefined;
}

/** A plain name for the pointer of a problem outside any placement. */
export function pointerName(pointer: string): string {
  if (pointer === "/name") return "Screen name (/name)";
  if (pointer === "/config/panel" || pointer.startsWith("/config/panel/")) return `Panel (${pointer})`;
  return pointer === "" ? "The screen" : pointer;
}
