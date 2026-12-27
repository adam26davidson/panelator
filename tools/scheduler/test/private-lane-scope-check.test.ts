import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentsDir } from "../src/config.ts";
import { loadCatalogue, profileNames } from "../src/credentials/catalogue.ts";
import { CredentialStore } from "../src/credentials/store.ts";
import { runStandingAgent } from "../src/standing/run.ts";
import { readAgentState } from "../src/standing/state.ts";
import { standingWorld } from "./helpers/e2e-routes.ts";

// Spec 550 AC-5: a scope change first found by the daily credential check asks the same question as one found at start-up.
describe("the credential check's scope question with the private lane set", () => {
  it("names both repositories in its fix", async () => {
    const w = await standingWorld({ "credential-check": [{ summary: "ok" }] } as never);
    const store = new CredentialStore({ dir: join(w.pair.root, "cred-store"), systemdCreds: join(import.meta.dirname, "helpers", "fake-systemd-creds"), now: () => new Date("2026-11-15T12:00:00Z") });
    const catalogue = loadCatalogue(join(agentsDir, "credentials.yaml"), { profiles: profileNames(agentsDir), agents: ["action-audit", "charter-reflection", "credential-check", "delivery-reflection", "findings-filer", "infra-health", "meta-reflection"] });
    const checkContext = { store, app: w.deps.cfg.app, now: () => w.deps.now(), claudeAuthStatus: async () => JSON.stringify({ loggedIn: true, loginExpiresAt: "2099-01-01T00:00:00.000Z" }) };
    const cfg = { ...w.deps.cfg, repo: "o/r", private_lane: { repo: "o/r-private", actions_minutes: 2000, usd_per_minute: 0.008, funds_request_usd: 25 } };
    const found = { installations: [1], repository_selection: "selected", repositories: ["o/r", "o/third"] };
    const scope = async () => ({ status: "failed" as const, reason: "the installation also reaches o/third", found });
    await runStandingAgent({ ...w.deps, cfg, scopeTelegramConfigured: false, parameters: w.parameters, catalogue, checkContext, scope } as never, w.registry["credential-check"]!, (await readAgentState(w.paths, "credential-check"))!);
    const q = w.notifications.find((n) => n.label === "contact-scope");
    expect(q).toBeDefined();
    expect(q!.text.split("\n")[0]).toBe("contact-scope: the App installation reaches more than o/r and o/r-private");
    expect(q!.text).toContain("set Only select repositories to o/r and o/r-private");
  }, 60_000);
});
