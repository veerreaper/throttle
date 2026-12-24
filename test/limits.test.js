import test from "node:test";
import assert from "node:assert/strict";
import { Limiter, modes, validate, express, koa } from "../limiter.js";
import { gateway } from "../server.js";
import { once } from "node:events";
const p = { limit: 5, ms: 1000, mode: "token", failure: "closed", by: "ip" };
for (const mode of modes)
  test(mode + " burst, bounds and refill", async () => {
    for (let n = 1; n <= 25; n++) {
      const limiter = new Limiter();
      const rule = { ...p, mode, limit: n };
      const values = await Promise.all(
        Array.from({ length: n * 2 }, () => limiter.take("client", rule, 0)),
      );
      assert.equal(values.filter((v) => v[0]).length, n);
      assert.equal((await limiter.take("client", rule, 2001))[0], 1);
    }
  });
test("Redis errors respect policy", async () => {
  for (const failure of ["open", "closed", "local"]) {
    const limiter = new Limiter({
      isReady: true,
      eval: async () => {
        throw Error();
      },
    });
    const result = await limiter.take("k", { ...p, failure });
    assert.equal(result[3], failure);
    assert.equal(result[0], Number(failure !== "closed"));
  }
});
test("reject invalid config", () =>
  assert.throws(() => validate({ ...p, ms: 0 })));
test("HTTP headers and status", async (t) => {
  const { app } = gateway(new Limiter(), () => ({ ...p, mode: "log" }));
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  t.after(() => app.close());
  const url = "http://127.0.0.1:" + app.address().port;
  const responses = await Promise.all(
    Array.from({ length: 12 }, () => fetch(url)),
  );
  assert.equal(responses.filter((r) => r.ok).length, 5);
  assert.ok(responses.find((r) => r.status === 429).headers.get("Retry-After"));
});
test("middleware advances permitted requests", async () => {
  let n = 0;
  await express(new Limiter(), p, () => 1)({}, { set() {} }, () => n++);
  await koa(new Limiter(), p, () => 1)({ set() {} }, () => n++);
  assert.equal(n, 2);
});
