// Account (spec 241 AC-4 and AC-13; section 7): `/account`, reached from the band's address. The address, when the
// account was made, the ways it signs in, `Sign out`, and `Delete account`. Default is the state `default` (two
// ways to sign in, two boards); the others are `confirm` (the delete dialog, the address typed, its button enabled)
// and `failed`.
import { Button, PageHeading, ReadingColumn, Tag } from "../../../web/src/shared/ui/index.ts";
import {
  ADDRESS,
  ConfirmDialog,
  Fact,
  Failed as FailedCard,
  Screen,
  SectionHeading,
  UNREACHABLE,
} from "./kit.tsx";

export default { title: "account" };

function AccountPage({ confirm }: { confirm?: boolean }) {
  return (
    <Screen account={{ kind: "session", address: ADDRESS, current: "account" }}>
      <ReadingColumn>
        <PageHeading eyebrow="Account" title="Your account" lead="How you sign in, signing out, and deleting the account." />

        <section aria-labelledby="details-heading" className="flex flex-col gap-2">
          <SectionHeading id="details-heading">Details</SectionHeading>
          <dl className="m-[0px] flex flex-col border-t-(length:--line) border-border">
            <Fact term="Email address">{ADDRESS}</Fact>
            <Fact term="Created">2 Dec 2026</Fact>
            <Fact term="Signs in with">
              <span className="flex flex-wrap gap-2">
                <Tag>Email link</Tag>
                <Tag>GitHub</Tag>
              </span>
            </Fact>
          </dl>
        </section>

        <section aria-labelledby="signout-heading" className="flex flex-col gap-3">
          <SectionHeading id="signout-heading">Sign out</SectionHeading>
          <p>Ends this session in this browser. Your boards keep running what they show.</p>
          <div className="flex flex-col tablet:flex-row">
            <Button variant="secondary">Sign out</Button>
          </div>
        </section>

        <section
          aria-labelledby="delete-heading"
          className="flex flex-col gap-4 rounded-md border-(length:--line) border-danger p-4 tablet:p-6"
        >
          <SectionHeading id="delete-heading" tone="danger">
            Delete account
          </SectionHeading>
          <p>Deleting the account deletes it and every session it has.</p>
          <p>
            Each of its <strong className="font-semibold">2 boards</strong> is factory reset: its screens are deleted, it
            leaves the account, and the board wipes itself and starts again as new.
          </p>
          <p>Nothing can be recovered.</p>
          <div className="flex flex-col tablet:flex-row">
            <Button variant="danger">Delete account…</Button>
          </div>
        </section>
      </ReadingColumn>
      {confirm && (
        <ConfirmDialog
          title="Delete your account?"
          label="Type your email address to confirm"
          expected="your email address"
          typed={ADDRESS}
          confirm="Delete account"
          enabled
        >
          <p>
            The account <span className="font-semibold wrap-anywhere">{ADDRESS}</span> and its sessions are deleted, and
            its 2 boards are factory reset. This cannot be undone.
          </p>
        </ConfirmDialog>
      )}
    </Screen>
  );
}

/** `default`: signs in by email link and GitHub; two boards. */
export const Default = () => <AccountPage />;

/** `confirm`: `Delete account…` opened the dialog; the address is typed, so its button is enabled. */
export const Confirm = () => <AccountPage confirm />;

/** `failed`: the account read failed (not `unauthenticated`); the band shows nothing. */
export const Failed = () => (
  <Screen account={{ kind: "none" }}>
    <ReadingColumn>
      <PageHeading eyebrow="Account" title="Your account" lead="How you sign in, signing out, and deleting the account." />
      <FailedCard what="The account could not be loaded" message={UNREACHABLE} />
    </ReadingColumn>
  </Screen>
);
