import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { invalidateAssets } from "@/entities/asset";
import { useApplyScreen, useDraftStore, useSaveScreen } from "@/entities/screen";
import type { ApplyResult, Problem, Screen } from "@/shared/api";
import { ApiFailure, apiRequest } from "@/shared/lib";

export type Message =
  | { kind: "sent"; at: string }
  | { kind: "offline" }
  | { kind: "invalid"; verb: "saved" | "applied"; problems: Problem[] }
  | { kind: "stale" }
  | { kind: "signed_out" }
  | { kind: "name_taken"; name: string }
  | { kind: "too_many" }
  | { kind: "payload_too_large" }
  | { kind: "unreachable"; message: string; verb: "saved" | "applied" }
  | { kind: "other"; message: string; verb: "saved" | "applied" };

type Verb = "saved" | "applied";

function describe(error: unknown, verb: Verb, name: string): Message {
  if (!(error instanceof ApiFailure)) return { kind: "other", message: String(error), verb };
  switch (error.code) {
    case "invalid":
      return { kind: "invalid", verb, problems: error.error.problems ?? [] };
    case "stale":
      return { kind: "stale" };
    case "unauthenticated":
      return { kind: "signed_out" };
    case "name_taken":
      return { kind: "name_taken", name };
    case "too_many":
      return { kind: "too_many" };
    case "payload_too_large":
      return { kind: "payload_too_large" };
    case "unreachable":
      return { kind: "unreachable", message: error.message, verb };
    default:
      return { kind: "other", message: error.message, verb };
  }
}

/**
 * Save and apply (spec 230 AC-17, AC-18). Apply is only ever sent by `apply()`, which a person's press calls; it saves
 * first when there are unsaved changes and stops there on a failure. A second call while one is in flight sends nothing.
 */
export function useSaveApply({
  board,
  boardName,
  unsaved,
  onCreated,
  onApplied,
  initial = null,
}: {
  board: string;
  boardName: string;
  unsaved: boolean;
  /** The id of a screen the first save created. */
  onCreated?: (id: string) => void;
  onApplied?: (result: ApplyResult) => void;
  /** A message to show at first (stories). */
  initial?: Message | null;
}) {
  const client = useQueryClient();
  const saveMutation = useSaveScreen(board);
  const applyMutation = useApplyScreen(board);
  const [busy, setBusy] = useState<"save" | "apply" | null>(null);
  const [message, setMessage] = useState<Message | null>(initial);
  const inFlight = useRef(false);
  const latest = useRef({ unsaved, onCreated, onApplied });
  latest.current = { unsaved, onCreated, onApplied };
  const edits = useDraftStore((s) => s.edits);

  // The next edit of the draft removes the message.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) first.current = false;
    else setMessage(null);
  }, [edits]);

  const doSave = useCallback(async (): Promise<Screen | null> => {
    const store = useDraftStore.getState();
    const draft = store.draft;
    if (!draft) return null;
    try {
      const screen = await saveMutation.mutateAsync({
        id: draft.screenId,
        write: {
          name: draft.name,
          config: draft.config,
          ...(draft.screenId === null ? {} : { revision: draft.revision }),
        },
      });
      useDraftStore.getState().saved(screen);
      if (draft.screenId === null) latest.current.onCreated?.(screen.id);
      return screen;
    } catch (error) {
      const m = describe(error, "saved", draft.name);
      if (m.kind === "invalid") useDraftStore.getState().setProblems(m.problems);
      setMessage(m);
      return null;
    }
  }, [saveMutation]);

  const save = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy("save");
    setMessage(null);
    try {
      await doSave();
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }, [doSave]);

  const apply = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy("apply");
    setMessage(null);
    try {
      if (latest.current.unsaved && !(await doSave())) return;
      const draft = useDraftStore.getState().draft;
      if (!draft || draft.screenId === null || draft.revision === null) return;
      try {
        const result = await applyMutation.mutateAsync({ id: draft.screenId, request: { revision: draft.revision } });
        useDraftStore.getState().setProblems([]);
        // The library marks the image on the screen now, and its budget counts it (spec 379 AC-2).
        void invalidateAssets(client, board);
        setMessage(result.pushed ? { kind: "sent", at: result.applied_at } : { kind: "offline" });
        latest.current.onApplied?.(result);
      } catch (error) {
        const m = describe(error, "applied", draft.name);
        if (m.kind === "invalid") useDraftStore.getState().setProblems(m.problems);
        setMessage(m);
      }
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }, [doSave, applyMutation]);

  /** Discards the draft after the person confirms and opens the saved screen in its place. */
  const loadSaved = useCallback(async () => {
    if (!window.confirm("Discard your changes and load the saved screen?")) return;
    const id = useDraftStore.getState().draft?.screenId;
    if (!id) return;
    try {
      const screen = await client.fetchQuery({
        queryKey: ["screen", board, id],
        queryFn: () =>
          apiRequest<Screen>("GET", `/api/v0/boards/${encodeURIComponent(board)}/screens/${encodeURIComponent(id)}`),
        staleTime: 0,
      });
      useDraftStore.getState().openSaved(screen);
      setMessage(null);
    } catch (error) {
      setMessage(describe(error, "saved", ""));
    }
  }, [client, board]);

  return { busy, message, save, apply, loadSaved, boardName };
}
