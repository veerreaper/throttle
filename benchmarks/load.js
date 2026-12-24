import { once } from "node:events";
import assert from "node:assert/strict";
export async function start(s) {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return "http://127.0.0.1:" + s.address().port;
}
export async function burst(urls, n, concurrency = 32) {
  let next = 0,
    accepted = 0;
  const times = [];
  const start = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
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
