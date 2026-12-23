import type { BoardReports, WidgetErrorReport, WidgetLogLine } from "@/shared/api";

/** The newest lines of a board's log that the app keeps (spec 382 AC-1). */
export const LOG_CAP = 200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Applies the data of one live event (spec 348 AC-8) to a board's reports. Data that is not JSON, not an
 * object, of another `type` or without the list its type needs leaves the state as it was: other families
 * will join the channel (ADR 0034). Nothing is thrown.
 */
export function applyLiveEvent(state: BoardReports | undefined, data: string): BoardReports | undefined {
  let event: unknown;
  try {
    event = JSON.parse(data);
  } catch {
    return state;
  }
  if (!isRecord(event)) return state;
  switch (event.type) {
    case "reports": {
      const reports = event.reports;
      if (!isRecord(reports) || !Array.isArray(reports.errors) || !Array.isArray(reports.logs)) return state;
      return { errors: reports.errors as WidgetErrorReport[], logs: reports.logs as WidgetLogLine[] };
    }
    case "widget_logs": {
      if (!Array.isArray(event.lines)) return state;
      const logs = [...(state?.logs ?? []), ...(event.lines as WidgetLogLine[])].slice(-LOG_CAP);
      return { errors: state?.errors ?? [], logs };
    }
    case "widget_errors": {
      if (!Array.isArray(event.errors)) return state;
      return { errors: event.errors as WidgetErrorReport[], logs: state?.logs ?? [] };
    }
    default:
      return state;
  }
}
