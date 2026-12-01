# URL Shortener with Redis Caching, Rate Limiting and a Background Job Queue

[![CI](https://github.com/sirireddymale/url-shortener-queue/actions/workflows/ci.yml/badge.svg)](https://github.com/sirireddymale/url-shortener-queue/actions/workflows/ci.yml)

A backend service that shortens URLs, redirects visitors fast using a Redis cache, protects itself with rate limiting, and records every click in the background through a job queue. It ships with automated tests, CI, and a Prometheus and Grafana monitoring dashboard, and everything runs with one command through Docker Compose.

## Motivation

I wanted to go beyond tutorial-style projects and learn how real backend systems stay fast and reliable. A URL shortener looks simple, but it forces real design decisions:

- Redirects are the most frequent operation, so they must be fast.
- Every click should be recorded, but recording must never slow a redirect down.
- A public endpoint needs protection from clients that send too many requests.
- A system you cannot measure is a system you cannot improve, so it needs monitoring and load tests.

I built this project to learn caching, queues, rate limiting, containerization, testing and observability by solving those problems in one system.

## Features

- Create short links with base62 codes and HTTP 302 redirects
- Redis cache-aside for fast redirects
- Sliding-window rate limiting (Redis sorted set + Lua script)
- Asynchronous click tracking with a BullMQ queue, retries and failed-job storage
- Prometheus metrics and a Grafana dashboard (latency, throughput, cache hit ratio, queue depth)
- k6 load tests with measured results
- 10 automated tests, run on every push with GitHub Actions
- One-command setup with Docker Compose

## Architecture

```mermaid
flowchart LR
    U[User / k6] --> A[API - Express]
    A -->|1. check cache| R[(Redis cache)]
    A -->|2. on cache miss| P[(PostgreSQL)]
    A -->|3. enqueue click| Q[(Redis queue - BullMQ)]
    Q --> W[Worker]
    W -->|4. save click| P
    A -.->|rate limit check| R
    A -->|/metrics| PR[Prometheus]
    PR --> G[Grafana]
```

1. **Shorten:** the URL is validated and saved in PostgreSQL. Its auto-increment ID is converted to a short base62 code.
2. **Redirect:** the API checks Redis first. On a miss it reads PostgreSQL, caches the result for one hour, and redirects with HTTP 302.
3. **Track clicks:** the API adds a job to a queue and redirects immediately. A separate worker saves the click, so the redirect never waits for a database write.
4. **Protect:** each request is checked against a per-IP sliding window, and the API returns 429 when the limit is exceeded.
5. **Observe:** the API exposes `/metrics`, Prometheus scrapes it, and Grafana plots it.

## Tech stack and why I chose each part

| Technology | Why I used it |
|---|---|
| Node.js + Express | Simple and fast to build with, and well suited to I/O-heavy APIs |
| PostgreSQL | Reliable relational storage for links and clicks, with an index on short codes |
| Redis (cache) | In-memory lookups are far faster than a database query on the hot redirect path |
| Redis (rate limiting) | A sorted set gives an exact sliding window, and a Lua script keeps the check atomic |
| BullMQ | Job queue on Redis with retries, exponential backoff and failed-job storage |
| Docker + Docker Compose | One command starts the API, worker, database, Redis, Prometheus and Grafana |
| Jest + Supertest | Unit and integration tests against a real database and Redis |
| GitHub Actions | Runs the tests automatically on every push |
| Prometheus + Grafana | Metrics collection and dashboards, so performance is measured, not guessed |
| k6 | Load testing to measure throughput and latency under load |

## Key design decisions

- **Base62 from the database ID:** every ID is unique, so every code is unique. There are no collisions and no retry logic. Seven characters give about 3.5 trillion codes.
- **HTTP 302, not 301:** browsers cache 301 redirects permanently, so repeat visits would skip the server and clicks would not be counted.
- **Cache-aside with a one-hour expiry:** popular links are served from memory, and the expiry limits how stale the cache can get.
- **Sliding window, not a fixed counter:** a fixed window allows a double burst across a window boundary. A sliding window counts exactly the last 60 seconds, and the Lua script makes the check-and-update atomic.
- **Queue for click tracking:** the redirect never waits for the database. If the worker is slow or down, clicks wait in the queue. Failed jobs retry up to 5 times with exponential backoff and are kept for inspection.
- **Fail-open rate limiter:** if Redis is unreachable, requests are allowed instead of taking the site down.
- **Multi-stage, non-root Docker image:** smaller image and a reduced blast radius.

## API

| Method | Path | Description |
|---|---|---|
| POST | `/shorten` | Body: `{"url": "https://example.com"}`. Returns `{ code, short_url }` |
| GET | `/:code` | Redirects (302) to the original URL |
| GET | `/stats/:code` | Number of recorded clicks |
| GET | `/health` | Health check |
| GET | `/metrics` | Prometheus metrics |

Default limits per IP: 20 shorten requests and 600 redirects per minute. Over the limit returns `429` with `Retry-After` and `X-RateLimit-*` headers.

## Run it locally

Requirements: [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Git.

```bash
git clone https://github.com/sirireddymale/url-shortener-queue.git
cd url-shortener-queue
docker compose up --build -d
```

Create a short link (PowerShell):

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/shorten -ContentType "application/json" -Body '{"url":"https://example.com"}'
```

Or with curl:

```bash
curl -X POST http://localhost:3000/shorten -H "Content-Type: application/json" -d '{"url":"https://example.com"}'
```

Open `http://localhost:3000/1` to be redirected and `http://localhost:3000/stats/1` to see the click count.

| Service | URL |
|---|---|
| API | http://localhost:3000 |
| Prometheus | http://localhost:9090 |
| Grafana | http://localhost:3001 (login: admin / admin) |

Stop everything with `docker compose down`.

## Tests

With the containers running:

```powershell
$env:DATABASE_URL="postgres://app:app@localhost:5432/shortener"
$env:REDIS_URL="redis://localhost:6379"
cd app
npm install
npm test
```

The 10 tests cover base62 encoding, input validation, shortening, redirects, 404 handling and rate-limit headers. They also run automatically on GitHub Actions for every push.

## Monitoring

Prometheus scrapes the API every 5 seconds, and the Grafana dashboard shows p95 latency, requests per second, cache hit ratio, error rate and queue depth.

![Grafana dashboard](docs/grafana-dashboard.png)

## Load test results

Tested with [k6](https://k6.io) on my laptop, ramping from 0 to 300 virtual users over 3 minutes (30s to 50 users, 1m to 200, 1m to 300, 30s ramp-down). All traffic was redirects spread across 50 short links, with rate limits raised so the test was not throttled.

| Configuration | Requests/sec | Avg latency | p95 latency | Total requests | Error rate |
|---|---|---|---|---|---|
| Redis cache OFF | 706 | 217 ms | 406 ms | 127,535 | 0% |
| Redis cache ON | 1,381 | 111 ms | 203 ms | 249,461 | 0% |

**Result:** caching roughly doubled throughput (about 1.96x) and cut p95 latency in half, with zero failed requests.

**Caveats:** k6, the API, worker, PostgreSQL, Redis, Prometheus and Grafana all ran on the same machine under Docker Desktop. The test sends requests with no pauses, so latencies reflect a saturated system. These numbers show the relative improvement from caching, not production capacity. The cache hit ratio is close to 100% after warm-up because the test only uses 50 links.

![k6 results](docs/k6-results.png)

## Project structure

```
url-shortener-queue/
├── app/
│   ├── src/
│   │   ├── app.js          # routes and middleware
│   │   ├── server.js       # starts the API
│   │   ├── worker.js       # processes click jobs
│   │   ├── queue.js        # BullMQ queue setup
│   │   ├── rateLimit.js    # sliding-window limiter (Redis + Lua)
│   │   ├── metrics.js      # Prometheus metrics
│   │   ├── base62.js       # ID to short-code encoding
│   │   ├── db.js           # PostgreSQL connection
│   │   └── redis.js        # Redis connection
│   ├── test/               # Jest tests
│   └── Dockerfile
├── db/init.sql             # database schema
├── monitoring/             # Prometheus config
├── loadtest/               # k6 script
├── docs/                   # screenshots
├── docker-compose.yml
└── .github/workflows/ci.yml
```

## Limitations

- Rate limiting is per IP, so users behind the same network share a limit.
- Cached links can be up to one hour stale after a change.
- Single PostgreSQL and Redis instance, with no replication.
- No user accounts or custom short codes yet.
- Load test numbers come from one laptop, not a production environment.

## Roadmap

- [ ] Publish the Docker image to Docker Hub
- [ ] Deploy to a live URL with HTTPS
- [ ] Custom short codes and link expiry
- [ ] Per-user rate limits with API keys

## Author

**Siri Reddy Maale**
[GitHub](https://github.com/sirireddymale) · [LinkedIn](https://linkedin.com/in/siri-reddy-maale)