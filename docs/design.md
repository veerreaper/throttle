# Policy and deployment guide

The gateway reloads policy.json once per second and keeps the last valid version on parse errors. Set POLICY to override its path. Set EDIT_POLICY=1 only in a trusted local demo to enable dashboard saves. Changes to mode, identity, limit or window start a distinct quota. Keep files synchronized across replicas.

|mode|space per identity|burst behavior|
|---|---|---|
|fixed|constant|up to two windows across a boundary|
|log|linear in limit|exact rolling admission with stable clock|
|counter|constant|approximate weighted previous window|
|token|constant|full capacity then continuous refill|
|leaky|constant|continuous drain, reject overflow instead of queueing|

Token and leaky use the same admission math, storing occupied capacity. Each Redis Lua evaluation reads Redis TIME and updates one expiring key atomically. Shared clock avoids host offset, but Redis time jumps or failover can change window behavior. Use TLS and an isolated database with restricted credentials. No Redis URL selects local-only operation. With Redis configured, failure can be closed (deny), open (allow) or local (independent per-process fallback). Degraded admission can exceed shared limits. Offline queueing is disabled. Network stalls can still delay responses.

Set by to ip (socket address), route (literal path), key or tier. For the latter two set CLIENTS to a private JSON map from opaque x-api-key values to tier names. A tier shares a single bucket. Do not put real credentials in policy.json. Route mode lets distinct paths consume independent limits. IP mode sees the immediate peer. Headers include RateLimit-Limit, RateLimit-Remaining and RateLimit-Reset (estimated seconds to the next capacity event, conservative for weighted counters). HTTP 429 adds Retry-After in seconds.

Import Limiter, express or koa from limiter.js. Pass a connected Redis client to new Limiter(client). Register express(limiter, policy, req => req.ip) in Express or koa(limiter, policy, ctx => ctx.ip) in Koa after configuring trusted proxies.

The dashboard and Prometheus /metrics share the private ADMIN_PORT, separate from PORT. The dashboard shows sampled counts and an estimate for the most recent bucket. Top identifiers are process-local pseudonyms. Burst simulation is disabled with an upstream. Never expose the admin port to untrusted users. The proxy forwards only Accept and returns upstream content type. Use a dedicated origin.

Each Redis decision has a one-second application deadline. A late command may still consume quota on the server. Never retry a timed-out decrement blindly.

Run `node benchmarks/processes.js` with REDIS_URL set to a dedicated Redis test instance for the separate-process workload. It launches independent Node processes, tests the same rolling window, compares direct and proxy latency at concurrency 32, then reports the highest observed aggregate throughput among concurrency 8, 32 and 64. It disconnects each Redis client and verifies all three failure policies. This simulates lost connections without shutting down a shared service.
