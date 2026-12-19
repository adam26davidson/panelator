import { Fragment, useState } from "react";
import type { Blocked } from "../../shared/api/types.ts";
import { ago, when } from "../../shared/lib/format.ts";
import { Icon } from "../../shared/ui/Icon.tsx";

/** How many entries show before the button (spec 314 AC-5). */
const SHORT = 3;

/** A path per line, each of which may break after a slash. */
function Paths({ list }: { list: string }) {
  return (
    <code className="c-mono c-block-paths">
      {list.split(/(?<=, )/).map((path) => (
        <span key={path}>
          {path.split("/").map((part, i) => (
            <Fragment key={i}>
              {i > 0 && (
                <>
                  /<wbr />
                </>
              )}
              {part}
            </Fragment>
          ))}
        </span>
      ))}
    </code>
  );
}

/** Spec 314 AC-3, AC-4. An ended block does not say the change happened: a paths block also ends by age (spec 125). */
function Wait({ entry }: { entry: Blocked }) {
  const verb = entry.ended_at ? "Waited" : "Waits";
  if (entry.kind === "board") return <p>{verb} for the test board</p>;
  if (entry.kind === "main_green")
    return (
      <p>
        {verb} for check <code className="c-mono c-strong">{entry.waits_on}</code> to be green on main
      </p>
    );
  return (
    <p>
      {verb} for a change on main to <Paths list={entry.waits_on} />
    </p>
  );
}

function Row({ entry, repo, now }: { entry: Blocked; repo: string; now: number }) {
  const { issue, title, track, pr, since, blocks, ended_at } = entry;
  return (
    <li>
      <div>
        {title && <h3 className="c-strong">{title}</h3>}
        <div className="c-wrap c-block-refs">
          <a className="c-link" href={`https://github.com/${repo}/issues/${issue}`} target="_blank" rel="noreferrer">
            #{issue} {Icon.external(16)}
          </a>
          <a className="c-link" href={`https://github.com/${repo}/pull/${pr}`} target="_blank" rel="noreferrer">
            PR #{pr} {Icon.external(16)}
          </a>
          <span className="c-badge">{track}</span>
        </div>
      </div>
      <div>
        <Wait entry={entry} />
        {ended_at && (
          <p className="c-sm c-block-ended">
            <strong>Block ended {ago(ended_at, now)};</strong> resumes when a slot is free
          </p>
        )}
      </div>
      <div className="c-wrap c-muted c-sm c-block-time">
        <span>
          since <time dateTime={since}>{when(since)}</time> ({ago(since, now)})
        </span>
        {blocks > 0 && (
          <span>
            {blocks} {blocks === 1 ? "block" : "blocks"} on main
          </span>
        )}
      </div>
    </li>
  );
}

/** Spec 314: the blocked pull requests, in the snapshot's order. It only links out; nothing here posts a change. */
export function BlockedPRs({ entries, repo, now }: { entries: Blocked[]; repo: string; now: number }) {
  const [all, setAll] = useState(false);
  return (
    <section className="c-card full c-blocked" aria-labelledby="blocked-title">
      <div className="c-section-head">
        <h2 id="blocked-title">Blocked PRs</h2>
        <span className="c-badge">{entries.length}</span>
      </div>
      <ul id="blocked-list">
        {(all ? entries : entries.slice(0, SHORT)).map((e) => (
          <Row key={e.issue} entry={e} repo={repo} now={now} />
        ))}
      </ul>
      {entries.length > SHORT && (
        <div className="c-block-more">
          <button
            type="button"
            className="c-btn"
            aria-controls="blocked-list"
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
