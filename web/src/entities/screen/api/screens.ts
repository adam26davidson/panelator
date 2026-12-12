import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ApplyRequest, ApplyResult, Screen, ScreenList, ScreenWrite } from "@/shared/api";
import { apiRequest } from "@/shared/lib";

const base = (board: string) => `/api/v0/boards/${encodeURIComponent(board)}/screens`;

/** `GET …/screens`. */
export function useScreens(board: string) {
  return useQuery({
    queryKey: ["screens", board],
    retry: false,
    queryFn: () => apiRequest<ScreenList>("GET", base(board)),
  });
}

/** `GET …/screens/<id>`; asked only for an id. */
export function useScreen(board: string, id: string | null) {
  return useQuery({
    queryKey: ["screen", board, id],
    queryFn: () => apiRequest<Screen>("GET", `${base(board)}/${encodeURIComponent(id as string)}`),
    enabled: id !== null,
    staleTime: 10_000,
  });
}

function remember(client: QueryClient, board: string, screen: Screen) {
  client.setQueryData(["screen", board, screen.id], screen);
  client.setQueryData<ScreenList>(["screens", board], (list) => {
    if (!list) return list;
    const summary = {
      id: screen.id,
      name: screen.name,
      revision: screen.revision,
      updated_at: screen.updated_at,
      applied: list.screens.find((s) => s.id === screen.id)?.applied ?? false,
    };
    const rest = list.screens.filter((s) => s.id !== screen.id);
    return { screens: [...rest, summary].sort((a, b) => a.name.localeCompare(b.name)) };
  });
}

/** Creates (POST, no id) or updates (PUT, with the revision in the body) a screen; the cached screen and list follow. */
export function useSaveScreen(board: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, write }: { id: string | null; write: ScreenWrite }) =>
      id === null
        ? apiRequest<Screen>("POST", base(board), write)
        : apiRequest<Screen>("PUT", `${base(board)}/${encodeURIComponent(id)}`, write),
    onSuccess: (screen) => remember(client, board, screen),
  });
}

/** `POST …/screens/<id>/apply`; afterwards the board and its applied screen are read again. */
export function useApplyScreen(board: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, request }: { id: string; request: ApplyRequest }) =>
      apiRequest<ApplyResult>("POST", `${base(board)}/${encodeURIComponent(id)}/apply`, request),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ["board", board] }),
        client.invalidateQueries({ queryKey: ["boards"] }),
        client.invalidateQueries({ queryKey: ["screens", board] }),
        client.invalidateQueries({ queryKey: ["applied", board] }),
      ]);
    },
  });
}
