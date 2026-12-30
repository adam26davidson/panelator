import {
  type AnyRoute,
  type AnyRouter,
  createRootRoute,
  createRoute,
  createRouter,
  type ErrorComponentProps,
  Outlet,
  type RouterHistory,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { useSessionEnd } from "@/entities/session";
import { AccountPage } from "@/pages/account";
import { BoardAssetsPage } from "@/pages/board-assets";
import { BoardSettingsPage } from "@/pages/board-settings";
import { BoardsPage } from "@/pages/boards";
import { ClaimPage } from "@/pages/claim";
import { EditorPage } from "@/pages/editor";
import { ErrorPage } from "@/pages/error";
import { HomePage } from "@/pages/home";
import { LoginPage } from "@/pages/login";
import { LoginEmailPage } from "@/pages/login-email";
import { NotFoundPage } from "@/pages/not-found";
import { SimulatorPage } from "@/pages/simulator";
import { Frame, usePixelTheme } from "@/shared/ui";
import { AccountControl } from "@/widgets/account-control";

// Routers that have shown a screen after their first load: only then does focus move to the new screen's heading.
const navigated = new WeakSet<AnyRouter>();

function focusHeading() {
  document.querySelector<HTMLElement>("main h1")?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

// Only opt in after the route matches. Other pages retain their frame and do not read the theme preference.
function SettingsShell() {
  const pixel = usePixelTheme();
  return (
    <Frame accountControl={<AccountControl />} pixel={pixel}>
      <Outlet />
    </Frame>
  );
}

function Shell() {
  const settings = useRouterState({
    select: (state) => state.matches.some((match) => match.routeId === "/boards/$board/settings"),
  });
  const router = useRouter();
  const key = useRouterState({ select: (s) => s.resolvedLocation?.state.__TSR_key });
  const first = useRef(true);
  useSessionEnd();
  useEffect(() => {
    if (key === undefined) return;
    if (first.current) {
      first.current = false;
      return;
    }
    navigated.add(router);
    focusHeading();
  }, [key, router]);
  if (settings) return <SettingsShell />;
  return (
    <Frame accountControl={<AccountControl />}>
      <Outlet />
    </Frame>
  );
}

function RouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter();
  useEffect(() => {
    if (navigated.has(router)) focusHeading();
  }, [router]);
  return <ErrorPage error={error} onLeave={reset} />;
}

function makeRoot() {
  return createRootRoute({ component: Shell });
}

function makeHome(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/", component: HomePage });
}

function makeSimulator(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/simulator", component: SimulatorPage });
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v !== "" ? v : undefined);

function makeBoards(root: ReturnType<typeof makeRoot>) {
  return createRoute({
    getParentRoute: () => root,
    path: "/boards",
    component: BoardsPage,
    validateSearch: (search: Record<string, unknown>) => {
      const reset =
        search.reset === "sent" || search.reset === "offline" || search.reset === "gone" ? search.reset : undefined;
      return {
        ...(text(search.claimed) ? { claimed: text(search.claimed) as string } : {}),
        ...(reset ? { reset, ...(text(search.name) ? { name: text(search.name) as string } : {}) } : {}),
      };
    },
  });
}

function makeClaim(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/boards/claim", component: ClaimPage });
}

function makeSettings(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/boards/$board/settings", component: BoardSettingsPage });
}

function makeAssets(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/boards/$board/assets", component: BoardAssetsPage });
}

function makeAccount(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/account", component: AccountPage });
}

function makeLogin(root: ReturnType<typeof makeRoot>) {
  return createRoute({
    getParentRoute: () => root,
    path: "/login",
    component: LoginPage,
    validateSearch: (search: Record<string, unknown>) => ({
      ...(text(search.error) ? { error: text(search.error) as string } : {}),
      ...(text(search.notice) ? { notice: text(search.notice) as string } : {}),
    }),
  });
}

function makeLoginEmail(root: ReturnType<typeof makeRoot>) {
  return createRoute({ getParentRoute: () => root, path: "/login/email", component: LoginEmailPage });
}

function makeRoutes(root: ReturnType<typeof makeRoot>) {
  return [
    makeHome(root),
    makeSimulator(root),
    makeBoards(root),
    makeClaim(root),
    makeEditor(root),
    makeSettings(root),
    makeAssets(root),
    makeAccount(root),
    makeLogin(root),
    makeLoginEmail(root),
  ];
}

function makeEditor(root: ReturnType<typeof makeRoot>) {
  return createRoute({
    getParentRoute: () => root,
    path: "/boards/$board",
    component: () => <EditorPage />,
    validateSearch: (search: Record<string, unknown>): { screen?: string } =>
      typeof search.screen === "string" && search.screen !== "" ? { screen: search.screen } : {},
  });
}

const DEFAULTS = { defaultErrorComponent: RouteError, defaultNotFoundComponent: NotFoundPage };

/** The app's router on `history`. A test passes a memory history; the browser passes its own. */
export function createAppRouter(history: RouterHistory) {
  const root = makeRoot();
  return createRouter({
    routeTree: root.addChildren(makeRoutes(root)),
    history,
    ...DEFAULTS,
  });
}

/** The same router with more routes under the root, for tests that need a route that fails. */
export function createAppRouterWith(history: RouterHistory, more: (root: ReturnType<typeof makeRoot>) => AnyRoute[]) {
  const root = makeRoot();
  return createRouter({
    routeTree: root.addChildren([...makeRoutes(root), ...more(root)]),
    history,
    ...DEFAULTS,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
