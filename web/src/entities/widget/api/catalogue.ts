import { useQuery } from "@tanstack/react-query";
import type { WidgetList } from "@/shared/api";
import { apiRequest } from "@/shared/lib";

/** The catalogue: `GET /api/v0/widgets`. */
export function useCatalogue() {
  return useQuery({
    queryKey: ["widgets"],
    retry: false,
    queryFn: () => apiRequest<WidgetList>("GET", "/api/v0/widgets"),
  });
}
