const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "10:44" in UTC; the snapshot's times are ISO strings. */
export const clock = (iso: string) => `${pad(new Date(iso).getUTCHours())}:${pad(new Date(iso).getUTCMinutes())}`;

/** "13 Oct" for a date or a week label. */
export function dayMonth(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export function ago(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 90) return `${s} s ago`;
  if (s < 5400) return `${Math.round(s / 60)} min ago`;
  if (s < 129_600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86_400)} d ago`;
}

export function duration(s: number): string {
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

export const usd = (n: number) => `$${n.toFixed(2)}`;

/** "4 min old" for a snapshot age. */
export function age(s: number): string {
  if (s < 90) return `${Math.round(s)} s old`;
  if (s < 5400) return `${Math.round(s / 60)} min old`;
  return `${(s / 3600).toFixed(1)} h old`;
}

export function when(iso: string | null): string {
  if (!iso) return "—";
  return `${dayMonth(iso)} ${clock(iso)}`;
}

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Whether the text is an instant of whole seconds or a calendar day that the page may format. */
export const isInstant = (v: unknown): v is string =>
  typeof v === "string" && INSTANT.test(v) && Number.isFinite(Date.parse(v));
export const isDay = (v: unknown): v is string =>
  typeof v === "string" && DAY.test(v) && Number.isFinite(Date.parse(v));

/** A whole number with thousands separators; safe integers stay exact. */
export const grouped = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** "26 Dec 10:36" in UTC, with the year for a different year than `ref`; days are "26 Dec 2026". */
export const dayYear = (iso: string): string => `${dayMonth(iso)} ${new Date(iso).getUTCFullYear()}`;

/** A span of seconds: seconds, minutes, or hours with one decimal. */
export function span(s: number): string {
  if (s < 90) return `${grouped(s)} s`;
  if (s < 5400) return `${grouped(Math.round(s / 60))} min`;
  return `${(s / 3600).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} h`;
}

/** Bytes in binary units up to GiB. */
export function bytes(n: number): string {
  const units = ["B", "KiB", "MiB", "GiB"];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v.toLocaleString("en-US", { maximumFractionDigits: u === 0 ? 0 : 1 })} ${units[u]}`;
}

/** Whole cents as dollars and cents, exact for every safe integer. */
export const money = (cents: number): string =>
  `$${grouped(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, "0")}`;
