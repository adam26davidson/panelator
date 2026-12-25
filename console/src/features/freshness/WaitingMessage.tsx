import { Icon } from "../../shared/ui/Icon.tsx";

/** Spec 221 AC-6: the one message of a signed-in console whose API holds no snapshot yet, the same on all seven screens. */
export function WaitingMessage() {
  return (
    <section className="c-card c-waiting" role="status">
      <div className="icon">{Icon.clock(24)}</div>
      <h2>Waiting for the scheduler's first snapshot</h2>
      <p>
        You are signed in, but the scheduler has not sent its state to this console yet. It sends its first snapshot
        once the console block is in <span className="c-mono">agents/scheduler.yaml</span> and the scheduler is running.
        This page checks every 10 seconds and fills in when the snapshot arrives.
      </p>
    </section>
  );
}
