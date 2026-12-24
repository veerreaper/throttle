import { createClient } from "redis";
import { cpus } from "node:os";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { gateway } from "../server.js";
import { Limiter, modes } from "../limiter.js";
import { createServer } from "node:http";
const url = process.env.REDIS_URL;
if (!url) throw Error("Use an isolated test Redis via REDIS_URL");
console.log(cpus()[0].model, process.platform, process.version);
async function start(s) {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return "http://127.0.0.1:" + s.address().port;
}
async function burst(urls, n) {
  let next = 0,
    accepted = 0;
  const times = [];
  const start = performance.now();
  await Promise.all(
    Array.from({ length: 32 }, async () => {
      while (next < n) {
        const url = urls[next++ % urls.length],
          at = performance.now();
        const r = await fetch(url);
        await r.text();
        assert.ok([200, 429].includes(r.status));
        if (r.ok) accepted++;
        times.push(performance.now() - at);
      }
    }),
  );
  const rps = Math.round((n * 1000) / (performance.now() - start));
  times.sort((a, b) => a - b);
  return {
    accepted,
    rps,
    p50: times[Math.ceil(n * 0.5) - 1],
    p99: times[Math.ceil(n * 0.99) - 1],
  };
}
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
