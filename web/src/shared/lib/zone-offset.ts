const formatters = new Map<string, Intl.DateTimeFormat | null>();

function formatter(zone: string): Intl.DateTimeFormat | null {
  if (formatters.has(zone)) return formatters.get(zone) ?? null;
  let f: Intl.DateTimeFormat | null;
  try {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
  } catch {
    f = null;
  }
  formatters.set(zone, f);
  return f;
}

/**
 * The offset east of UTC, in whole seconds, in effect in `zone` at `unixMs` as the browser's `Intl` gives it, or
 * `null` when `Intl` refuses the name (spec 249 AC-1, AC-3).
 */
export function zoneOffsetSeconds(zone: string, unixMs: number): number | null {
  const f = formatter(zone);
  if (!f) return null;
  const whole = Math.floor(unixMs / 1000) * 1000;
  const part: Record<string, number> = {};
  for (const p of f.formatToParts(whole)) if (p.type !== "literal") part[p.type] = Number(p.value);
  const wall = Date.UTC(
    part.year ?? 1970,
    (part.month ?? 1) - 1,
    part.day ?? 1,
    part.hour ?? 0,
    part.minute ?? 0,
    part.second ?? 0,
  );
  return Math.round((wall - whole) / 1000);
}
