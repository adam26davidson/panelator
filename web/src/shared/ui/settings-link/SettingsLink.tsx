import { Link } from "@tanstack/react-router";

/** A board's `Settings` link: a gear mark and the word, 44px tall, named `Settings for <name>`. */
export function SettingsLink({ id, name, className = "" }: { id: string; name: string; className?: string }) {
  return (
    <Link
      to="/boards/$board/settings"
      params={{ board: id }}
      aria-label={`Settings for ${name}`}
      className={`-my-2 inline-flex min-h-tap items-center gap-2 rounded-sm px-2 font-semibold text-accent no-underline hover:text-accent-hover ${className}`}
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className="size-4 flex-none fill-none stroke-current"
        strokeWidth="1.5"
      >
        <circle cx="8" cy="8" r="2.25" />
        <path
          d="M8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4"
          strokeLinecap="round"
        />
      </svg>
      Settings
    </Link>
  );
}
