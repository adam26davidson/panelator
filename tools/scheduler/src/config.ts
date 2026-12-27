import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

export interface Config {
  telegram?: {credentials_path:string;long_poll_timeout_s:number};
  repo: string;
  maintainer: string;
  app: { id: number; installation_id: number; private_key_path: string; bot_login: string };
  poll_interval_s: number;
  slots: number;
  liveness_hours: number;
  retry_cost_limit_usd: number;
  /** Spec 028 AC-7: issues one reflection plan may file; the rest are written into the plan as deferred. */
  reflection_max_issues: number;
  /** Spec 240 AC-2: each reflection's ranking label, the plan-item kinds it ranks and its cap; `hold_days` before a stale place passes on. */
  reflection_ranking: { hold_days: number; agents: Record<string, RankingAgent> };
  /** the strongest model, used for rescue attempts (spec 006 AC-1) */
  rescue_model: string;
  notify_rate_limit_hours: number;
  /** Spec 102 AC-5: the collapse window of a lasting-condition gate. */
  notify_repeat_hours: number;
  /** Spec 070 AC-1: `board_bricks` defaults to 2 when absent. */
  bounds: { design_revisions: number; board_bricks?: number; /** Spec 276 AC-8: `rig_reruns` defaults to 3 when absent. */ rig_reruns?: number };
  /** Spec 070 AC-1: firmware handling; absent means it is off. */
  firmware?: FirmwareConfig;
  /** Spec 426 AC-13: whether this host is the HIL rig host; absent means no rig observation is made. */
  hardware?: { rig_host: boolean };
  /** check-run names the verify stage waits on; [] means every check run on the head SHA */
  required_checks: string[];
  /** Spec 220 AC-5: checks on main's head whose failure emits `ci_failure_main` and which no PR needs. */
  watched_checks: string[];
  state_dir: string;
  labels: {
    priority: string;
    stops_pipeline: string;
    feature_classes: string[];
    debt_classes: string[];
  };
  systemd: { scope: boolean; inhibit: boolean };
  decide: { base_url: string; key_env: string };
  /** Spec 030 AC-1: the credential store directory and how many days before expiry a warning is due. */
  credentials: { dir: string; warn_days: number };
  /** Spec 022 AC-1: the delivery-system AWS account; absent means AWS is off. */
  aws?: AwsConfig;
  /** Spec 051 AC-1: the maintainer console; absent means the console is off. */
  console?: ConsoleConfig;
  /** Spec 428 AC-15: the private register the hardware reminders read; absent means no reminders. */
  hardware_reminders?: HardwareRemindersConfig;
  /** Spec 550 AC-1: the private repository the scheduler keeps a second lane against; absent means no private lane. */
  private_lane?: PrivateLaneConfig;
}

export interface PrivateLaneConfig { repo: string; actions_minutes: number; usd_per_minute: number; funds_request_usd: number }

function loadPrivateLane(raw: unknown, repo: string, maintainer: string): PrivateLaneConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("config private_lane must be an object");
  const o = raw as Record<string, unknown>;
  if (Object.keys(o).some((k) => !["repo", "actions_minutes", "usd_per_minute", "funds_request_usd"].includes(k))) throw new Error("config private_lane unknown key");
  const r = o.repo;
  if (typeof r !== "string" || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r)) throw new Error("config private_lane.repo must be owner/name");
  if (r.split("/")[0] !== maintainer) throw new Error("config private_lane.repo must be owned by the maintainer");
  if (r.toLowerCase() === repo.toLowerCase()) throw new Error("config private_lane.repo must differ from repo");
  const n = (k: string, d: number): number => {
    const v = o[k] ?? d;
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`config private_lane.${k} must be a positive number`);
    return v;
  };
  return { repo: r, actions_minutes: n("actions_minutes", 2000), usd_per_minute: n("usd_per_minute", 0.008), funds_request_usd: n("funds_request_usd", 25) };
}

export interface RankingAgent { label: string; kinds: string[]; max_open: number }

