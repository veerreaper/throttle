import { createClient } from "redis";
import { createServer } from "node:http";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { createHmac, randomBytes } from "node:crypto";
import { Limiter, headers, validate } from "./limiter.js";
export function gateway(limiter, policy, upstream = "", keys = {}) {
  const counts = { allowed: 0, blocked: 0, errors: 0 };
  const secret = randomBytes(32),
    top = new Map();
  let remaining = 0,
    last = 0;
  const app = createServer(async (req, res) => {
    try {
      const path = req.url.split("?")[0];
      if (!/^\/(?!\/)/.test(path) || path.includes("\\"))
        return res.writeHead(400).end();
      const p = policy();
      const key = String(req.headers["x-api-key"] || "");
      const ip = req.socket.remoteAddress;
      const identity = Object.hasOwn(keys, key) ? keys[key] : null;
      if ((p.by === "key" || p.by === "tier") && !identity)
        return res.writeHead(401).end();
      const id = { ip, key, route: path, tier: identity }[p.by];
      const result = await limiter.take(id, p);
      const [ok, left] = result;
      remaining = left;
      last = Date.now();
      counts[ok ? "allowed" : "blocked"]++;
      for (const [k, v] of Object.entries(headers(p, result)))
        res.setHeader(k, v);
      if (!ok) {
        const label = createHmac("sha256", secret)
          .update(id)
          .digest("hex")
          .slice(0, 10);
        if (top.size < 100 || top.has(label))
          top.set(label, (top.get(label) || 0) + 1);
        return res.writeHead(429).end("Too many requests");
      }
      if (!upstream) return res.writeHead(200).end("Accepted");
      if (!["GET", "HEAD"].includes(req.method))
        return res.writeHead(405).end();
      const base = new URL(upstream);
      const url = new URL(req.url, base);
      if (url.origin !== base.origin) return res.writeHead(400).end();
      const response = await fetch(url, {
        method: req.method,
        redirect: "manual",
        signal: AbortSignal.timeout(8000),
        headers: { accept: req.headers.accept || "*/*" },
      });
      res.writeHead(response.status, {
        "Content-Type":
          response.headers.get("content-type") || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
      });
      if (response.body)
        for await (const part of response.body) {
          if (res.destroyed) break;
          if (!res.write(part))
            await new Promise((resolve) => {
              res.once("drain", resolve);
              res.once("close", resolve);
            });
        }
      res.end();
    } catch {
      counts.errors++;
      if (!res.headersSent) res.writeHead(502);
      res.end();
    }
  });
  return {
    app,
    stats: () => ({
      counts,
      remaining,
      last,
      top: [...top].sort((a, b) => b[1] - a[1]).slice(0, 5),
      policy: policy(),
    }),
  };
}
if (import.meta.main) {
  const url = process.env.REDIS_URL;
  const client = url
    ? createClient({
        url,
        disableOfflineQueue: true,
        socket: { connectTimeout: 1000 },
      })
    : null;
  if (client) {
    client.on("error", () => {});
    client.connect().catch(() => {});
  }
  const path = process.env.POLICY || "policy.json";
  const load = () => validate(JSON.parse(readFileSync(path, "utf8")));
  let current = load();
  setInterval(() => {
    try {
      current = load();
    } catch {}
  }, 1000).unref();
  const port = Number(process.env.PORT || 8080);
  const admin = "127.0.0.1:" + Number(process.env.ADMIN_PORT || 8081);
  const { app, stats } = gateway(
    new Limiter(client),
    () => current,
    process.env.UPSTREAM,
    JSON.parse(process.env.CLIENTS || "{}"),
  );
  app.listen(port, "127.0.0.1");
  createServer(async (req, res) => {
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cache-Control", "no-store");
    if (req.headers.host !== admin) return res.writeHead(403).end();
    if (req.url === "/")
      return res
        .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
        .end(readFileSync("index.html"));
    if (req.url === "/stats")
      return res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(stats()));
    if (req.url === "/metrics")
      return res.writeHead(200, { "Content-Type": "text/plain" }).end(
        Object.entries(stats().counts)
          .map(([k, v]) => "throttle_" + k + "_total " + v + "\n")
          .join(""),
      );
    if (
      req.method !== "POST" ||
      req.headers.origin !== "http://" + admin ||
      req.headers["x-dashboard"] !== "1"
    )
      return res.writeHead(403).end();
    try {
      if (req.url === "/burst" && !process.env.UPSTREAM) {
        await Promise.all(
          Array.from({ length: 30 }, async () => {
            const r = await fetch("http://127.0.0.1:" + port + "/sample");
            await r.text();
          }),
        );
        return res.end();
      }
      if (req.url === "/policy" && process.env.EDIT_POLICY === "1") {
        let body = "";
        for await (const b of req) {
          body += b;
          if (body.length > 2048) throw Error();
        }
        const p = validate(JSON.parse(body));
        writeFileSync(path + ".next", JSON.stringify(p, null, 2), {
          flag: "wx",
        });
        renameSync(path + ".next", path);
        current = p;
        return res.end();
      }
      res.writeHead(403).end();
    } catch {
      res.writeHead(400).end();
    }
  }).listen(Number(admin.split(":")[1]), "127.0.0.1");
  console.log("Dashboard http://" + admin);
}
