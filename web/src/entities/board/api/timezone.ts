import { useQuery } from "@tanstack/react-query";
import type { BoardTimezone, TimezoneList } from "@/shared/api";
import { apiRequest } from "@/shared/lib";

/** `GET /api/v0/boards/<id>/timezone`: the board's timezone, read once per opening (spec 233 AC-6, spec 249 AC-2). */
export function useBoardTimezone(id: string) {
  return useQuery({
    queryKey: ["timezone", id],
    retry: false,
    queryFn: () => apiRequest<BoardTimezone>("GET", `/api/v0/boards/${encodeURIComponent(id)}/timezone`),
  });
}

/** `GET /api/v0/timezones`: the zones the backend accepts (spec 233 AC-8); `enabled` false does not read it. */
export function useTimezones(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["timezones"],
    retry: false,
    enabled: options.enabled ?? true,
    queryFn: () => apiRequest<TimezoneList>("GET", "/api/v0/timezones"),
  });
}
