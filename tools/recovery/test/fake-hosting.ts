// An in-process scripted read-only transport. No network module or real credentials.
import { expect } from "vitest";
import { QUERIES, type HostingTransport, type HostingResponse } from "../src/hosting-reader.ts";
export const response = (body: unknown, status = 200, headers: Record<string, string> = {}): HostingResponse => ({ status, headers, body: JSON.stringify(body) });
export function fakeHosting(handler?: (path: string, query: Record<string, unknown>, n: number) => HostingResponse | Promise<HostingResponse>) {
  const calls: Array<{ path: string; query: Record<string, unknown> }> = [];
  const transport: HostingTransport = {
    async get(path, query) {
      expect(path).toMatch(/^\/repos\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(?:\/|$)/);
      calls.push({ path, query });
      if (handler) return handler(path, query, calls.length);
      if (path === "/repos/o/r") return response({ id: 1, name: "r", default_branch: "main", has_discussions: false, SECRET: "SECRET" });
      if (path.endsWith("/protection")) return response({ message: "Branch not protected" }, 404);
      return response([]);
    },
    async graphql(document, variables) {
      expect(QUERIES).toContain(document);
      expect(document).toMatch(/^query/); expect(document).not.toMatch(/mutation|subscription/);
      calls.push({ path: document, query: variables });
      if (handler) return handler(document, variables, calls.length);
      throw new Error("unexpected GraphQL");
    },
  };
  return { calls, transport };
}
export function fakeClock() {
  let ms = Date.parse("2026-03-01T00:00:00Z");
  const waits: number[] = [];
  return { now: () => ms, waits, wait: async (s: number) => { waits.push(s); ms += s * 1000; } };
}
