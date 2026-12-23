// The board's images (spec 379 AC-1 to AC-7; section 7): `/boards/$board/assets`. A reading column, as the board's
// settings page: the link back, the heading (eyebrow `Images`, the board's name as the `h1`), the upload with its
// queue, messages and status line, the budget, the list. Default is the state `list`; the others are the states
// section 7 names, and `uploaded`, the list just after an upload answered 201. flow.md has every message's copy.
import type { ReactNode } from "react";
import {
  BackLink,
  Button,
  ButtonLink,
  FailedState,
  Message,
  PageHeading,
  ReadingColumn,
} from "../../../web/src/shared/ui/index.ts";
import {
  ASSETS,
  type Asset,
  AssetList,
  BUDGET,
  Budget,
  EmptyBox,
  NO_BUDGET,
  PlainConfirm,
  type Queued,
  Screen,
  StatusLine,
  UNREACHABLE,
  UploadControl,
  UploadFailure,
  UploadQueue,
} from "./kit.tsx";

export default { title: "asset-library" };

const LEAD =
  "The pictures and gifs this board's widgets can show. Upload one here, then choose it in a widget's config in the editor.";

const del = (a: Asset) => (
  <Button variant="danger" aria-label={`Delete ${a.name}`}>
    Delete
  </Button>
);

function Page({
  assets,
  budget = BUDGET,
  queue,
  messages,
  dialog,
}: {
  /** null while the list loads. */
  assets: Asset[] | null;
  budget?: typeof BUDGET | null;
  queue?: Queued[];
  /** The status line and the messages, between the upload and the budget. */
  messages?: ReactNode;
  dialog?: ReactNode;
}) {
  const empty = assets !== null && assets.length === 0;
  return (
    <Screen>
      <ReadingColumn>
        <BackLink to="/boards">All boards</BackLink>
        <PageHeading eyebrow="Images" title="kitchen" lead={LEAD} />
        {(!empty || queue || messages) && (
          <div className="flex flex-col gap-3">
            {!empty && <UploadControl variant="primary" disabled={assets === null} />}
            {queue && <UploadQueue files={queue} />}
            {messages}
          </div>
        )}
        <Budget budget={budget} />
        <AssetList assets={assets} action={del} empty={<EmptyBox />} />
      </ReadingColumn>
      {dialog}
    </Screen>
  );
}

/** `list`: three images in the list's order; aurora, the gif, is on the board's screen and is what `used` counts. */
export const Default = () => <Page assets={ASSETS} />;

/** `loading`: the budget's and two entries' placeholders; the heading says what is loading; the upload waits. */
export const Loading = () => <Page assets={null} budget={null} />;

/** `empty`: no image yet. The box says what an image is for and has the upload; the budget shows nothing used. */
export const Empty = () => <Page assets={[]} budget={NO_BUDGET} />;

/** `uploading`: one file part sent, with its bar and its bytes as text, one waiting; the cancel covers both. */
export const Uploading = () => (
  <Page
    assets={ASSETS}
    queue={[
      { name: "holiday-lights.gif", bytes: 6200000, sent: 2480000 },
      { name: "porch.jpg", bytes: 1840000 },
    ]}
  />
);

/** `checking`: every byte is sent and the answer has not come; the bar is full and its text says what happens. */
export const Checking = () => <Page assets={ASSETS} queue={[{ name: "holiday-lights.gif", bytes: 6200000, sent: 6200000 }]} />;

/** `uploaded` (beside section 7's states): the answer was 201; the image is in the list and the status line says so. */
export const Uploaded = () => (
  <Page
    assets={[...ASSETS.slice(0, 2), { ...ASSETS[0], id: "n1", name: "holiday-lights", width: 128, height: 64, frames: 24, seconds: 2.4, uploaded: "23 Dec 2026", applied: false }, ...ASSETS.slice(2)] as Asset[]}
    messages={<StatusLine>holiday-lights was uploaded.</StatusLine>}
  />
);

/**
 * `upload-failed`: two files failed. The first was `invalid` (the backend's own message), so the next was sent; that
 * one met `library_full`, so the two after it were not sent. Each message stays until dismissed. The list drawn is the
 * stories' three; a library that is full holds 32 images or 64 MiB.
 */
export const UploadFailed = () => (
  <Page
    assets={ASSETS}
    messages={
      <>
        <UploadFailure file="tall-banner.png">
          <p>The server refused it:</p>
          <p className="rounded-sm border-(length:--line) border-border bg-bg p-2 font-mono text-sm wrap-anywhere">
            the image is 9000 by 40 pixels; a side is at most 8192
          </p>
        </UploadFailure>
        <UploadFailure file="porch.jpg">
          <p>The board's library is full. Delete an image first, then upload again.</p>
          <p className="text-sm text-muted">
            2 files after it were not sent: <span className="font-mono">garden.png</span>,{" "}
            <span className="font-mono">lake.gif</span>.
          </p>
        </UploadFailure>
      </>
    }
  />
);

/** `delete-confirm`: the app's confirm dialog over the page, for family-photo. Focus is on `Cancel`. */
export const DeleteConfirm = () => (
  <Page
    assets={ASSETS}
    dialog={
      <PlainConfirm title="Delete family-photo?" confirm="Delete image">
        <p>A saved screen that names this image will show nothing in its place.</p>
        <p className="text-sm text-muted">It cannot be brought back from here. To use it again, upload the file again.</p>
      </PlainConfirm>
    }
  />
);

/** `in-use`: the delete of aurora answered `in_use`. Nothing is removed, the list was read again, the message stays. */
export const InUse = () => (
  <Page
    assets={ASSETS}
    messages={
      <Message tone="warn" title="aurora was not deleted" role="alert" onDismiss={() => undefined}>
        <p>It is on the board's screen now. Apply a screen without it first, then delete it.</p>
      </Message>
    }
  />
);

/** `failed`: the list could not be read. The backend's message and `Load again`; no budget, no list, no upload. */
export const Failed = () => (
  <Screen>
    <ReadingColumn>
      <BackLink to="/boards">All boards</BackLink>
      <PageHeading eyebrow="Images" title="kitchen" lead={LEAD} />
      <FailedState what="The images could not be loaded" message={UNREACHABLE} onReload={() => undefined} />
    </ReadingColumn>
  </Screen>
);

/** `not-found`: a board the account does not own: the settings page's not-found state, and no upload control. */
export const NotFound = () => (
  <Screen>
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
  </Screen>
);
