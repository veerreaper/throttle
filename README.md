# Throttle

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

Nine local tests cover fake clocks, bounded bursts, HTTP responses, middleware and injected failures. Run `node benchmarks/run.js` with REDIS_URL set to an isolated Redis 7.4.2 instance. The script checks Lua burst bounds for each mode, then sends 500 requests against a shared rolling limit of 100 and 1,000 allowed proxy requests at concurrency 32 for each of one through five listeners. It prints aggregate requests per second and p50 and p99 differences versus direct upstream requests in milliseconds.

Listeners use independent clients within one process. This is a repeatable integration workload. It does not measure saturation or cross-host failover. See CI logs for individual runs.

## Limits

Local development release. Loopback listeners, one policy per instance, trusted upstream and no TLS termination. No general-purpose authentication, request bodies, persistent dashboard history or automatic policy distribution. Deploy behind a reviewed boundary only after adding appropriate controls and testing failover.