/** The six plan-item kinds of schemas/scheduler/reflection-result.json. */
export const ITEM_KINDS = ["bottleneck", "charter", "automate_contact", "metric_change", "agent_change", "other"];

function loadRanking(raw: Record<string, unknown>, labels: { priority: string; stops_pipeline: string }): Config["reflection_ranking"] {
  if ("reflection_bottleneck" in raw) throw new Error("config reflection_bottleneck is removed: reflection_ranking replaces it");
  const rr = raw.reflection_ranking ?? {};
  if (typeof rr !== "object" || rr === null || Array.isArray(rr)) throw new Error("config reflection_ranking must be an object");
  const r = rr as Record<string, unknown>;
  const holdDays = r.hold_days ?? 7;
  if (typeof holdDays !== "number" || !Number.isInteger(holdDays) || holdDays < 0) throw new Error("config reflection_ranking.hold_days must be an integer >= 0");
  const defaults: Record<string, unknown> = {
    "delivery-reflection": { label: "bottleneck", kinds: ["bottleneck"], max_open: 3 },
    "meta-reflection": { label: "ranked:meta", kinds: ITEM_KINDS, max_open: 3 },
    "charter-reflection": { label: "ranked:charter", kinds: ITEM_KINDS, max_open: 3 },
  };
  const agentsRaw = r.agents ?? defaults;
  if (typeof agentsRaw !== "object" || agentsRaw === null || Array.isArray(agentsRaw)) throw new Error("config reflection_ranking.agents must be an object");
  const agents: Record<string, RankingAgent> = {};
  const seen = new Map<string, string>();
  for (const [name, e] of Object.entries(agentsRaw as Record<string, unknown>)) {
    const k = `reflection_ranking.agents.${name}`;
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw new Error(`config ${k} must be an object`);
    const en = e as Record<string, unknown>;
    if (typeof en.label !== "string" || !en.label) throw new Error(`config ${k}.label must be a non-empty string`);
    const kinds = en.kinds;
    if (!Array.isArray(kinds) || !kinds.length || kinds.some((x) => typeof x !== "string" || !ITEM_KINDS.includes(x))) throw new Error(`config ${k}.kinds must be a non-empty list of ${ITEM_KINDS.join(", ")}`);
    const maxOpen = en.max_open ?? 3;
    if (typeof maxOpen !== "number" || !Number.isInteger(maxOpen) || maxOpen < 0) throw new Error(`config ${k}.max_open must be an integer >= 0`);
    if (en.label === labels.priority || en.label === labels.stops_pipeline) throw new Error(`config ${k}.label equals labels.priority or labels.stops_pipeline`);
    if (seen.has(en.label)) throw new Error(`config ${k}.label duplicates the label of ${seen.get(en.label)}`);
    seen.set(en.label, name);
    agents[name] = { label: en.label, kinds: [...kinds] as string[], max_open: maxOpen };
  }
  return { hold_days: holdDays, agents };
}

export interface FirmwareConfig { paths: string[]; hil_check: string; hil_workflow: string; release_tag_prefix: string }

function loadFirmware(raw: unknown): FirmwareConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("config firmware must be an object");
  const f = raw as Record<string, unknown>;
  if (Object.keys(f).some((k) => !["paths", "hil_check", "hil_workflow", "release_tag_prefix"].includes(k))) throw new Error("config firmware unknown key");
  const paths = f.paths ?? ["firmware/**"];
  if (!Array.isArray(paths) || !paths.length || !paths.every((p) => typeof p === "string" && p)) throw new Error("config firmware paths must be a non-empty list of globs");
  const name = (k: string, d: string): string => {
    const v = f[k] ?? d;
    if (typeof v !== "string" || !v) throw new Error(`config firmware ${k} must be a non-empty string`);
    return v;
  };
  return { paths: paths as string[], hil_check: name("hil_check", "hil"), hil_workflow: name("hil_workflow", "hil.yml"), release_tag_prefix: name("release_tag_prefix", "firmware-v") };
}

