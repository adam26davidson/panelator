import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { Asset, AssetList, Fit } from "@/shared/api";
import { apiBytes, apiRequest, apiUpload, type UploadProgress } from "@/shared/lib";

const base = (board: string) => `/api/v0/boards/${encodeURIComponent(board)}/assets`;

/** The list's query key; an upload, a delete and the editor's apply invalidate it. */
export const assetsKey = (board: string) => ["assets", board] as const;

/** The board's uploads and budget: `GET /api/v0/boards/{board}/assets`. */
export function useAssets(board: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: assetsKey(board),
    retry: false,
    queryFn: () => apiRequest<AssetList>("GET", base(board)),
  });
}

export const invalidateAssets = (client: QueryClient, board: string) =>
  client.invalidateQueries({ queryKey: assetsKey(board) });

/** `POST .../assets?name=<name>` with the file as the body (AC-5). */
export function uploadAsset(
  board: string,
  name: string,
  file: Blob,
  options: { onProgress?: UploadProgress; signal?: AbortSignal },
): Promise<Asset> {
  return apiUpload<Asset>("POST", `${base(board)}?name=${encodeURIComponent(name)}`, file, {
    contentType: file.type,
    ...options,
  });
}

/** `DELETE .../assets/{asset}` (AC-7). */
export function deleteAsset(board: string, asset: string): Promise<void> {
  return apiRequest<void>("DELETE", `${base(board)}/${encodeURIComponent(asset)}`);
}

/** An image's frames at a size and fit: the bytes `width * height * 3 * frames` long (AC-14). */
export function fetchFrames(
  board: string,
  asset: string,
  width: number,
  height: number,
  fit: Fit,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  return apiBytes(
    `${base(board)}/${encodeURIComponent(asset)}/frames?width=${width}&height=${height}&fit=${fit}`,
    signal,
  );
}

const LIMIT = 2;
let running = 0;
const waiting: (() => void)[] = [];

/** Runs `task` with at most two thumbnail requests in flight across the page and the chooser (AC-4). */
async function limited<T>(task: () => Promise<T>): Promise<T> {
  if (running >= LIMIT) await new Promise<void>((resolve) => waiting.push(resolve));
  else running++;
  try {
    return await task();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

/** The first frame at a thumbnail's size: `fit=stretch&still=true`, under the limit of two in flight. */
export function fetchThumbnail(board: string, asset: string, w: number, h: number, signal?: AbortSignal) {
  return limited(async () => {
    if (signal?.aborted) throw new DOMException("aborted", "AbortError");
    return apiBytes(
      `${base(board)}/${encodeURIComponent(asset)}/frames?width=${w}&height=${h}&fit=stretch&still=true`,
      signal,
    );
  });
}
