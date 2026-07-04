# PulseQueue — Distributed Job Scheduler

PulseQueue is a production-inspired distributed scheduling platform built for the intern assignment. It supports authenticated organizations, projects and queues; immediate, delayed, scheduled, recurring and batch jobs; multiple concurrent workers; atomic PostgreSQL claims; configurable retries; execution logs; worker heartbeats; dead-letter handling; and a responsive operations dashboard.

## What is included

- **API:** Fastify + TypeScript REST service with JWT authentication, validation, tenant isolation, pagination, filtering, structured errors and request logging.
- **Worker:** independent TypeScript process with `FOR UPDATE SKIP LOCKED` claims, concurrency controls, heartbeats, graceful shutdown, stale-worker recovery and handler timeouts.
- **Database:** PostgreSQL 16 normalized schema, indexes, constraints, triggers, migrations and seed data.
- **Dashboard:** React + Vite responsive console with live polling, throughput charts, queue controls, job explorer, logs, worker status and job creation.
- **Reliability:** idempotency keys, retry policies, jittered backoff, DLQ, workflow dependencies, atomic cron materialization and rate limiting.
- **Engineering:** Docker Compose, unit/API tests, CI workflow, diagrams, API reference and design decisions.

## Quick start with Docker

Requirements: Docker Desktop with Compose.

```bash
cp .env.example .env
docker compose up --build -d
docker compose exec api node apps/api/dist/scripts/seed.js
```

Open:

- Dashboard: <http://localhost:5173>
- API health: <http://localhost:4000/health>
- Interactive API docs: <http://localhost:4000/docs>

Demo account:

```text
Email:    demo@pulsequeue.dev
Password: DemoPass123!
```

To stop the stack:

```bash
docker compose down
```

Use `docker compose down -v` only when you deliberately want to delete the database volume.
To run more workers, use `docker compose up -d --scale worker=3`; container hostnames provide unique worker identities.

## Local development

Requirements: Node.js 22.13+, pnpm 11+, PostgreSQL 16+.

```bash
cp .env.example .env
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The development command starts the API, worker and dashboard together. To scale workers:

```bash
WORKER_NAME=worker-2 pnpm --filter @scheduler/worker dev
```

Each worker name must be unique.

## Common commands

| Command | Purpose |
|---|---|
| `pnpm dev` | Run API, worker and web app |
| `pnpm build` | Compile every workspace |
| `pnpm test` | Run automated tests |
| `pnpm lint` | Strict TypeScript verification |
| `pnpm db:migrate` | Apply pending SQL migrations |
| `pnpm db:seed` | Add a demo organization, project and queues |

## Supported handlers

Workers intentionally execute a registered handler instead of arbitrary code.

| Handler | Example payload |
|---|---|
| `echo` | `{"message":"hello"}` |
| `email` | `{"to":"dev@example.com","subject":"Welcome","body":"Hello"}` |
| `report` | `{"reportName":"Daily orders","simulatedDurationMs":500}` |
| `http` | `{"url":"https://example.com/hook","method":"POST","body":{"orderId":"42"}}` |

Add new handlers in `apps/worker/src/handlers.ts`, register them in the `handlers` map, and expose the allowed type in the API job schema.

## Repository map

```text
apps/
  api/       Authentication, projects, queues, jobs, metrics and migrations
  worker/    Polling, claiming, execution, retries, heartbeats and scheduling
  web/       React operations dashboard
database/
  migrations/  PostgreSQL schema and atomic claim function
docs/
  architecture.md
  database-design.md
  api.md
  design-decisions.md
  evaluation-checklist.md
```

## Documentation

- [Architecture and runtime flows](docs/architecture.md)
- [Database design and ER diagram](docs/database-design.md)
- [REST API reference](docs/api.md)
- [Design decisions and trade-offs](docs/design-decisions.md)
- [Evaluation criteria mapping](docs/evaluation-checklist.md)
- [Submission-ready technical documentation PDF](docs/PulseQueue_Technical_Documentation.pdf)

## Production notes

Before public deployment:

1. Store secrets in a managed secret store and rotate `JWT_SECRET`.
2. Put the API behind TLS and a reverse proxy.
3. Add an allowlist or private-network block to the generic HTTP handler to prevent SSRF.
4. Use a connection pooler such as PgBouncer when scaling many workers.
5. Export logs and metrics to an observability platform.
6. Run migrations as a dedicated release step, not from multiple replicas.
7. Configure database backups, point-in-time recovery and alerting.

## License

Built as an educational intern assignment. No third-party source code is copied into the repository.

# Distributed-Job-Scheduler-
