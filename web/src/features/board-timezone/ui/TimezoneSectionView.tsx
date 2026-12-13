import type { Ref } from "react";
import type { Problem, TimezoneZone } from "@/shared/api";
import { ApiFailure } from "@/shared/lib";
import { Button, Fact, FactList, Message, SectionHeading } from "@/shared/ui";
import { formatOffset, localTime } from "../model";
import { TimezoneHint } from "./TimezoneHint";
import { type PickerFailure, ZonePicker } from "./ZonePicker";

/** What the two reads of the section (spec 248 AC-1) came to. */
export type TimezoneReads =
  | { state: "loading" }
  | { state: "failed"; what: "zones" | "timezone"; message: string; onReload: () => void }
  | { state: "ready"; timezone: string; zones: readonly TimezoneZone[] };

export interface TimezoneViewProps {
  board: { name: string; connected: boolean };
  reads: TimezoneReads;
  /** The browser's clock, `Date.now()`, as of the last minute. */
  now: number;
  /** The browser's zone, when the zone list holds it. */
  browser: TimezoneZone | undefined;
  /** The zone chosen when it is not the board's timezone. */
  chosen: string | undefined;
  saving: boolean;
  failure?: Error | undefined;
  notice?: { sent: boolean; zone: string } | undefined;
  onChoose: (name: string) => void;
  onSave: () => void;
  onUse: () => void;
  onCancel: () => void;
  onReloadZones: () => void;
  noticeRef?: Ref<HTMLDivElement>;
  inputRef?: Ref<HTMLInputElement>;
  /** Stories: the picker's opening state. */
  initial?: { text?: string; open?: boolean; typed?: boolean; focused?: boolean };
}

const trimEnd = (text: string) => text.replace(/[.\s]+$/, "");

/** The failure of a save as the picker shows it (AC-6). */
export function pickerFailure(error: Error, onReloadZones: () => void): PickerFailure {
  const code = error instanceof ApiFailure ? error.code : "";
  if (code === "unauthenticated") return { content: null, signedOut: true };
  if (code === "invalid") {
    const problems: Problem[] = (error as ApiFailure).error.problems ?? [];
    const problem = problems.find((p) => p.pointer === "/timezone")?.message ?? error.message;
    return {
      content: `Not saved: ${trimEnd(problem)}. The list of zones may be out of date.`,
      onReload: onReloadZones,
    };
  }
  return {
    content: (
      <>
        Not saved: {trimEnd(error.message)}. Press <span className="font-semibold">Save timezone</span> to try again.
      </>
    ),
  };
}

function Facts({ name, zone, now }: { name: string; zone: TimezoneZone | undefined; now: number }) {
  return (
    <FactList>
      <Fact term="Board's timezone">
        <span className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="font-semibold">{name}</span>
          {zone === undefined ? (
            <span className="text-warn">not in this backend's list</span>
          ) : (
            // `UTC` is its own offset: it is written once.
            formatOffset(zone.utc_offset_s) !== name && (
              <span className="text-muted tabular-nums">{formatOffset(zone.utc_offset_s)}</span>
            )
          )}
        </span>
      </Fact>
      {zone && (
        <Fact term="Its clock shows now">
          <span className="tabular-nums">{localTime(now, zone.utc_offset_s)}</span>
        </Fact>
      )}
    </FactList>
  );
}

/** The `Timezone` section of a board's settings in its states (spec 248 AC-1 to AC-6, section 7). */
export function TimezoneSectionView(props: TimezoneViewProps) {
  const { board, reads, now, browser, chosen, saving, failure, notice } = props;
  if (reads.state === "loading")
    return (
      <section aria-labelledby="timezone-heading" aria-busy="true" className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <SectionHeading id="timezone-heading">Timezone</SectionHeading>
          <div className="flex flex-col gap-3 border-y-(length:--line) border-border py-3">
            <span className="h-6 w-[240px] max-w-full rounded-sm bg-raised" />
            <span className="h-6 w-[200px] max-w-full rounded-sm bg-raised" />
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <span className="h-4 w-[96px] rounded-sm bg-raised" />
          <span className="h-tap w-full rounded-sm bg-raised" />
        </div>
        <span className="h-tap w-full rounded-sm bg-raised tablet:w-[168px]" />
      </section>
    );
  if (reads.state === "failed")
    return (
      <section aria-labelledby="timezone-heading" className="flex flex-col gap-4">
        <SectionHeading id="timezone-heading">Timezone</SectionHeading>
        <Message
          tone="danger"
          role="alert"
          title={
            reads.what === "zones"
              ? "The list of timezones could not be loaded"
              : "This board's timezone could not be loaded"
          }
        >
          <p>The board's timezone is kept as it is. Check that the backend is running, then load it again.</p>
          <div className="flex flex-col gap-1">
            <p className="text-sm text-muted">What the app was told</p>
            <p className="rounded-sm border-(length:--line) border-border bg-bg p-3 font-mono text-sm wrap-anywhere">
              {reads.message}
            </p>
          </div>
          <div className="flex flex-col pt-1 tablet:flex-row">
            <Button variant="primary" onClick={reads.onReload}>
              Load again
            </Button>
          </div>
        </Message>
      </section>
    );

  const { timezone, zones } = reads;
  const current = zones.find((z) => z.name === timezone);
  const chosenZone = chosen === undefined ? undefined : zones.find((z) => z.name === chosen);
  const differs = chosenZone !== undefined && chosenZone.name !== timezone;
  const showHint = timezone === "UTC" && browser !== undefined && browser.name !== "UTC";
  return (
    <section aria-labelledby="timezone-heading" className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <SectionHeading id="timezone-heading">Timezone</SectionHeading>
        <Facts name={timezone} zone={current} now={now} />
        {current === undefined && (
          <p className="text-muted">
            The tz database this backend uses has no zone of that name. Choose one below to set the board's clock.
          </p>
        )}
        {!board.connected && (
          <p className="text-muted">This board is offline now, so it takes a new timezone when it next connects.</p>
        )}
      </div>

      {showHint && <TimezoneHint zone={browser} now={now} saving={saving} onUse={props.onUse} />}

      <ZonePicker
        zones={zones}
        browser={browser}
        value={chosen ?? timezone}
        chosen={differs ? chosenZone : undefined}
        now={now}
        onChoose={props.onChoose}
        failure={failure && pickerFailure(failure, props.onReloadZones)}
        {...(props.initial ? { initial: props.initial } : {})}
        {...(props.inputRef ? { inputRef: props.inputRef } : {})}
      />

      <div className="flex flex-col gap-3 tablet:flex-row">
        <Button variant="primary" disabled={!differs || saving} onClick={props.onSave}>
          {saving ? "Saving…" : "Save timezone"}
        </Button>
        {differs && (
          <Button variant="secondary" disabled={saving} onClick={props.onCancel}>
            Cancel
          </Button>
        )}
      </div>

      {notice && (
        <div ref={props.noticeRef} tabIndex={-1} className="rounded-md">
          {notice.sent ? (
            <Message tone="ok" title="Timezone saved">
              <p>
                {board.name} was sent the time and its new zone. Its clock now shows {notice.zone} time.
              </p>
            </Message>
          ) : (
            <Message tone="info" title="Timezone saved">
              <p>
                {board.name} is offline now, so it takes {notice.zone} when it next connects.
              </p>
            </Message>
          )}
        </div>
      )}
    </section>
  );
}
