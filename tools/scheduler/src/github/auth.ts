import { mkdir, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { App, Octokit } from "octokit";
import type { Config } from "../config.ts";
import type { StatePaths } from "../state/paths.ts";
import { writeToken, type TokenFile } from "../state/token.ts";

export interface AppClient {
  octokit: Octokit;
  /** Spec 550 AC-4: with `owner/name` the token is minted for that one repository; without, the whole installation (the scheduler's own client only, never written to a file). */
  installationToken(repo?: string): Promise<TokenFile>;
  /** Writes `token.json` minted for `repo`'s name alone (spec 550 AC-4). */
  refreshTokenFile(paths: StatePaths, repo: string): Promise<TokenFile>;
  /** Writes the private lane's token file, minted for `repo`'s name alone; a removal that came first or meanwhile wins. */
  refreshLaneToken(paths: StatePaths, repo: string): Promise<TokenFile | null>;
  /** Deletes the private lane's token file and cancels a mint still outstanding. */
  removeLaneToken(paths: StatePaths): Promise<void>;
  /** `repo` is the public repository; `laneRepo`, while `laneReady()` holds, the private one whose token file is refreshed on the same timer. */
  startTokenRefresh(paths: StatePaths, repo: string, intervalMs?: number, retryMs?: number, lane?: { repo: string; ready: () => boolean }): () => void;
  botLogin(): Promise<string>;
  /** `GET /app` with the App JWT; it mints no installation token (spec 069 AC-2). */
  appIdentity(): Promise<{ id: number; slug: string }>;
  /** `GET /app/installations` with the App JWT (spec 099 AC-11); it mints no installation token. */
  appInstallations(): Promise<{ id: number; repository_selection: string }[]>;
  /** `GET /installation/repositories` with the installation token, every page (spec 099 AC-11). */
  installationRepositories(): Promise<string[]>;
}

export const TOKEN_REFRESH_MS = 50 * 60_000;
export const TOKEN_RETRY_MS = 60_000;
export const TOKEN_RETRY_ATTEMPTS = 3;

export function createAppClient(cfg: Config["app"], privateKey: string, fetchFn: typeof fetch = fetch, opts: { retry?: boolean } = {}): AppClient {
  // A probe (spec 069 AC-2) turns retries off so a 5xx is reported at once.
  const defaults = opts.retry === false ? { retry: { enabled: false }, request: { fetch: fetchFn } } : { request: { fetch: fetchFn } };
  const app = new App({ appId: cfg.id, privateKey, Octokit: Octokit.defaults(defaults) });
  let installation: Octokit | null = null;
  let laneGen = 0;

  const installationOctokit = async () => (installation ??= await app.getInstallationOctokit(cfg.installation_id));
  const client: AppClient = {
    get octokit() {
      if (!installation) throw new Error("call installationToken() before using the client");
      return installation;
    },
    async installationToken(repo?: string) {
      // Installation-authenticated client for all repository calls; octokit renews its own token internally.
      installation ??= await app.getInstallationOctokit(cfg.installation_id);
      // `refresh: true` bypasses octokit's token cache so every call here mints a fresh one for token.json.
      const a = (await app.octokit.auth({ type: "installation", installationId: cfg.installation_id, refresh: true, ...(repo ? { repositoryNames: [repo.split("/")[1]!] } : {}) })) as { token: string; expiresAt: string };
      return { token: a.token, expires_at: a.expiresAt };
    },
    async refreshTokenFile(paths, repo) {
      if (!repo) throw new Error("refreshTokenFile needs the repository the token is minted for");
      const t = await client.installationToken(repo);
      await writeToken(paths, t);
      return t;
    },
    async refreshLaneToken(paths, repo) {
      const gen = laneGen;
      const t = await client.installationToken(repo);
      if (gen !== laneGen) return null;
      await mkdir(dirname(paths.privateLaneToken), { recursive: true });
      await writeToken({ ...paths, token: paths.privateLaneToken }, t);
      return t;
    },
    async removeLaneToken(paths) {
      laneGen++;
      await rm(paths.privateLaneToken, { force: true });
      await rm(paths.privateLaneToken + ".tmp", { force: true });
    },
    startTokenRefresh(paths, repo, intervalMs = TOKEN_REFRESH_MS, retryMs = TOKEN_RETRY_MS, lane) {
      let stopped = false;
      let inFlight = false;
      let retry: ReturnType<typeof setTimeout> | null = null;
      const clearRetry = () => {
        if (retry) clearTimeout(retry);
        retry = null;
      };
      // A failed mint is retried up to TOKEN_RETRY_ATTEMPTS per tick so token.json never sits expired until the next tick.
      const attempt = (n: number) => {
        inFlight = true;
        Promise.all([client.refreshTokenFile(paths, repo), lane?.ready() ? client.refreshLaneToken(paths, lane.repo) : Promise.resolve(null)])
          .catch((e) => {
            console.error(`token refresh failed (attempt ${n}/${TOKEN_RETRY_ATTEMPTS}): ${(e as Error).message}`);
            if (stopped || n >= TOKEN_RETRY_ATTEMPTS) return;
            retry = setTimeout(() => {
              retry = null;
              attempt(n + 1);
            }, retryMs);
            retry.unref();
          })
          .finally(() => {
            inFlight = false;
          });
      };
      const timer = setInterval(() => {
        // Overlapping refreshes would race on token.json's temp file; the running one already mints a fresh token.
        if (inFlight) return;
        clearRetry();
        attempt(1);
      }, intervalMs);
      timer.unref();
      return () => {
        stopped = true;
        clearInterval(timer);
        clearRetry();
      };
    },
    async botLogin() {
      const { data } = await app.octokit.request("GET /app");
      return `${(data as { slug: string }).slug}[bot]`;
    },
    async appIdentity() {
      const { data } = await app.octokit.request("GET /app");
      return data as { id: number; slug: string };
    },
    async appInstallations() {
      const data = await app.octokit.paginate("GET /app/installations", { per_page: 100 });
      return (data as { id: number; repository_selection: string }[]).map((i) => ({ id: i.id, repository_selection: i.repository_selection }));
    },
    async installationRepositories() {
      const o = await installationOctokit();
      const data = await o.paginate("GET /installation/repositories", { per_page: 100 });
      return (data as { full_name: string }[]).map((r) => r.full_name);
    },
  };
  return client;
}
