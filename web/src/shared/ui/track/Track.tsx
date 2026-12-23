/** A meter's or a progress bar's track with its fill; the values are always written as text beside it (spec 379 AC-3, AC-5). */
export function Track({
  part,
  tone = "accent",
  ...aria
}: { part: number; tone?: "accent" | "ok" } & Record<string, string | number>) {
  return (
    <div
      {...aria}
      className="h-meter overflow-hidden rounded-full border-(length:--line) border-border-strong bg-raised"
    >
      <div
        className={`h-full ${tone === "ok" ? "bg-ok" : "bg-accent"}`}
        style={{ width: `${Math.round(Math.max(0, Math.min(1, part)) * 100)}%` }}
      />
    </div>
  );
}
