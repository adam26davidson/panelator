import type { Config } from "../config.ts";
import type { StatePaths } from "../state/paths.ts";
import { readParties, type Party } from "./gate.ts";

/** A GitHub login (or org) of at most 39 characters, with an optional team slug. Nothing else reaches a prompt. */
const NAME = /^(?=[^/]{1,39}(?:\/|$))[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?:\/[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)?$/;

/** Spec 175 AC-3: the name of a `github:<name>` party, else null. */
export function mentionName(party: string): string | null {
  if (!party.startsWith("github:")) return null;
  const name = party.slice("github:".length);
  return NAME.test(name) ? name : null;
}

/** Spec 175 AC-3: the accounts a stage run may mention; an unreadable parties file approves nobody and fails nothing. */
export async function mentionAccounts(paths: Pick<StatePaths, "contactsParties">, cfg: Pick<Config, "maintainer" | "app">): Promise<string> {
  const parties = await readParties(paths).catch((): Party[] => []);
  const approved = parties.flatMap((p) => {
    const name = p.channel === "github-mention" ? mentionName(p.party) : null;
    return name === null ? [] : [`\`@${name}\``];
  });
  return [`\`@${cfg.maintainer}\` (the maintainer)`, `\`@${cfg.app.bot_login}\` (the App)`, ...approved].join(", ");
}
