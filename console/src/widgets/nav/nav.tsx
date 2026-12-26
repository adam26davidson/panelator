import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useConsole } from "../../app/ConsoleProvider.tsx";
import { Icon } from "../../shared/ui/Icon.tsx";

export type ScreenName =
  | "home"
  | "questions"
  | "history"
  | "actions"
  | "agents"
  | "parameters"
  | "hardware"
  | "recovery";

export const SCREENS: { id: ScreenName; label: string; short: string; to: string }[] = [
  { id: "home", label: "Home", short: "Home", to: "/" },
  { id: "questions", label: "Questions", short: "Questions", to: "/questions" },
  { id: "history", label: "History", short: "History", to: "/history" },
  { id: "actions", label: "Actions", short: "Actions", to: "/actions" },
  { id: "agents", label: "Agents", short: "Agents", to: "/agents" },
  { id: "parameters", label: "Parameters", short: "Params", to: "/parameters" },
  { id: "hardware", label: "Hardware", short: "Hardware", to: "/hardware" },
  { id: "recovery", label: "Recovery", short: "Recovery", to: "/recovery" },
];

/** Below 720px the first four are tabs and the rest sit under More (spec 446 flow.md, "Navigation"). */
const TABS = SCREENS.slice(0, 4);
const UNDER_MORE = SCREENS.slice(4);

const ICON: Record<ScreenName, (s?: number) => ReactNode> = {
  home: Icon.home,
  questions: Icon.question,
  history: Icon.chart,
  actions: Icon.list,
  agents: Icon.bot,
  parameters: Icon.sliders,
  hardware: Icon.chip,
  recovery: Icon.history,
};

function useOpenQuestions(): number {
  const { view } = useConsole();
  return view.status === "ready" ? view.snapshot.questions.filter((q) => q.status !== "answered").length : 0;
}

/** The side rail from 720px: the eight screens, the open-question count, and at its foot the login and Sign out. */
export function Rail({ login }: { login: string }) {
  const { logout } = useConsole();
  const navigate = useNavigate();
  const open = useOpenQuestions();
  return (
    <nav className="c-rail" aria-label="Console">
      <div className="c-rail-inner">
        <div className="c-brand">
          panelator<span>maintainer console</span>
        </div>
        {SCREENS.map((s) => (
          <Link
            key={s.id}
            className="c-nav"
            to={s.to}
            activeOptions={{ exact: true }}
            activeProps={{ "aria-current": "page" }}
          >
            {s.label}
            {s.id === "questions" && open > 0 ? <span className="c-count">{open}</span> : null}
          </Link>
        ))}
        <div className="c-rail-foot">
          <span className="c-muted">Signed in as</span>
          <span className="c-strong">@{login}</span>
          <button
            type="button"
            className="c-btn"
            style={{ alignSelf: "flex-start" }}
            onClick={() => void logout(() => void navigate({ to: "/" }))}
          >
            Sign out
          </button>
        </div>
      </div>
    </nav>
  );
}

/** The bottom tab bar below 720px: four tabs and More, whose sheet holds the other four; the open-question count stays on Questions. */
export function TabBar() {
  const open = useOpenQuestions();
  const path = useRouterState({ select: (r) => r.location.pathname });
  const [sheet, setSheet] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLElement>(null);
  const here = UNDER_MORE.find((s) => s.to === path);
  useEffect(() => setSheet(false), [path]);
  useEffect(() => {
    if (!sheet) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSheet(false);
        more.current?.focus();
      }
    };
    const press = (e: Event) => {
      if (bar.current && !bar.current.contains(e.target as Node)) setSheet(false);
    };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", press);
    return () => {
      document.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", press);
    };
  }, [sheet]);
  return (
    <nav className="c-tabs" aria-label="Console tabs" ref={bar}>
      {TABS.map((s) => (
        <Link
          key={s.id}
          className="c-tab"
          to={s.to}
          activeOptions={{ exact: true }}
          activeProps={{ "aria-current": "page" }}
        >
          <span className="c-tab-icon">
            {ICON[s.id](22)}
            {s.id === "questions" && open > 0 ? <span className="c-count">{open}</span> : null}
          </span>
          {s.short}
        </Link>
      ))}
      <button
        type="button"
        ref={more}
        className={`c-tab hw-more${here ? " current" : ""}`}
        aria-expanded={sheet}
        aria-controls="hw-more-sheet"
        aria-label={here ? `More: ${here.label}, current screen` : "More screens"}
        onClick={() => setSheet(!sheet)}
      >
        <span className="c-tab-icon">{Icon.more(22)}</span>
        More
      </button>
      {sheet ? (
        <div className="hw-sheet" id="hw-more-sheet">
          {UNDER_MORE.map((s) => (
            <Link
              key={s.id}
              to={s.to}
              activeOptions={{ exact: true }}
              activeProps={{ "aria-current": "page" }}
              onClick={() => setSheet(false)}
            >
              {ICON[s.id](22)}
              {s.label}
            </Link>
          ))}
        </div>
      ) : null}
    </nav>
  );
}
