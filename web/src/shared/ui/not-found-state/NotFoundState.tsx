import { ButtonLink } from "../button";
import { PageHeading } from "../page-heading";
import { ReadingColumn } from "../reading-column";

/** A board the account does not own (spec 241 AC-10; spec 379 AC-1): the state the settings page and the images page share. */
export function NotFoundState() {
  return (
    <ReadingColumn>
      <PageHeading
        eyebrow="Not found"
        tone="danger"
        title="This board is not in your account"
        lead="It may have been factory reset, or the address is wrong. Your boards are listed on the boards page."
      />
      <div className="flex flex-col tablet:flex-row">
        <ButtonLink variant="primary" to="/boards">
          All boards
        </ButtonLink>
      </div>
    </ReadingColumn>
  );
}