function loadHardware(raw: unknown): { rig_host: boolean } | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("config hardware must be an object");
  const h = raw as Record<string, unknown>;
  if (Object.keys(h).some((k) => k !== "rig_host")) throw new Error("config hardware unknown key");
  const v = h.rig_host ?? false;
  if (typeof v !== "boolean") throw new Error("config hardware rig_host must be a boolean");
  return { rig_host: v };
}

export interface ConsoleConfig { url: string; credentials_path: string; github_client_id: string; push_min_s: number; long_poll_s: number }

function loadConsole(raw: unknown): ConsoleConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("config console must be an object");
  const c = raw as Record<string, unknown>;
  if (Object.keys(c).some((k) => !["url", "credentials_path", "github_client_id", "push_min_s", "long_poll_s"].includes(k))) throw new Error("config console unknown key");
  if (typeof c.url !== "string" || !c.url) throw new Error("config console url must be a string");
  const cp = c.credentials_path ?? "~/.config/panelator/console.json";
  if (typeof cp !== "string" || !cp) throw new Error("config console credentials_path must be a string");
  const gid = c.github_client_id ?? "";
  if (typeof gid !== "string") throw new Error("config console github_client_id must be a string");
  const push = c.push_min_s ?? 30;
  if (typeof push !== "number" || !Number.isFinite(push) || push < 5) throw new Error("config console push_min_s must be a number >= 5");
  const lp = c.long_poll_s ?? 25;
  if (typeof lp !== "number" || !Number.isFinite(lp) || lp < 1 || lp > 28) throw new Error("config console long_poll_s must be from 1 to 28");
  return { url: c.url.replace(/\/+$/, ""), credentials_path: expandHome(cp), github_client_id: gid, push_min_s: push, long_poll_s: lp };
}

export interface AwsConfig { profile: string; account_id: string; region: string; pull_interval_h: number }

function loadAws(raw: unknown): AwsConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) throw new Error("config aws must be an object");
  const a = raw as Record<string, unknown>;
  if (Object.keys(a).some((k) => !["profile", "account_id", "region", "pull_interval_h"].includes(k))) throw new Error("config aws unknown key");
  const profile = a.profile ?? "panelator-delivery";
  if (typeof profile !== "string" || !profile) throw new Error("config aws profile must be a string");
  if (typeof a.account_id !== "string" || !/^\d{12}$/.test(a.account_id)) throw new Error("config aws account_id must be twelve digits");
  const region = a.region ?? "us-east-2";
  if (typeof region !== "string" || !region) throw new Error("config aws region must be a string");
  const interval = a.pull_interval_h ?? 24;
  if (typeof interval !== "number" || !Number.isFinite(interval) || interval < 6) throw new Error("config aws pull_interval_h must be a number >= 6");
  return { profile, account_id: a.account_id, region, pull_interval_h: interval };
}

export interface HardwareRemindersConfig { register_dir: string; zone: string; hour: number }

/** Spec 428 AC-15. Every message names the block and carries no value. */
function loadHardwareReminders(raw: unknown): HardwareRemindersConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error("config hardware_reminders must be a mapping");
  const h = raw as Record<string, unknown>;
  if (Object.keys(h).some((k) => !["register_dir", "zone", "hour"].includes(k))) throw new Error("config hardware_reminders has an unknown key");
  if (typeof h.register_dir !== "string" || h.register_dir.trim() === "") throw new Error("config hardware_reminders register_dir must be a non-empty string");
  const zone = h.zone ?? "UTC";
  let zoneOk = typeof zone === "string" && zone !== "";
  if (zoneOk) {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone as string });
    } catch {
      zoneOk = false;
    }
  }
  if (!zoneOk) throw new Error("config hardware_reminders zone must be a time zone name");
  const hour = h.hour ?? 9;
  if (typeof hour !== "number" || !Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error("config hardware_reminders hour must be an integer from 0 to 23");
  return { register_dir: expandHome(h.register_dir), zone: zone as string, hour };
}

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const defaultConfigPath = join(repoRoot, "agents", "scheduler.yaml");
export const agentsDir = join(repoRoot, "agents");

