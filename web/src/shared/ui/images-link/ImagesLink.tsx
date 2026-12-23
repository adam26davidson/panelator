import { Link } from "@tanstack/react-router";

/** A board's `Images` link: a picture mark and the word, 44px tall, named `Images for <name>` (spec 379 AC-1). */
export function ImagesLink({ id, name, className = "" }: { id: string; name: string; className?: string }) {
  return (
    <Link
      to="/boards/$board/assets"
      params={{ board: id }}
      aria-label={`Images for ${name}`}
      className={`-my-2 inline-flex min-h-tap items-center gap-2 rounded-sm px-2 font-semibold text-accent no-underline hover:text-accent-hover ${className}`}
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className="size-4 flex-none fill-none stroke-current"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1.5" />
        <circle cx="5.5" cy="6.25" r="1.25" />
        <path d="M2 12l3.5-3.5L8 11l2.5-2.5L14 12" />
      </svg>
      Images
    </Link>
  );
}
