import { useEffect } from "react";
import { useBoards } from "@/entities/board";
import { type BoardsState, BoardsView } from "./BoardsView";

/** `/boards`: the boards the backend knows (spec 230 AC-5). */
export function BoardsPage() {
  const query = useBoards();
  useEffect(() => {
    document.title = "Boards · panelator";
  }, []);
  let view: BoardsState;
  if (query.data) {
    view =
      query.data.boards.length === 0
        ? { state: "empty" }
        : {
            state: "list",
            boards: query.data.boards,
            ...(query.isRefetchError ? { refreshError: query.error?.message } : {}),
          };
  } else if (query.isError)
    view = {
      state: "failed",
      message: `${(query.error as { code?: string }).code ?? "error"}: ${query.error.message}`,
    };
  else view = { state: "loading" };
  return <BoardsView view={view} onReload={() => void query.refetch()} />;
}
