# System architecture

PulseQueue uses a database-centric scheduler. PostgreSQL is both the source of truth and the coordination mechanism, so a queue broker is not required for correctness.

![PulseQueue system architecture](assets/architecture-overview.png)

## Components

### API service

The API is stateless and can be replicated. JWT claims carry the user, organization and role. Every project-scoped query joins through `projects.organization_id`; this prevents one tenant from reading another tenant's queues or jobs. The service validates all write payloads with Zod and returns a stable error envelope.

### Worker service

Each worker registers a stable name and exposes its current capacity through database heartbeats. A worker fills its local concurrency slots by calling `claim_next_job(worker_id)`. Execution is separated from claiming, and each attempt receives its own `job_executions` row.

### Scheduler

Recurring definitions live in `scheduled_jobs`. Every maintenance tick selects one due definition with `FOR UPDATE SKIP LOCKED`, creates a concrete job using an occurrence-specific idempotency key, then advances `next_run_at` in the same transaction. Multiple scheduler instances are therefore safe.

### Web console

The React dashboard uses short polling. This is simpler to deploy than WebSockets, works through standard proxies and remains adequate for an operations dashboard at assignment scale. Query caching avoids unnecessary requests.

## Atomic claim flow

![Atomic job claim flow](assets/atomic-claim-flow.png)

The database function performs selection, row locking, status transition, attempt increment and execution-row creation in one transaction. `SKIP LOCKED` lets other workers continue instead of blocking behind a claimed row.

## Job lifecycle

![PulseQueue job lifecycle](assets/job-lifecycle.png)

## Failure handling

- **Worker crash:** after 45 seconds without a heartbeat, claimed/running jobs are returned to `RETRYING`.
- **Handler timeout:** the worker aborts the handler and records a `TIMED_OUT` execution.
- **Transient failure:** a policy calculates fixed, linear or exponential delay; optional full jitter prevents synchronized retries.
- **Permanent failure:** the final attempt stores a payload snapshot and error in the DLQ.
- **API restart:** safe because all durable state is in PostgreSQL.
- **Duplicate client submission:** a unique `(queue_id, idempotency_key)` partial index returns the existing job.
- **Cron race:** schedule row locking plus an occurrence idempotency key prevents duplicate materialization.

## Scaling model

- API replicas are stateless.
- Worker replicas scale horizontally; each has configurable local concurrency.
- Queue concurrency is enforced globally by the claim function.
- Queue priority plus job priority determines ordering.
- The next scale boundary would be queue sharding by project or queue hash across database partitions.
