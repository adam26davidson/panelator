import { useId, useRef } from "react";
import { sizeText } from "@/entities/asset";
import { Button, Dot, Message, SignedOutMessage, Track } from "@/shared/ui";
import type { AssetUpload, UploadFailureEntry } from "../model/useAssetUpload";
import { TYPES } from "../model/useAssetUpload";

export const UPLOAD_HINT = "PNG, JPEG or GIF, up to 10 MB each.";

/** `Upload images` (AC-5): a button that opens the browser's file chooser, and the rule beside it. */
export function UploadControl({
  upload,
  variant,
  disabled,
}: {
  upload: AssetUpload;
  variant: "primary" | "secondary";
  disabled?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const hint = useId();
  return (
    <div className="flex flex-col gap-2 tablet:flex-row tablet:items-center tablet:gap-4">
      <input
        ref={input}
        type="file"
        hidden
        tabIndex={-1}
        multiple
        accept={TYPES.join(",")}
        onChange={(e) => {
          upload.add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      <Button variant={variant} disabled={disabled} aria-describedby={hint} onClick={() => input.current?.click()}>
        Upload images
      </Button>
      <p id={hint} className="text-sm text-muted">
        {UPLOAD_HINT}
      </p>
    </div>
  );
}

function Body({ f }: { f: UploadFailureEntry }) {
  const left =
    f.left.length > 0 ? (
      <p>
        {f.left.length} {f.left.length === 1 ? "file" : "files"} after it {f.left.length === 1 ? "was" : "were"} not
        sent: {f.left.join(", ")}.
      </p>
    ) : null;
  switch (f.kind) {
    case "type":
      return <p>It is not a PNG, JPEG or GIF, so it was not sent.</p>;
    case "size":
      return <p>It is {f.size}. An image can be at most 10 MB, so it was not sent.</p>;
    case "413":
      return <p>It is over 10 MB. An image can be at most 10 MB.</p>;
    case "415":
      return <p>It is not a PNG, JPEG or GIF.</p>;
    case "invalid":
      return (
        <>
          <p>The server refused it:</p>
          <p className="font-mono wrap-anywhere">{f.message}</p>
        </>
      );
    case "library_full":
      return (
        <>
          <p>The board's library is full. Delete an image first, then upload again.</p>
          {left}
        </>
      );
    case "busy":
      return <p>The server is busy. Try again in a moment.</p>;
    case "unavailable":
      return (
        <>
          <p>This server stores no images.</p>
          {left}
        </>
      );
    case "not_found":
      return (
        <>
          <p>This board is no longer in your account.</p>
          {left}
        </>
      );
    case "unreachable":
      return <p>The upload did not reach the server. Check your connection, then try again.</p>;
    case "signed_out":
      return (
        <>
          <SignedOutMessage />
          {left}
        </>
      );
    default:
      return <p className="wrap-anywhere">{f.message}</p>;
  }
}

/** The queue, the status line and the failed files' messages (AC-5, AC-6). */
export function UploadActivity({ upload, onSurface }: { upload: AssetUpload; onSurface?: boolean }) {
  const { sending, waiting, failures, status } = upload.state;
  const count = (sending ? 1 : 0) + waiting.length;
  return (
    <div className="flex flex-col gap-3">
      {sending && (
        <section
          aria-label="Uploading"
          className={`flex flex-col gap-3 rounded-md border-(length:--line) border-border p-4 ${onSurface ? "bg-bg" : "bg-surface"}`}
        >
          <ul className="m-[0px] flex list-none flex-col gap-3 p-[0px]">
            {[
              { name: sending.name, bytes: sending.bytes, sent: sending.sent as number | undefined },
              ...waiting.map((w) => ({ name: w.name, bytes: w.bytes, sent: undefined as number | undefined })),
            ].map((f) => {
              const now = f.sent !== undefined;
              const checking = f.sent === f.bytes;
              const text = checking
                ? `All ${sizeText(f.bytes)} sent. Checking the image…`
                : `${sizeText(f.sent ?? 0)} of ${sizeText(f.bytes)} sent`;
              return (
                <li key={`${f.name}-${f.bytes}-${now}`} className="flex flex-col gap-1">
                  <p className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="font-mono font-semibold wrap-anywhere">{f.name}</span>
                    {!now && <span className="text-sm text-muted">Waiting · {sizeText(f.bytes)}</span>}
                  </p>
                  {now && (
                    <>
                      <Track
                        part={(f.sent ?? 0) / f.bytes}
                        tone={checking ? "ok" : "accent"}
                        role="progressbar"
                        aria-label={`Uploading ${f.name}`}
                        aria-valuemin={0}
                        aria-valuemax={f.bytes}
                        aria-valuenow={f.sent ?? 0}
                        aria-valuetext={text}
                      />
                      <p className="flex justify-between gap-4 text-sm tabular-nums">
                        <span>{text}</span>
                        <span className="text-muted">{Math.round(((f.sent ?? 0) / f.bytes) * 100)}%</span>
                      </p>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col tablet:flex-row">
            <Button variant="secondary" onClick={upload.cancel}>
              {count > 1 ? `Cancel ${count} uploads` : "Cancel upload"}
            </Button>
          </div>
        </section>
      )}
      <p role="status" className={status ? "flex items-center gap-2" : "sr-only"}>
        {status && <Dot look="ok" />}
        <span>{status}</span>
      </p>
      {failures.map((f) => (
        <Message
          key={f.id}
          tone="danger"
          title={`${f.file} was not uploaded`}
          role="alert"
          onDismiss={() => upload.dismiss(f.id)}
        >
          <Body f={f} />
        </Message>
      ))}
    </div>
  );
}
