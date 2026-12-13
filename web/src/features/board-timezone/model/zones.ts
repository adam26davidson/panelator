import type { TimezoneZone } from "@/shared/api";

const MINUS = "−";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

const two = (n: number) => String(n).padStart(2, "0");

/** The browser's own zone name; the one place the app reads it, so a test can set it. */
export function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
}

/** The browser's zone for this feature: its name only when the zone list holds exactly that name (spec 248 terms). */
export function browserZoneIn(zones: readonly TimezoneZone[]): TimezoneZone | undefined {
  const name = browserTimeZone();
  return name === undefined ? undefined : zones.find((z) => z.name === name);
}

/** `UTC`, or `UTC+HH:MM` / `UTC−HH:MM` (U+2212), from an offset in seconds; seconds are dropped. */
export function formatOffset(seconds: number): string {
  const minutes = Math.trunc(Math.abs(seconds) / 60);
  if (minutes === 0) return "UTC";
  return `UTC${seconds < 0 ? MINUS : "+"}${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** A zone's local time at `nowMs` (a `Date.now()`) from its offset: `14:05, Sun 13 Dec`, in English, 24-hour. */
export function localTime(nowMs: number, offsetSeconds: number): string {
  const d = new Date(nowMs + offsetSeconds * 1000);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}, ${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

/** Milliseconds until the browser's clock next reads a whole minute. */
export function msToNextMinute(nowMs: number): number {
  return 60_000 - (nowMs % 60_000);
}
