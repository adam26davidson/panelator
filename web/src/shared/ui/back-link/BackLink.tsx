import { Link, type LinkProps } from "@tanstack/react-router";
import type { ReactNode } from "react";

/** The `‹ All boards` link above a page's heading. */
export function BackLink({ to, children }: { to: LinkProps["to"]; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="-mb-4 inline-flex min-h-tap w-fit items-center gap-1 font-semibold text-accent no-underline hover:text-accent-hover"
    >
      <span aria-hidden="true">‹</span>
      {children}
    </Link>
  );
}
