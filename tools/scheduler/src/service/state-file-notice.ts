import { relative, sep } from "node:path";

/** Spec 435: what the scheduler tells the maintainer of an unreadable state file whose repair is by hand. */

export interface StateFileNotification { issue: 0; gate: "infra"; label: string; text: string }

/** The path of a file relative to the state root, with `/` separators. */
export const relativeStatePath = (root: string, file: string): string => relative(root, file).split(sep).join("/");

/** AC-4 label: `state-file:` and the relative path. */
export const stateFileLabel = (root: string, file: string): string => `state-file:${relativeStatePath(root, file)}`;

export type StateFileKind = "registered-agent" | "unregistered-agent" | "aws-ledger" | "aws-cost";

/** AC-4: the file, the error, what stops and the repair. */
export function stateFileText(kind: StateFileKind, file: string, message: string, agent?: string): string {
  const head = `The state file ${file} cannot be read. Error: ${message}.`;
  switch (kind) {
    case "registered-agent":
      return `The state file of standing agent ${agent} cannot be read: ${file}. Error: ${message}. ${agent} is not launched and its events are dropped until the file is repaired. Repair it by hand as a valid agent state: \`paused\` and \`paused_by\` as the maintainer last set them (the action log's last pause_agent or resume_agent for ${agent}; unpaused when there is none), \`next_run\` the time of the repair, \`pending_events\` empty, \`failures\` 0 and \`last_run\` null. Do not remove the file: the next tick would recreate it unpaused.`;
    case "unregistered-agent":
      return `${head} No registered agent has the name ${agent}, so nothing waits on it. Repair: remove the file by hand.`;
    case "aws-ledger":
      return `${head} The AWS step of every tick and every reservation request fail on it until it is repaired. Never remove it: it holds the open reservations the cap check counts. Repair it by hand: restore it from the account's resources.`;
    case "aws-cost":
      return `${head} The AWS step of every tick and every reservation request fail on it until it is removed. Repair: remove it by hand; the next cost pull writes a new one.`;
  }
}

export const stateFileNotification = (root: string, kind: StateFileKind, file: string, message: string, agent?: string): StateFileNotification =>
  ({ issue: 0, gate: "infra", label: stateFileLabel(root, file), text: stateFileText(kind, file, message, agent) });

interface Episode { message: string; sent: boolean; failureLogged: boolean; triedTick: number }

/** AC-3: the episodes of unreadable files, in memory. */
export class Episodes {
  #map = new Map<string, Episode>();
  #tick = 0;
  newTick(): void { this.#tick++; }
  /** True when this read begins an episode (no error remembered, or another message). */
  observe(file: string, message: string): boolean {
    if (this.#map.get(file)?.message === message) return false;
    this.#map.set(file, { message, sent: false, failureLogged: false, triedTick: -1 });
    return true;
  }
  /** True once per tick for an episode whose notification is not sent; marks it tried. */
  due(file: string): boolean {
    const e = this.#map.get(file);
    if (!e || e.sent || e.triedTick === this.#tick) return false;
    e.triedTick = this.#tick;
    return true;
  }
  markSent(file: string): void { const e = this.#map.get(file); if (e) e.sent = true; }
  /** True for the first failure of the episode. */
  markFailed(file: string): boolean {
    const e = this.#map.get(file);
    if (!e || e.failureLogged) return false;
    e.failureLogged = true;
    return true;
  }
  /** Ends an episode; returns whether it existed and whether its notification was sent. */
  end(file: string): { existed: boolean; sent: boolean } {
    const e = this.#map.get(file);
    this.#map.delete(file);
    return { existed: !!e, sent: !!e?.sent };
  }
  files(): string[] { return [...this.#map.keys()]; }
}
