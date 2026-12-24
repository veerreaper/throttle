import { randomUUID, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const lua = readFileSync(new URL("./limit.lua", import.meta.url), "utf8");
export const modes = ["fixed", "log", "counter", "token", "leaky"];
export function validate(p) {
  if (
    !modes.includes(p.mode) ||
    !Number.isInteger(p.limit) ||
    p.limit < 1 ||
    p.limit > 100000 ||
    !Number.isInteger(p.ms) ||
    p.ms < 100 ||
    p.ms > 86400000 ||
    !["open", "closed", "local"].includes(p.failure) ||
    !["key", "ip", "route", "tier"].includes(p.by)
  )
    throw Error("Invalid policy");
  return p;
}
export function localStep(s, p, now) {
  const { limit: n, ms: w, mode } = p;
  now = Math.max(now, s.at ?? now);
  const at = s.at ?? now;
  s.at = now;
  let wait = w - (now % w);
  s.used ??= 0;
  let cost = 0;
  if (mode === "log") {
    s.times ??= [];
    while (s.times.length && s.times[0] <= now - w) s.times.shift();
    const ok = s.times.length < n;
    if (ok) s.times.push(now);
    return [+ok, n - s.times.length, s.times[0] + w - now];
  }
  if (mode === "fixed" || mode === "counter") {
    const diff = Math.floor(now / w) - Math.floor(at / w);
    if (diff) {
      s.prev = diff === 1 ? s.used : 0;
      s.used = 0;
    }
    if (mode === "counter") cost = ((s.prev || 0) * wait) / w;
  } else s.used = Math.max(0, s.used - ((now - at) * n) / w);
  const ok = s.used + cost + 1 <= n;
  if (ok) s.used++;
  const left = n - s.used - cost;
  if (mode === "token" || mode === "leaky")
    wait = Math.ceil(((1 - left) * w) / n);
  if (mode === "counter" && s.used === n) wait += Math.ceil(w / n);
  return [+ok, Math.max(0, Math.floor(left)), Math.max(1, wait)];
}
export class Limiter {
  store = new Map();
  constructor(redis = null, namespace = "throttle") {
    this.redis = redis;
    this.namespace = namespace;
  }
  async take(id, policy, now = Date.now()) {
    const p = validate(policy);
    const key =
      this.namespace +
      ":" +
      createHash("sha256")
        .update(JSON.stringify([p.mode, p.ms, p.limit, p.by, id]))
        .digest("hex");
    if (this.redis) {
      try {
        if (!this.redis.isReady) throw Error();
        let timer;
        try {
          return await Promise.race([
            this.redis.eval(lua, {
              keys: [key],
              arguments: [p.mode, String(p.limit), String(p.ms), randomUUID()],
            }),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(Error("Redis deadline")), 1000);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      } catch {
        if (p.failure === "open") return [1, p.limit, 1, "open"];
        if (p.failure === "closed") return [0, 0, 1000, "closed"];
      }
    }
    if (this.store.size >= 10000) {
      for (const [k, v] of this.store) if (v.until <= now) this.store.delete(k);
      if (!this.store.has(key) && this.store.size >= 10000)
        return [0, 0, 1000, "closed"];
    }
    const state = this.store.get(key) || {};
    state.until = now + 2 * p.ms;
    this.store.set(key, state);
    return [...localStep(state, p, now), "local"];
  }
}
export function headers(p, [ok, left, ms]) {
  return {
    "RateLimit-Limit": String(p.limit),
    "RateLimit-Remaining": String(left),
    "RateLimit-Reset": String(Math.ceil(ms / 1000)),
    ...(!ok ? { "Retry-After": String(Math.ceil(ms / 1000)) } : {}),
  };
}
export const express = (limiter, p, identify) => async (req, res, next) => {
  try {
    const result = await limiter.take(identify(req), p);
    res.set(headers(p, result));
    if (result[0]) return next();
    res.status(429).end();
  } catch (e) {
    next(e);
  }
};
export const koa = (limiter, p, identify) => async (ctx, next) => {
  const result = await limiter.take(identify(ctx), p);
  ctx.set(headers(p, result));
  if (result[0]) return next();
  ctx.status = 429;
};
