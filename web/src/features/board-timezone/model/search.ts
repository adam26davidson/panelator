import type { TimezoneZone } from "@/shared/api";

export interface ZoneOption {
  zone: TimezoneZone;
  /** The browser's zone, first in the list. */
  browser: boolean;
}

/** Lower case, with `_` and `/` as a space, so a space in the text matches either (`new york`, `europe berlin`). */
const fold = (text: string) => text.toLowerCase().replace(/[_/]/g, " ");

/**
 * The options for the text typed (spec 248 AC-4): zones whose name contains it, the browser's zone first when it
 * matches and not repeated, the rest in the list's order. Empty text keeps every zone.
 */
export function zoneOptions(
  zones: readonly TimezoneZone[],
  browser: TimezoneZone | undefined,
  text: string,
): ZoneOption[] {
  const needle = fold(text.trim());
  const kept = zones.filter((z) => z.name !== browser?.name && fold(z.name).includes(needle));
  const rest = kept.map((zone) => ({ zone, browser: false }));
  return browser && fold(browser.name).includes(needle) ? [{ zone: browser, browser: true }, ...rest] : rest;
}
