import { type Environment, liveEnvironment } from "@panelator/simulator";
import { zoneOffsetSeconds } from "@/shared/lib";

/** What the editor knows of the board's zone (spec 249 AC-1 to AC-5). */
export type ZoneState =
  /** The read has not answered: no line, the panel unlit (AC-2). */
  | { kind: "pending" }
  /** The board's zone in use; `offsetS` is the zone list's offset for a name the browser lacks (AC-3). */
  | { kind: "board"; zone: string; offsetS?: number }
  /** Neither the browser nor the zone list knows the name: offset 0 (AC-3). */
  | { kind: "unknown"; zone: string }
  /** The read failed: the browser's own zone (AC-4). */
  | { kind: "unread"; browser: string };

/**
 * The editor's environment (spec 249 AC-1 to AC-4): the tick's time and the offset of the board's zone at that time.
 * The zone is read from `zone.current` on every tick, so a change takes effect on the next tick without a rebuild.
 */
export function boardEnvironment(zone: { readonly current: ZoneState }, now: () => number = Date.now): Environment {
  const live = liveEnvironment(now);
  return {
    random: live.random,
    time: (tick: number) => {
      const z = zone.current;
      if (z.kind === "board") {
        const ms = now();
        const offsetS = zoneOffsetSeconds(z.zone, ms) ?? z.offsetS ?? 0;
        return { unixMs: BigInt(Math.trunc(ms)), offsetS };
      }
      if (z.kind === "unknown") return { unixMs: BigInt(Math.trunc(now())), offsetS: 0 };
      return live.time(tick);
    },
  };
}
