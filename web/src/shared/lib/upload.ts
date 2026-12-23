import { ApiFailure } from "./http";

/** What `apiUpload` reports while a body is sent. */
export type UploadProgress = (sent: number, total: number) => void;

function failure(status: number, statusText: string, text: string): ApiFailure {
  try {
    const parsed = JSON.parse(text) as { error?: unknown; message?: unknown };
    if (typeof parsed.error === "string" && typeof parsed.message === "string")
      return new ApiFailure(status, { error: parsed.error, message: parsed.message });
  } catch {
    // not an ApiError body: the status tells (a 413 and a 415 can arrive so)
  }
  return new ApiFailure(status, { error: "unreachable", message: `${status} ${statusText}`.trim() });
}

/**
 * Sends `body` with upload progress events and an abort (spec 379 AC-5). Resolves the parsed JSON of a success and
 * fails with the same `ApiFailure` as `apiRequest`: the backend's `ApiError` when the answer is one, code
 * `unreachable` with status 0 when there is no answer, and the status kept otherwise.
 */
export function apiUpload<T>(
  method: string,
  path: string,
  body: Blob,
  options: { contentType: string; onProgress?: UploadProgress; signal?: AbortSignal },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, path);
    xhr.setRequestHeader("Content-Type", options.contentType);
    xhr.upload.onprogress = (e) => options.onProgress?.(e.loaded, e.lengthComputable ? e.total : body.size);
    xhr.onerror = () =>
      reject(new ApiFailure(0, { error: "unreachable", message: "the request did not reach the server" }));
    xhr.onabort = () => reject(new ApiFailure(0, { error: "unreachable", message: "the upload was cancelled" }));
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          reject(
            new ApiFailure(xhr.status, { error: "unreachable", message: `${xhr.status} ${xhr.statusText}`.trim() }),
          );
        }
        return;
      }
      reject(failure(xhr.status, xhr.statusText, xhr.responseText));
    };
    const abort = () => xhr.abort();
    if (options.signal?.aborted) return abort();
    options.signal?.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  });
}

/** A GET of bytes, failing with the same `ApiFailure` (spec 379 AC-4, AC-14). */
export async function apiBytes(path: string, signal?: AbortSignal): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await fetch(path, signal ? { signal } : {});
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    throw new ApiFailure(0, { error: "unreachable", message });
  }
  if (!response.ok) throw failure(response.status, response.statusText, await response.text());
  return new Uint8Array(await response.arrayBuffer());
}
