import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect } from "react";
import { useBoard } from "@/entities/board";
import { Guarded } from "@/entities/session";
import { TimezoneSection } from "@/features/board-timezone";
import { FactoryResetSection } from "@/features/factory-reset";
import { ApiFailure } from "@/shared/lib";
import { BoardSettingsView, type SettingsState } from "./BoardSettingsView";

const HEADING = {
  eyebrow: "Board settings",
  title: "Board settings",
  lead: "This board's details and settings.",
};

const isGone = (e: unknown) => e instanceof ApiFailure && (e.code === "not_found" || e.code === "bad_request");

function Settings() {
  const { board: id } = useParams({ strict: false }) as { board: string };
  const query = useBoard(id);
  const navigate = useNavigate();
  const board = query.data;
  const gone = !board && isGone(query.error);
  useEffect(() => {
    document.title = board
      ? `${board.name} settings · panelator`
      : gone
        ? "Not found · panelator"
        : "Board settings · panelator";
  }, [board, gone]);
  let view: SettingsState;
  if (board)
    view = {
      state: "ready",
      board,
      ...(query.isRefetchError ? { refreshError: query.error?.message ?? "" } : {}),
      timezone: <TimezoneSection board={board} />,
      reset: (
        <FactoryResetSection
          board={board}
          onDone={(outcome) => void navigate({ to: "/boards", search: { reset: outcome, name: board.name } as never })}
        />
      ),
    };
  else if (gone) view = { state: "not-found" };
  else if (query.isError)
    view = {
      state: "failed",
      message: `${(query.error as { code?: string }).code ?? "error"}: ${query.error.message}`,
    };
  else view = { state: "loading" };
  return <BoardSettingsView view={view} onReload={() => void query.refetch()} />;
}

/** `/boards/<id>/settings`: a board's facts and settings (spec 241 AC-10). */
export function BoardSettingsPage() {
  return (
    <Guarded
      heading={HEADING}
      failed={(message, reload) => <BoardSettingsView view={{ state: "failed", message }} onReload={reload} />}
    >
      <Settings />
    </Guarded>
  );
}
