import type { TimezoneZone } from "@/shared/api";
import { Message, PixelButton } from "@/shared/ui";
import { formatOffset, localTime } from "../model";

/** The hint of a board still on `UTC` (spec 248 AC-3): it offers the browser's zone and saves it with one press. */
export function TimezoneHint({
  zone,
  now,
  saving,
  onUse,
}: {
  zone: TimezoneZone;
  now: number;
  saving: boolean;
  onUse: () => void;
}) {
  return (
    <Message tone="info" title="This board shows UTC">
      <p>
        Your browser is in <span className="font-semibold">{zone.name}</span>{" "}
        <span className="tabular-nums">({formatOffset(zone.utc_offset_s)})</span>, where it is{" "}
        <span className="tabular-nums">{localTime(now, zone.utc_offset_s)}</span> now. Set the board's clock to it?
      </p>
      <div className="flex flex-col pt-1 tablet:flex-row">
        <PixelButton variant="secondary" busy={saving} onClick={onUse}>
          {saving ? "Saving…" : `Use ${zone.name}`}
        </PixelButton>
      </div>
    </Message>
  );
}
