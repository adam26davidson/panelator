import { useState } from "react";
import type { Waiting } from "../../shared/api/types.ts";
import { ago, when } from "../../shared/lib/format.ts";
import { Icon } from "../../shared/ui/Icon.tsx";

/** How many entries show before the button (spec 538 AC-6). */
const SHORT = 3;

function Ref({ repo, kind, n }: { repo: string; kind: "issues" | "pull"; n: number }) {
  return (
    <a className="c-link" href={`https://github.com/${repo}/${kind}/${n}`} target="_blank" rel="noreferrer">
      {kind === "pull" ? "PR " : ""}#{n} {Icon.external(16)}
    </a>
  );
}

function Row({ entry, repo, now }: { entry: Waiting; repo: string; now: number }) {
  const { issue, title, track, pr, since, waits_for, ended_at, abandoned } = entry;
  const endNote = `${abandoned?.length ? `: ${abandoned.map((n) => `#${n}`).join(", ")} closed as abandoned` : ""};`;
  return (
    <li className="c-wait-row">
      <div>
        {title && <h3 className="c-strong">{title}</h3>}
        <div className="c-wrap c-block-refs">
          <Ref repo={repo} kind="issues" n={issue} />
          {pr !== undefined && <Ref repo={repo} kind="pull" n={pr} />}
          <span className="c-badge">{track}</span>
        </div>
      </div>
      <div>
        <p>{ended_at ? "Waited for" : "Waits for"}</p>
        <ul className="c-dependencies c-sm">
          {waits_for.map((w) => (
            <li key={w.issue}>
              <Ref repo={repo} kind="issues" n={w.issue} />
              {w.title && <span>{w.title}</span>}
            </li>
          ))}
        </ul>
        {ended_at && (
          <p className="c-sm c-wait-ended">
            <strong>
              Wait ended {ago(ended_at, now)}
              {endNote}
            </strong>{" "}
            plans again when a slot is free
          </p>
        )}
      </div>
      <p className="c-block-time c-muted c-sm">
        since <time dateTime={since}>{when(since)}</time> ({ago(since, now)})
      </p>
    </li>
  );
}

/** Spec 538: the chains that wait for other issues, in the snapshot's order. It only links out; nothing here posts a change. */
export function WaitingForIssues({ entries, repo, now }: { entries: Waiting[]; repo: string; now: number }) {
  const [all, setAll] = useState(false);
  return (
    <section className="c-card full c-issue-waits" aria-labelledby="waits-title">
      <div className="c-section-head">
        <h2 id="waits-title">Waiting for issues</h2>
        <span className="c-badge">{entries.length}</span>
      </div>
      <ul id="waits-list">
        {(all ? entries : entries.slice(0, SHORT)).map((e) => (
          <Row key={e.issue} entry={e} repo={repo} now={now} />
        ))}
      </ul>
      {entries.length > SHORT && (
        <div className="c-block-more">
          <button
            type="button"
            className="c-btn"
            aria-controls="waits-list"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? "Show fewer" : `Show all ${entries.length}`}
          </button>
        </div>
      )}
    </section>
  );
}
