import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useBoardTimezone, useSetTimezone, useTimezones } from "@/entities/board";
import type { Board } from "@/shared/api";
import { ApiFailure } from "@/shared/lib";
import { browserZoneIn, msToNextMinute } from "../model";
import { TimezoneSectionView } from "./TimezoneSectionView";

/** The browser's clock, again on each minute of it (spec 248 AC-2). */
function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setNow(Date.now());
      timer = setTimeout(tick, msToNextMinute(Date.now()));
    };
    timer = setTimeout(tick, msToNextMinute(Date.now()));
    return () => clearTimeout(timer);
  }, []);
  return now;
}

/**
 * The `Timezone` section of a board's settings (spec 248): the board's timezone and its clock, the browser's zone
 * offered while the board is on `UTC`, a picker of the backend's zones, and saving it.
 */
export function TimezoneSection({ board }: { board: Pick<Board, "id" | "name" | "connected"> }) {
  const client = useQueryClient();
  const timezone = useBoardTimezone(board.id);
  const zones = useTimezones();
  const set = useSetTimezone();
  const now = useMinuteClock();
  // The zone chosen in the picker; `undefined` while it is the board's own.
  const [chosen, setChosen] = useState<string>();
  const [failure, setFailure] = useState<Error>();
  const [notice, setNotice] = useState<{ sent: boolean; zone: string }>();
  const noticeRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (notice) noticeRef.current?.focus();
  }, [notice]);

  const current = timezone.data?.timezone;
  const list = zones.data?.zones;
  const browser = list ? browserZoneIn(list) : undefined;

  const save = async (name: string, fromHint: boolean) => {
    setFailure(undefined);
    setNotice(undefined);
    try {
      const result = await set.run(board.id, name);
      if (!result) return;
      setChosen(undefined);
      setNotice({ sent: result.sent, zone: result.timezone });
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "not_found") {
        // The board left the account: the page's board read, made again with no cached board, shows not-found.
        void client.resetQueries({ queryKey: ["board", board.id] });
        return;
      }
      if (fromHint) setChosen(name);
      setFailure(error instanceof Error ? error : new Error(String(error)));
    }
  };

  let reads: Parameters<typeof TimezoneSectionView>[0]["reads"];
  if (timezone.isError)
    reads = {
      state: "failed",
      what: "timezone",
      message: `${(timezone.error as { code?: string }).code ?? "error"}: ${timezone.error.message}`,
      onReload: () => {
        void timezone.refetch();
        if (zones.isError) void zones.refetch();
      },
    };
  else if (zones.isError)
    reads = {
      state: "failed",
      what: "zones",
      message: `${(zones.error as { code?: string }).code ?? "error"}: ${zones.error.message}`,
      onReload: () => void zones.refetch(),
    };
  else if (current === undefined || list === undefined) reads = { state: "loading" };
  else reads = { state: "ready", timezone: current, zones: list };

  return (
    <TimezoneSectionView
      board={board}
      reads={reads}
      now={now}
      browser={browser}
      chosen={chosen === current ? undefined : chosen}
      saving={set.pending}
      failure={failure}
      notice={notice}
      noticeRef={noticeRef}
      inputRef={inputRef}
      onChoose={(name) => {
        setChosen(name);
        setNotice(undefined);
        setFailure(undefined);
      }}
      onSave={() => chosen !== undefined && void save(chosen, false)}
      onUse={() => browser && void save(browser.name, true)}
      onCancel={() => {
        setChosen(undefined);
        setFailure(undefined);
        inputRef.current?.focus();
      }}
      onReloadZones={() => void zones.refetch()}
    />
  );
}
