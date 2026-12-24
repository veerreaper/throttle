import { createClient } from "redis";
import { cpus } from "node:os";
import { start, burst } from "./load.js";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { gateway } from "../server.js";
import { Limiter, modes } from "../limiter.js";
import { createServer } from "node:http";
const url = process.env.REDIS_URL;
if (!url) throw Error("Use an isolated test Redis via REDIS_URL");
console.log(cpus()[0].model, process.platform, process.version);
const upstream = createServer((req, res) => res.end("ok"));
const target = await start(upstream);
await burst([target], 1000);
const baseline = await burst([target], 10000);
console.log("baseline", baseline);
try {
  for (const size of [1, 2, 3, 4, 5]) {
    const clients = [],
      servers = [],
      urls = [],
      namespace = randomUUID();
    const p = {
      mode: "log",
      limit: 100,
      ms: 60000,
      by: "ip",
      failure: "closed",
    };
    try {
      for (let i = 0; i < size; i++) {
        const c = createClient({ url, disableOfflineQueue: true });
        c.on("error", () => {});
        await c.connect();
        clients.push(c);
        const limiter = new Limiter(c, namespace);
        if (i === 0)
          for (const mode of modes) {
            const values = await Promise.all(
              Array.from({ length: 20 }, () =>
                limiter.take("smoke", { ...p, mode, limit: 7, ms: 86400000 }),
              ),
            );
            assert.equal(values.filter((v) => v[0]).length, 7);
          }
        const { app } = gateway(limiter, () => p, target);
        servers.push(app);
        urls.push(await start(app));
      }
      const accuracy = await burst(urls, 500);
      assert.equal(accuracy.accepted, 100);
      p.limit = 20000;
      await burst(urls, 1000);
      const speed = await burst(urls, 10000);
      assert.equal(speed.accepted, 10000);
      console.log(
        [
          size,
          accuracy.accepted,
          speed.rps,
          (speed.p50 - baseline.p50).toFixed(2),
          (speed.p99 - baseline.p99).toFixed(2),
        ].join(" | "),
      );
    } finally {
      servers.forEach((s) => s.close());
      clients.forEach((c) => c.destroy());
    }
  }
} finally {
  upstream.close();
}
