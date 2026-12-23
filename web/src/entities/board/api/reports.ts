import { useQueries } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { BoardReports } from "@/shared/api";
import { ApiFailure, apiRequest } from "@/shared/lib";
import { applyLiveEvent } from "../model/reports";

const POLL_MS = 15_000;
const SILENT_MS = 5_000;
const FIRST_WAIT_MS = 1_000;
const MAX_WAIT_MS = 30_000;

export type BoardReportsState = {
  reports: BoardReports | undefined;
  following: boolean;
  failure: { code: string; message: string } | null;
};

type Source = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  close(): void;
};

const reportsPath = (board: string) => `/api/v0/boards/${encodeURIComponent(board)}/reports`;

/**
 * Follows `GET /api/v0/boards/<id>/live` and, while it cannot be followed, reads `…/reports` every 15 seconds
 * (spec 382 AC-2, AC-3). One stream at most; closed while the document is hidden and on unmount.
 */
export function useBoardReports(board: string): BoardReportsState & { refresh: () => void } {
  const [reports, setReports] = useState<BoardReports | undefined>(undefined);
  const [following, setFollowing] = useState(true);
  const [failure, setFailure] = useState<BoardReportsState["failure"]>(null);
  const readNow = useRef<() => void>(() => {});

  useEffect(() => {
    let disposed = false;
    let source: Source | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let silent: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    let wait = FIRST_WAIT_MS;
    let delivered = false;
    let seq = 0;
    let follow = true;
    setReports(undefined);
    setFollowing(true);
    setFailure(null);

    const visible = () => document.visibilityState !== "hidden";
    const setFollow = (value: boolean) => {
      follow = value;
      setFollowing(value);
    };
    const closeStream = () => {
      clearTimeout(silent);
      silent = undefined;
      if (source) {
        source.onmessage = null;
        source.onerror = null;
        source.close();
        source = null;
      }
    };
    const stopPoll = () => {
      clearInterval(poll);
      poll = undefined;
    };
    const read = () => {
      const sent = seq;
      apiRequest<BoardReports>("GET", reportsPath(board)).then(
        (answer) => {
          if (disposed) return;
          if (seq === sent) setReports(answer);
          setFailure(null);
        },
        (error: unknown) => {
          if (disposed) return;
          setFailure(
            error instanceof ApiFailure
              ? { code: error.code, message: error.message }
              : { code: "error", message: error instanceof Error ? error.message : String(error) },
          );
        },
      );
    };
    readNow.current = () => {
      if (!disposed && !follow && visible()) read();
    };
    const startPoll = () => {
      if (poll !== undefined || !visible()) return;
      read();
      poll = setInterval(read, POLL_MS);
    };
    const fail = () => {
      const hadEvent = delivered;
      closeStream();
      let delay = FIRST_WAIT_MS;
      if (!hadEvent) {
        setFollow(false);
        startPoll();
        delay = wait;
        wait = Math.min(wait * 2, MAX_WAIT_MS);
      }
      clearTimeout(retry);
      retry = setTimeout(open, delay);
    };
    function open() {
      clearTimeout(retry);
      retry = undefined;
      if (disposed || source || !visible()) return;
      const Ctor = (globalThis as { EventSource?: new (url: string) => Source }).EventSource;
      delivered = false;
      if (!Ctor) {
        fail();
        return;
      }
      let next: Source;
      try {
        next = new Ctor(`/api/v0/boards/${encodeURIComponent(board)}/live`);
      } catch {
        fail();
        return;
      }
      source = next;
      next.onmessage = (event) => {
        clearTimeout(silent);
        silent = undefined;
        seq += 1;
        delivered = true;
        wait = FIRST_WAIT_MS;
        setFollow(true);
        stopPoll();
        setFailure(null);
        const data = typeof event.data === "string" ? event.data : "";
        setReports((held) => applyLiveEvent(held, data));
      };
      next.onerror = fail;
      silent = setTimeout(() => {
        if (!delivered) fail();
      }, SILENT_MS);
    }
    const onVisibility = () => {
      if (disposed) return;
      if (visible()) {
        open();
        if (!follow) startPoll();
      } else {
        closeStream();
        clearTimeout(retry);
        retry = undefined;
        stopPoll();
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    open();
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisibility);
      closeStream();
      clearTimeout(retry);
      stopPoll();
      readNow.current = () => {};
    };
  }, [board]);

  const refresh = useCallback(() => readNow.current(), []);
  return { reports, following, failure, refresh };
}

/** The number of errors of each listed board, from its reports route; a read not answered or failed has no entry (AC-14). */
export function useBoardErrorCounts(ids: string[]): Record<string, number> {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ["reports", id],
      retry: false,
      queryFn: () => apiRequest<BoardReports>("GET", reportsPath(id)),
      refetchInterval: POLL_MS,
    })),
    combine: (results) => {
      const counts: Record<string, number> = {};
      results.forEach((result, i) => {
        const id = ids[i];
        if (id !== undefined && result.data) counts[id] = result.data.errors.length;
      });
      return counts;
    },
  });
}
