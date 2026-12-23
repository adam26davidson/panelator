import type { ReactNode } from "react";
import { BackLink, NotFoundState, PageHeading, ReadingColumn } from "@/shared/ui";

export const LEAD =
  "The pictures and gifs this board's widgets can show. Upload one here, then choose it in a widget's config in the editor.";

/** A board's images page (spec 379 AC-1): the link back, the heading, and the library; or the not-found state. */
export function BoardAssetsView({ name, children }: { name: string | null; children: ReactNode }) {
  return (
    <ReadingColumn>
      <BackLink to="/boards">All boards</BackLink>
      <PageHeading eyebrow="Images" title={name ?? "Images"} lead={LEAD} />
      {children}
    </ReadingColumn>
  );
}

export { NotFoundState };
