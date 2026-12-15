// The portal's HTTP, from the portal interface's own address (spec 246 AC-4 e).
import { request } from "node:http";
import { PORTAL_ADDRESS, type Http } from "./portal.ts";

export const realPortalHttp: Http = (req) =>
  new Promise((resolve, reject) => {
    const body = req.form === undefined ? undefined : new URLSearchParams(req.form).toString();
    const r = request(
      {
        host: PORTAL_ADDRESS, port: 80, method: req.method, path: req.path, localAddress: req.localAddress, family: 4,
        // The portal answers a submission only after it has joined the network (up to 20 s, spec 235).
        timeout: req.method === "POST" ? 45_000 : 15_000,
        headers: body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded", "content-length": Buffer.byteLength(body) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(", ") : (v ?? "");
          resolve({ status: res.statusCode ?? 0, headers, body: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    r.on("timeout", () => r.destroy(new Error("the portal did not answer in time")));
    r.on("error", (e) => reject(new Error(`the portal request failed: ${e.message}`)));
    if (body !== undefined) r.write(body);
    r.end();
  });
