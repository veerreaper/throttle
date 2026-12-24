import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { cpus } from "node:os";
import { burst, start } from "./load.js";
if (!process.env.REDIS_URL) throw Error("Provide isolated Redis");
const upstream = createServer((req, res) => res.end("ok"));
const target = await start(upstream);
const command = async (workers, mode) =>
  Promise.all(
    workers.map((w) => {
      const result = once(w, "message", { signal: AbortSignal.timeout(10000) });
      w.send(mode);
      return result;
    }),
  );
console.log("hardware", cpus()[0].model, process.platform, process.version);
try {
  await burst([target], 1000);
  const base = await burst([target], 10000);
  console.log("direct ms", base.p50, base.p99);
  for (const n of [1, 2, 3, 4, 5]) {
    const workers = [],
      urls = [],
      id = randomUUID();
    try {
      await Promise.all(
        Array.from({ length: n }, async () => {
          const worker = fork(new URL("./worker.js", import.meta.url), [], {
            env: { ...process.env, TARGET: target, RUN_ID: id },
          });
          workers.push(worker);
          const [url] = await once(worker, "message", {
            signal: AbortSignal.timeout(20000),
          });
          urls.push(url);
        }),
      );
      const check = await burst(urls, 500);
      assert.equal(check.accepted, 100);
      await command(workers, "load");
      await burst(urls, 1000);
      let peak = 0;
      for (const concurrency of [8, 32, 64]) {
        const result = await burst(urls, 10000, concurrency);
        assert.equal(result.accepted, 10000);
        peak = Math.max(peak, result.rps);
        if (concurrency === 32)
          console.log(
            "independent",
            n,
            check.accepted,
            result.rps,
            (result.p50 - base.p50).toFixed(2),
            (result.p99 - base.p99).toFixed(2),
          );
      }
      console.log("peak observed", n, peak);
      await command(workers, "disconnect");
      assert.equal((await burst(urls, 32)).accepted, 0);
      for (const mode of ["open", "local"]) {
        await command(workers, mode);
        assert.equal((await burst(urls, 32)).accepted, 32);
      }
    } finally {
      workers.forEach((w) => w.kill());
    }
  }
} finally {
  upstream.close();
}
