import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { useBoardErrorCounts, useBoards } from "@/entities/board";
import { Guarded } from "@/entities/session";
import { type BoardsNotice, type BoardsState, BoardsView } from "./BoardsView";

const HEADING = {
  eyebrow: "Your panels",
  title: "Boards",
  lead: "The boards in this account. Open one to lay out its screen, or its settings to see its details or reset it.",
};

type Search = { claimed?: string; reset?: "sent" | "offline" | "gone"; name?: string };

function Boards() {
  const query = useBoards();
  const stopped = useBoardErrorCounts(query.data?.boards.map((b) => b.id) ?? []);
  const search = useSearch({ strict: false }) as Search;
  const navigate = useNavigate();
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
            stopped,
            ...(query.isRefetchError ? { refreshError: query.error?.message } : {}),
          };
  } else if (query.isError)
    view = {
      state: "failed",
      message: `${(query.error as { code?: string }).code ?? "error"}: ${query.error.message}`,
    };
  else view = { state: "loading" };

  // A claimed id that is not listed shows no notice.
  const claimed = search.claimed ? query.data?.boards.find((b) => b.id === search.claimed) : undefined;
  const notice: BoardsNotice | undefined = claimed
    ? { kind: "claimed", board: claimed }
    : search.reset
      ? { kind: "reset", result: search.reset, name: search.name ?? "The board" }
      : undefined;
  const dismiss = () => {
    void navigate({ to: "/boards", search: {} as never, replace: true }).then(() =>
      document.getElementById("boards-heading")?.focus(),
    );
  };
  return <BoardsView view={view} notice={notice} onDismiss={dismiss} onReload={() => void query.refetch()} />;
}

/** `/boards`: the boards of the account (spec 230 AC-5 as amended by spec 241 AC-9). */
export function BoardsPage() {
  return (
    <Guarded heading={HEADING}>
      <Boards />
    </Guarded>
  );
}
