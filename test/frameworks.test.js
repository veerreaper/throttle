import test from "node:test";
import assert from "node:assert/strict";
import Express from "express";
import Koa from "koa";
import { once } from "node:events";
import { express, koa, Limiter } from "../limiter.js";
const rule = { by: "ip", ms: 60000, mode: "log", limit: 1, failure: "closed" };
for (const framework of ["Express", "Koa"])
  test(framework + " middleware over HTTP", async (t) => {
    const app = framework === "Express" ? Express() : new Koa();
    if (framework === "Express") {
      app.use(express(new Limiter(), rule, (req) => req.ip));
      app.get("/", (req, res) => res.send("ok"));
    } else {
      app.use(koa(new Limiter(), rule, (ctx) => ctx.ip));
      app.use((ctx) => (ctx.body = "ok"));
    }
    const s = app.listen(0, "127.0.0.1");
    await once(s, "listening");
    t.after(() => s.close());
    const url = "http://127.0.0.1:" + s.address().port;
    assert.equal(await (await fetch(url)).text(), "ok");
    const blocked = await fetch(url);
    assert.equal(blocked.status, 429);
    assert.ok(blocked.headers.get("Retry-After"));
  });
