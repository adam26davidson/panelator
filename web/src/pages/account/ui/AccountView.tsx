import type { ReactNode } from "react";
import type { Account, LoginKind } from "@/shared/api";
import { Fact, FactList, FailedState, PageHeading, ReadingColumn, SectionHeading, Tag } from "@/shared/ui";

export type AccountState =
  | { state: "ready"; account: Account; signOut: ReactNode; remove: ReactNode }
  | { state: "failed"; message: string };

const HEADING = {
  eyebrow: "Account",
  title: "Your account",
  lead: "How you sign in, signing out, and deleting the account.",
};

const NAMES: Record<LoginKind, string> = { email: "Email link", google: "Google", github: "GitHub" };
const ORDER: LoginKind[] = ["email", "google", "github"];

/** The account page in its states (spec 241 AC-13, section 7). */
export function AccountView({ view, onReload }: { view: AccountState; onReload: () => void }) {
  if (view.state === "failed")
    return (
      <ReadingColumn>
        <PageHeading {...HEADING} />
        <FailedState what="The account could not be loaded" message={view.message} onReload={onReload} />
      </ReadingColumn>
    );
  const { account } = view;
  return (
    <ReadingColumn>
      <PageHeading {...HEADING} />
      <section aria-labelledby="details-heading" className="flex flex-col gap-2">
        <SectionHeading id="details-heading">Details</SectionHeading>
        <FactList>
          <Fact term="Email address">{account.email}</Fact>
          <Fact term="Created">
            <span className="tabular-nums">
              {new Date(account.created_at).toLocaleDateString(undefined, { dateStyle: "medium" })}
            </span>
          </Fact>
          <Fact term="Signs in with">
            <span className="flex flex-wrap gap-2">
              {ORDER.filter((k) => account.logins.includes(k)).map((k) => (
                <Tag key={k}>{NAMES[k]}</Tag>
              ))}
            </span>
          </Fact>
        </FactList>
      </section>
      {view.signOut}
      {view.remove}
    </ReadingColumn>
  );
}
