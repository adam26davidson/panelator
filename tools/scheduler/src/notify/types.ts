export interface Notification {
  issue: number;
  gate: string;
  label: string;
  text: string;
  /** Spec 022 AC-7: when set, the `maintainer.contact` event the recorder writes for a notice that was sent or queued (spec 475) has this kind (and `request`) instead of `notification`. */
  contact?: { kind: "funds"; request?: Record<string, unknown> };
  /** Spec 549 AC-7: when set, the `maintainer.contact` event carries this as its `text` instead of the notice's text, so a private notice's content stays out of the event store. */
  record_text?: string;
}

/** Spec 099 AC-6: which channel carried the notification; `suppressed` is the rate limiter dropping it. */
export interface NotifyResult { channel: "telegram" | "log" | "queued" | "suppressed" }

/** Spec 102 AC-6: which sent entries (and queued notices) a clear re-arms: the issue and gate, and the label exactly or by prefix. */
export interface ClearSelector { issue: number; gate: string; label?: string; labelPrefix?: string }

export interface Notifier {
  notify(n: Notification, extra?: { channel?: "telegram" | "log" | "queued" }): Promise<NotifyResult | void>;
  /** Spec 102 AC-3: send the notices the chat could not take; resolves to the number sent. */
  flush?(): Promise<number>;
  /** Spec 102 AC-6: the condition cleared; the next notice of it is sent at once. */
  clear?(sel: ClearSelector): Promise<void>;
}
