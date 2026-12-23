import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useState } from "react";
import { invalidateAssets, sizeText, uploadAsset, uploadName } from "@/entities/asset";
import { ApiFailure } from "@/shared/lib";

export const TYPES = ["image/png", "image/jpeg", "image/gif"];
export const MAX_BYTES = 10485760;

/** The kinds of a failed file's message (spec 379 AC-6 and flow.md's copy). */
export type FailureKind =
  | "type"
  | "size"
  | "413"
  | "415"
  | "invalid"
  | "library_full"
  | "busy"
  | "unavailable"
  | "not_found"
  | "unreachable"
  | "signed_out"
  | "other";

export interface UploadFailureEntry {
  id: number;
  file: string;
  kind: FailureKind;
  /** The backend's message, for `invalid` and `other`. */
  message: string;
  /** The size of a refused file, as text. */
  size: string;
  /** The names of the files after it that were not sent. */
  left: string[];
}

/** The file being sent: `sent` of `bytes`. */
export interface Sending {
  name: string;
  bytes: number;
  sent: number;
}

export interface UploadState {
  sending: Sending | null;
  /** The names of the files waiting. */
  waiting: { name: string; bytes: number }[];
  failures: UploadFailureEntry[];
  status: string;
}

const STOPS = new Set<FailureKind>(["library_full", "unavailable", "not_found", "signed_out"]);

function classify(e: unknown): { kind: FailureKind; message: string } {
  if (!(e instanceof ApiFailure)) return { kind: "other", message: String(e) };
  if (e.code === "unauthenticated") return { kind: "signed_out", message: e.message };
  if (e.status === 413) return { kind: "413", message: e.message };
  if (e.status === 415) return { kind: "415", message: e.message };
  if (e.code === "invalid") return { kind: "invalid", message: e.message };
  if (e.code === "library_full" || e.code === "busy" || e.code === "unavailable" || e.code === "not_found")
    return { kind: e.code, message: e.message };
  if (e.code === "unreachable" && e.status === 0) return { kind: "unreachable", message: e.message };
  return { kind: "other", message: e.message };
}

/** The upload queue of spec 379 AC-5 and AC-6: one file at a time, in the order chosen. */
export function useAssetUpload(board: string) {
  const client = useQueryClient();
  const [state, setState] = useState<UploadState>({ sending: null, waiting: [], failures: [], status: "" });
  const queue = useRef<File[]>([]);
  const running = useRef(false);
  const abort = useRef<AbortController | null>(null);
  const cancelled = useRef(false);
  const ids = useRef(0);
  const batch = useRef({ done: 0, total: 0 });

  const publishWaiting = () =>
    setState((s) => ({ ...s, waiting: queue.current.map((f) => ({ name: f.name, bytes: f.size })) }));
  const fail = (file: string, kind: FailureKind, message = "", size = "", left: string[] = []) =>
    setState((s) => ({
      ...s,
      failures: [...s.failures, { id: ids.current++, file, kind, message, size, left }],
    }));

  const run = useCallback(async () => {
    running.current = true;
    while (queue.current.length > 0) {
      const file = queue.current.shift() as File;
      publishWaiting();
      const ctl = new AbortController();
      abort.current = ctl;
      batch.current.done++;
      setState((s) => ({
        ...s,
        sending: { name: file.name, bytes: file.size, sent: 0 },
        status: `Uploading ${file.name}, ${batch.current.done} of ${batch.current.total}.`,
      }));
      try {
        await uploadAsset(board, uploadName(file.name), file, {
          signal: ctl.signal,
          onProgress: (sent, total) => {
            setState((s) => {
              if (!s.sending) return s;
              const all = sent >= total;
              return {
                ...s,
                sending: { ...s.sending, sent: Math.min(sent, s.sending.bytes) },
                status: all ? `Checking ${file.name}.` : s.status,
              };
            });
          },
        });
        void invalidateAssets(client, board);
        setState((s) => ({ ...s, status: `${uploadName(file.name)} was uploaded.` }));
      } catch (e) {
        if (cancelled.current) break;
        const { kind, message } = classify(e);
        const stop = STOPS.has(kind);
        const left = stop ? queue.current.map((f) => f.name) : [];
        fail(file.name, kind, message, "", left);
        if (stop) {
          queue.current = [];
          setState((s) => ({ ...s, status: "" }));
          break;
        }
      }
    }
    running.current = false;
    abort.current = null;
    batch.current = { done: 0, total: 0 };
    setState((s) => ({ ...s, sending: null, waiting: [] }));
    if (cancelled.current) cancelled.current = false;
  }, [board, client]);

  const add = useCallback(
    (files: File[]) => {
      const accepted: File[] = [];
      for (const f of files) {
        if (!TYPES.includes(f.type)) fail(f.name, "type");
        else if (f.size > MAX_BYTES) fail(f.name, "size", "", sizeText(f.size));
        else accepted.push(f);
      }
      if (accepted.length === 0) return;
      queue.current.push(...accepted);
      batch.current.total += accepted.length;
      publishWaiting();
      if (!running.current) void run();
    },
    [run],
  );

  const cancel = useCallback(() => {
    const n = queue.current.length + (running.current ? 1 : 0);
    cancelled.current = true;
    queue.current = [];
    abort.current?.abort();
    setState((s) => ({
      ...s,
      waiting: [],
      status: `Upload cancelled. ${n} ${n === 1 ? "file was" : "files were"} not uploaded.`,
    }));
  }, []);

  const dismiss = useCallback(
    (id: number) => setState((s) => ({ ...s, failures: s.failures.filter((f) => f.id !== id) })),
    [],
  );

  const announce = useCallback((status: string) => setState((s) => ({ ...s, status })), []);

  return { state, add, cancel, dismiss, announce };
}

export type AssetUpload = ReturnType<typeof useAssetUpload>;