/**
 * Spec 220 AC-5: the check names the main check watcher reads, the required and the watched ones.
 * An empty `required_checks` means every check run on the head, as before, so the list stays empty then.
 */
export function mainWatchedChecks(cfg: Pick<Config, "required_checks" | "watched_checks">): string[] {
  return cfg.required_checks.length ? [...cfg.required_checks, ...cfg.watched_checks.filter((c) => !cfg.required_checks.includes(c))] : [];
}

export function expandHome(p: string): string {
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

export function loadConfig(path: string): Config {
  const raw = parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  const requiredChecks = Array.isArray(raw.required_checks) ? (raw.required_checks as string[]) : [];
  const watchedChecks = raw.watched_checks ?? [];
  if (!Array.isArray(watchedChecks) || watchedChecks.some((c) => typeof c !== "string" || !c)) throw new Error("config watched_checks must be a list of strings");
  for (const c of watchedChecks as string[]) if (requiredChecks.includes(c)) throw new Error(`config watched_checks names ${c}, which is also in required_checks`);
  const num = (k: string, d: number) => {
    const v = raw[k] ?? d;
    if (typeof v !== "number" || Number.isNaN(v)) throw new Error(`config ${k} must be a number`);
    return v;
  };
  const str = (k: string) => {
    const v = raw[k];
    if (typeof v !== "string" || !v) throw new Error(`config ${k} is required`);
    return v;
  };
  const app = (raw.app ?? {}) as Record<string, unknown>;
  const labels = (raw.labels ?? {}) as Record<string, unknown>;
  const systemd = (raw.systemd ?? {}) as Record<string, unknown>;
  const decide = (raw.decide ?? {}) as Record<string, unknown>;
  const telegram = raw.telegram ?? {};
  if(typeof telegram!=='object'||telegram===null||Array.isArray(telegram))throw new Error('config telegram must be an object');
  const tg=telegram as Record<string,unknown>;
  if(Object.keys(tg).some(k=>!['credentials_path','long_poll_timeout_s'].includes(k)))throw new Error('config telegram unknown key');
  if(tg.credentials_path!==undefined&&(typeof tg.credentials_path!=='string'||!tg.credentials_path))throw new Error('config telegram credentials_path must be a string');
  const timeout=tg.long_poll_timeout_s??50;
  if(typeof timeout!=='number'||!Number.isFinite(timeout)||timeout<1)throw new Error('config telegram long_poll_timeout_s must be >= 1');
  const creds = raw.credentials ?? {};
  if (typeof creds !== "object" || creds === null || Array.isArray(creds)) throw new Error("config credentials must be an object");
  const cr = creds as Record<string, unknown>;
  if (Object.keys(cr).some((k) => !["dir", "warn_days"].includes(k))) throw new Error("config credentials unknown key");
  if (cr.dir !== undefined && (typeof cr.dir !== "string" || !cr.dir)) throw new Error("config credentials dir must be a string");
  const warnDays = cr.warn_days ?? 7;
  if (typeof warnDays !== "number" || !Number.isInteger(warnDays) || warnDays < 1) throw new Error("config credentials warn_days must be an integer >= 1");
  const bounds = raw.bounds ?? {};
  if (typeof bounds !== "object" || bounds === null || Array.isArray(bounds)) throw new Error("config bounds must be an object");
  const designRevisions = (bounds as Record<string, unknown>).design_revisions ?? 2;
  if (typeof designRevisions !== "number" || !Number.isInteger(designRevisions) || designRevisions < 1) {
    throw new Error("config bounds.design_revisions must be a positive integer");
  }
  const boardBricks = (bounds as Record<string, unknown>).board_bricks ?? 2;
  if (typeof boardBricks !== "number" || !Number.isInteger(boardBricks) || boardBricks < 1) {
    throw new Error("config bounds.board_bricks must be a positive integer");
  }
  const rigReruns = (bounds as Record<string, unknown>).rig_reruns ?? 3;
  if (typeof rigReruns !== "number" || !Number.isInteger(rigReruns) || rigReruns < 1) {
    throw new Error("config bounds.rig_reruns must be a positive integer");
  }
  const firmware = loadFirmware(raw.firmware);
  const hardware = loadHardware(raw.hardware);
  if ("bottleneck" in labels) throw new Error("config labels.bottleneck is removed: reflection_ranking replaces it");
  const rankingLabels = { priority: String(labels.priority ?? "priority"), stops_pipeline: String(labels.stops_pipeline ?? "stops-pipeline") };
  const reflectionRanking = loadRanking(raw, rankingLabels);
  const cfg: Config = {
    telegram:{credentials_path:expandHome(String(tg.credentials_path??'~/.config/panelator/telegram.json')),long_poll_timeout_s:timeout},
    repo: str("repo"),
    maintainer: str("maintainer"),
    app: {
      id: Number(app.id ?? 0),
      installation_id: Number(app.installation_id ?? 0),
      private_key_path: expandHome(String(app.private_key_path ?? "~/.config/panelator/scheduler-app.pem")),
      bot_login: String(app.bot_login ?? ""),
    },
    poll_interval_s: num("poll_interval_s", 45),
    slots: num("slots", 1),
    liveness_hours: num("liveness_hours", 2),
    retry_cost_limit_usd: num("retry_cost_limit_usd", 1),
    reflection_max_issues: num("reflection_max_issues", 8),
    reflection_ranking: reflectionRanking,
    rescue_model: typeof raw.rescue_model === "string" && raw.rescue_model ? raw.rescue_model : "claude-fable-5-2",
    notify_rate_limit_hours: num("notify_rate_limit_hours", 4),
    notify_repeat_hours: num("notify_repeat_hours", 24),
    bounds: { design_revisions: designRevisions, board_bricks: boardBricks, rig_reruns: rigReruns },
    ...(firmware ? { firmware } : {}),
    ...(hardware ? { hardware } : {}),
    required_checks: requiredChecks,
    watched_checks: watchedChecks as string[],
    state_dir: expandHome(String(raw.state_dir ?? "~/.local/state/panelator-scheduler")),
    labels: {
      priority: String(labels.priority ?? "priority"),
      stops_pipeline: String(labels.stops_pipeline ?? "stops-pipeline"),
      feature_classes: (labels.feature_classes as string[]) ?? ["class:product"],
      debt_classes: (labels.debt_classes as string[]) ?? ["class:bug", "class:tooling", "class:dependency"],
    },
    systemd: { scope: systemd.scope !== false, inhibit: systemd.inhibit !== false },
    decide: { base_url: String(decide.base_url ?? ""), key_env: String(decide.key_env ?? "PANELATOR_DECIDE_KEY") },
    credentials: { dir: expandHome(String(cr.dir ?? "~/.config/panelator/credentials")), warn_days: warnDays },
    ...(raw.aws === undefined || raw.aws === null ? {} : { aws: loadAws(raw.aws) }),
    ...(raw.private_lane === undefined || raw.private_lane === null ? {} : { private_lane: loadPrivateLane(raw.private_lane, str("repo"), str("maintainer")) }),
    ...(raw.hardware_reminders === undefined ? {} : { hardware_reminders: loadHardwareReminders(raw.hardware_reminders) }),
    ...(raw.console === undefined || raw.console === null ? {} : { console: loadConsole(raw.console) }),
  };
  if (!Number.isInteger(cfg.reflection_max_issues) || cfg.reflection_max_issues < 1) throw new Error("config reflection_max_issues must be an integer >= 1");
  if (cfg.slots < 1) throw new Error("config slots must be >= 1");
  if (cfg.poll_interval_s < 5) throw new Error("config poll_interval_s must be >= 5");
  if (!cfg.app.bot_login) throw new Error("config app.bot_login is required");
  return cfg;
}
