import { useEffect } from "react";
import { useBoards } from "@/entities/board";
import { Guarded, useSession } from "@/entities/session";
import { DeleteAccountSection } from "@/features/delete-account";
import { SignOutSection } from "@/features/sign-out";
import { AccountView } from "./AccountView";

const HEADING = {
  eyebrow: "Account",
  title: "Your account",
  lead: "How you sign in, signing out, and deleting the account.",
};

function Account() {
  const { session, reload } = useSession();
  const boards = useBoards();
  useEffect(() => {
    document.title = "Account · panelator";
  }, []);
  if (session.state !== "in") return null;
  return (
    <AccountView
      onReload={reload}
      view={{
        state: "ready",
        account: session.account,
        signOut: <SignOutSection />,
        remove: <DeleteAccountSection address={session.account.email} boardCount={boards.data?.boards.length} />,
      }}
    />
  );
}

/** `/account`: the address, the ways it signs in, sign out and delete-account (spec 241 AC-4, AC-13). */
export function AccountPage() {
  return (
    <Guarded
      heading={HEADING}
      failed={(message, reload) => <AccountView view={{ state: "failed", message }} onReload={reload} />}
    >
      <Account />
    </Guarded>
  );
}
