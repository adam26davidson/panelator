import {parseSpec} from '../spec/parse.ts';
import {specPathFromIssueBody} from '../spec/link.ts';
import type { Config } from "../config.ts";
import type { IssueData } from "../types.ts";

export interface RecentMerges {
  feature: number;
  debt: number;
  system?: number;
  product?: number;
}

export function classOf(issue: IssueData, labels: Config["labels"]): "feature" | "debt" | "none" {
  if (issue.labels.some((l) => labels.feature_classes.includes(l))) return "feature";
  if (issue.labels.some((l) => labels.debt_classes.includes(l))) return "debt";
  return "none";
}

export type Work = 'system'|'product';
export function workOf(issue:IssueData,specText:string|null,readSpec:(path:string)=>string|null):Work {
  const fallback:Work=issue.labels.includes('class:product')?'product':'system';
  let text=specText; const seen=new Set<string>();
  while(text) {
    const parent=parseSpec(text).parent;
    if(!parent || seen.has(parent))break;
    if(parent==='docs/product-spec.md')return 'product';
    if(parent==='docs/delivery-system-design.md')return 'system';
    seen.add(parent);text=readSpec(parent);
  }
  return fallback;
}
export function classifyWork(issue:IssueData,readSpec:(path:string)=>string|null):Work {
  const path=specPathFromIssueBody(issue.body);return workOf(issue,path?readSpec(path):null,readSpec);
}
/** Spec 240 AC-1: the labels the ranking reads; `ranked` holds every reflection's label. */
export interface RankLabels { priority: string; stops_pipeline: string; ranked: string[] }
export const rankLabels=(cfg:Pick<Config,'labels'|'reflection_ranking'>):RankLabels=>({priority:cfg.labels.priority,stops_pipeline:cfg.labels.stops_pipeline,ranked:Object.values(cfg.reflection_ranking.agents).map(a=>a.label)});
/** Priority, then the stops-pipeline label, then the kind behind its configured share, then any reflection's ranking label (spec 240 AC-1), then oldest. */
export function rankIssues(issues:IssueData[],labels:RankLabels,recent:RecentMerges,share=0.75,work:(issue:IssueData)=>Work=i=>i.labels.includes('class:product')?'product':'system'):IssueData[] {
  const preferred:Work=(recent.system??0)<share*((recent.system??0)+(recent.product??0)+1)?'system':'product';
  const ranked=(i:IssueData)=>Number(i.labels.some(l=>labels.ranked.includes(l)));
  const tier=(i:IssueData)=>i.labels.includes(labels.priority)?2:i.labels.includes(labels.stops_pipeline)?1:0;
  return [...issues].sort((a,b)=>tier(b)-tier(a) || Number(work(b)===preferred)-Number(work(a)===preferred) || ranked(b)-ranked(a) || a.createdAt.localeCompare(b.createdAt) || a.number-b.number);
}
