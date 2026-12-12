import { useQuery } from "@tanstack/react-query";
import type { AppliedScreen, Board, BoardList } from "@/shared/api";
import { apiRequest } from "@/shared/lib";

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
