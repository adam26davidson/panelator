import type { ReactNode } from "react";

/** A message region: a bordered box on the surface with a 4px bar in its tone at the start. */
export function Message({
  tone,
  title,
  children,
  role = "status",
}: {
  tone: "ok" | "warn" | "danger" | "info";
  title: string;
  children?: ReactNode;
  role?: "status" | "alert";
}) {
  const bar = { ok: "bg-ok", warn: "bg-warn", danger: "bg-danger", info: "bg-accent" }[tone];
  return (
    <div
      role={role}
      className="relative flex flex-col gap-2 overflow-hidden rounded-md border-(length:--line) border-border bg-surface py-3 pr-4 pl-6"
    >
      <span aria-hidden="true" className={`absolute inset-y-[0px] left-[0px] w-1 ${bar}`} />
      <p className="font-semibold leading-tight">{title}</p>
      {children}
    </div>
  );
}
