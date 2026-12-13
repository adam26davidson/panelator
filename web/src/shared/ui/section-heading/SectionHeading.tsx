import type { ReactNode } from "react";

/** A section's heading inside a page: 20px bold, as an `h2`. */
export function SectionHeading({ id, children, tone }: { id?: string; children: ReactNode; tone?: "danger" }) {
  return (
    <h2 id={id} className={`text-lg font-bold leading-tight ${tone === "danger" ? "text-danger" : "text-text"}`}>
      {children}
    </h2>
  );
}
