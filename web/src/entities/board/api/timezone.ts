import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { BoardTimezone, TimezoneList, TimezoneResult } from "@/shared/api";
import { apiRequest, useSingleFlight } from "@/shared/lib";

/** `GET /api/v0/boards/<id>/timezone` (spec 248 AC-1): read when the page opens, not on an interval. */
export function useBoardTimezone(id: string) {
  return useQuery({
    queryKey: ["timezone", id],
    retry: false,
    queryFn: () => apiRequest<BoardTimezone>("GET", `/api/v0/boards/${encodeURIComponent(id)}/timezone`),
  });
}

/** `GET /api/v0/timezones`: the zones the backend accepts, with their offsets now (AC-1); `enabled` false does not read it (spec 249 AC-3). */
export function useTimezones(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["timezones"],
    retry: false,
    enabled: options.enabled ?? true,
    queryFn: () => apiRequest<TimezoneList>("GET", "/api/v0/timezones"),
  });
}

/**
 * `PUT /api/v0/boards/<id>/timezone` (AC-6): one call per press; on 200 the cached timezone becomes the answer's and
 * the result is returned.
 */
export function useSetTimezone() {
  const client = useQueryClient();
  return useSingleFlight(async (id: string, timezone: string) => {
    const body: BoardTimezone = { timezone };
    const result = await apiRequest<TimezoneResult>("PUT", `/api/v0/boards/${encodeURIComponent(id)}/timezone`, body);
    client.setQueryData<BoardTimezone>(["timezone", id], { timezone: result.timezone });
    return result;
  });
}
