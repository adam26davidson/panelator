import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AppliedScreen, Board, BoardList, ClaimRequest, FactoryResetResult } from "@/shared/api";
import { apiRequest, useSingleFlight } from "@/shared/lib";

const REFRESH_MS = 15_000;

/** `GET /api/v0/boards`, fetched again every 15 seconds while it is used (spec 230 AC-5). */
export function useBoards() {
  return useQuery({
    queryKey: ["boards"],
    retry: false,
    queryFn: () => apiRequest<BoardList>("GET", "/api/v0/boards"),
    refetchInterval: REFRESH_MS,
  });
}

/** `GET /api/v0/boards/<id>`, fetched again every 15 seconds so its connection state stays current (AC-6). */
export function useBoard(id: string) {
  return useQuery({
    queryKey: ["board", id],
    retry: false,
    queryFn: () => apiRequest<Board>("GET", `/api/v0/boards/${encodeURIComponent(id)}`),
    refetchInterval: REFRESH_MS,
  });
}

/** `GET …/applied`; asked only when the board has an applied screen (the backend answers 404 otherwise). */
export function useApplied(id: string, has: boolean) {
  return useQuery({
    queryKey: ["applied", id],
    queryFn: () => apiRequest<AppliedScreen>("GET", `/api/v0/boards/${encodeURIComponent(id)}/applied`),
    enabled: has,
  });
}

/** `POST /api/v0/boards/claim` (spec 241 AC-8); on 201 the board joins the list's cache. One call per press. */
export function useClaimBoard() {
  const client = useQueryClient();
  return useSingleFlight(async (request: ClaimRequest) => {
    const board = await apiRequest<Board>("POST", "/api/v0/boards/claim", request);
    client.setQueryData<BoardList>(["boards"], (old) =>
      old ? { boards: [...old.boards.filter((b) => b.id !== board.id), board] } : old,
    );
    client.setQueryData(["board", board.id], board);
    return board;
  });
}

/** Takes a board out of every cache: the list, the board, its screens, its applied screen, its timezone and its reports. */
function forget(client: QueryClient, id: string) {
  client.setQueryData<BoardList>(["boards"], (old) => (old ? { boards: old.boards.filter((b) => b.id !== id) } : old));
  for (const key of [
    ["board", id],
    ["screens", id],
    ["screen", id],
    ["applied", id],
    ["timezone", id],
    ["reports", id],
  ])
    client.removeQueries({ queryKey: key });
}

/**
 * `POST /api/v0/boards/<id>/factory-reset` (AC-12). On 200 the board is forgotten and its result returned; a
 * `not_found` is forgotten too, then rethrown for the caller to say the board is no longer in the account.
 */
export function useFactoryReset() {
  const client = useQueryClient();
  return useSingleFlight(async (id: string) => {
    try {
      const result = await apiRequest<FactoryResetResult>(
        "POST",
        `/api/v0/boards/${encodeURIComponent(id)}/factory-reset`,
      );
      forget(client, id);
      return result;
    } catch (error) {
      if ((error as { code?: string }).code === "not_found") forget(client, id);
      throw error;
    }
  });
}
