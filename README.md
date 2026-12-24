# Throttle

![throttle local demo](docs/demo.gif)


[![CI](https://github.com/veerreaper/throttle/actions/workflows/ci.yml/badge.svg)](https://github.com/veerreaper/throttle/actions/workflows/ci.yml)

A Node gateway and middleware library with Redis-coordinated limits and a live local dashboard.

Independent counters multiply a limit as replicas appear. Outages force a choice between availability and enforcement. A shared policy makes that decision explicit.

## Quickstart

Use Node 24.

```sh
npm ci
npm test
npm run dev
```

Visit http://127.0.0.1:8081 and simulate a burst. The sample endpoint runs on port 8080. For distributed operation set REDIS_URL to an isolated Redis database. Configure UPSTREAM to a trusted HTTP origin for GET and HEAD forwarding. See [policy and deployment guide](docs/design.md).

```mermaid
flowchart LR
 Client --> Gateway --> Limiter
 Limiter --> Redis
 Limiter --> Local
 Gateway --> Upstream
 Dashboard --> Gateway
```

## Evidence

Eleven local tests cover fake clocks, bounded bursts, HTTP responses, middleware and injected failures. Run `node benchmarks/run.js` with REDIS_URL set to an isolated Redis 7.4.2 instance. The script checks Lua burst bounds for each mode, then sends 500 requests against a shared rolling limit of 100 and 10,000 allowed proxy requests at concurrency 32 for each of one through five listeners. It prints aggregate requests per second and p50 and p99 differences versus direct upstream requests in milliseconds.

Listeners use independent clients within one process. This is a repeatable integration workload. It does not measure saturation or cross-host failover. See CI logs for individual runs.

## Limits

Local development release. Loopback listeners, one policy per instance, trusted upstream and no TLS termination. No general-purpose authentication, request bodies, persistent dashboard history or automatic policy distribution. Deploy behind a reviewed boundary only after adding appropriate controls and testing failover.

### Warm benchmark

[CI run 51542586567](https://github.com/veerreaper/throttle/actions/runs/51542586567) used Linux, AMD EPYC 7763, Node 24.24.0 and Redis 7.4.2. Each direct and proxied workload warmed up with 1,000 requests. Direct baseline p50 was 4.84 ms and p99 was 15.80 ms. Differences include proxy forwarding, Redis and local scheduling.

|Listeners|Admitted of 500|Aggregate req/s|Added p50 ms|Added p99 ms|
|---:|---:|---:|---:|---:|
|1|100|2602|6.12|12.65|
|2|100|2782|5.66|9.97|
|3|100|2791|5.69|9.03|
|4|100|2807|5.67|9.35|
|5|100|2761|5.97|9.90|
