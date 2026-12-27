import type {Octokit} from 'octokit';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import type {DriverDeps} from '../chain/driver.ts';
import {GitHubClient} from '../github/client.ts';
import type {StatePaths} from '../state/paths.ts';
import type {Lane} from './lane.ts';

const exec=promisify(execFile);
/** Spec 558 AC-3: the records the private lane keeps for itself; every other key of `StatePaths` stays the public lane's. */
export const LANE_RECORD_KEYS=['claims','runs','usage','patches','paused','blocked','escalations','questionsLog','events','eventsIndex','eventsBackfilled','mainChecks','log'] as const;

/** The paths of a private chain: the lane's records for `LANE_RECORD_KEYS`, its worktrees directory itself, the public lane's for the rest. */
export function lanePaths(pub:StatePaths,lane:Pick<Lane,'records'|'worktrees'>):StatePaths {
 const out={...pub} as StatePaths;
 for(const k of LANE_RECORD_KEYS)(out as unknown as Record<string,string>)[k]=(lane.records as unknown as Record<string,string>)[k]!;
 out.worktrees=lane.worktrees;
 return out;
}

/** The quota book's in-flight key of a stage: `private:<n>` in the private lane, so it is never taken for a public issue's. */
export const inFlightWhat=(lane:'public'|'private'|undefined,issue:number)=>`${lane==='private'?'private':'issue'}:${issue}`;

/**
 * Spec 558 AC-3: the deps `driveChain` runs a private claim with. The public lane's deps are returned unchanged for the public
 * lane. `octokit` is the scheduler's own installation client; the private `GitHubClient` is bound to the lane's repository.
 */
export function laneDriverDeps(deps:DriverDeps,lane:Lane,octokit:Octokit,publicPaths:StatePaths=deps.paths):DriverDeps {
 if(lane.name==='public')return deps;
 const paths=lanePaths(publicPaths,lane);
 const git=(args:string[])=>exec('git',['-C',lane.repoDir,...args]);
 return {
  ...deps,
  lane:'private',
  cfg:{...deps.cfg,repo:lane.repo},
  repoDir:lane.repoDir,
  paths,
  gh:new GitHubClient(octokit,lane.repo),
  tokenFile:lane.tokenFile,
  fetchOrigin:async()=>{await git(['fetch','--no-tags','origin']);},
  // The private chain has no hardware run and no hosted-console push of its own.
  rigEvidence:undefined,
 };
}
