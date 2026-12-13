import type { ApiError } from "@/shared/api";

/** A failed call: the backend's `ApiError`, or code `unreachable` when the answer was not one (spec 230 AC-2). */
export class ApiFailure extends Error {
  readonly status: number;
  readonly error: ApiError;
  constructor(status: number, error: ApiError) {
    super(error.message);
    this.name = "ApiFailure";
    this.status = status;
    this.error = error;
  }
  get code(): string {
    return this.error.error;
  }
}

function isApiError(value: unknown): value is ApiError {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ApiError).error === "string" &&
    typeof (value as ApiError).message === "string"
  );
}

/** Sends one call to the API at a relative path; a body is JSON. Resolves the parsed success or throws `ApiFailure`. */
export async function apiRequest<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method,
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ApiFailure(0, { error: "unreachable", message });
  }
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = text === "" ? undefined : JSON.parse(text);
  } catch {
    parsed = undefined;
  }
  if (response.ok) {
    // 204 No Content: a success with nothing to read (logout, delete-account).
    if (response.status === 204) return undefined as T;
    if (parsed === undefined)
      throw new ApiFailure(response.status, {
        error: "unreachable",
        message: `${response.status} ${response.statusText}`.trim(),
      });
    return parsed as T;
  }
  if (isApiError(parsed)) throw new ApiFailure(response.status, parsed);
  throw new ApiFailure(response.status, {
    error: "unreachable",
    message: `${response.status} ${response.statusText}`.trim(),
  });
}
