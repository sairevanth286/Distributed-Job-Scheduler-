# Evaluation criteria mapping

Use this as a demo and viva checklist.

| Criterion | Marks | Evidence in PulseQueue |
|---|---:|---|
| System Architecture | 20 | separate stateless API, scalable worker pool, React console, PostgreSQL coordination, Docker Compose, architecture and lifecycle diagrams |
| Database Design | 20 | normalized 14-table schema, explicit PK/FK/cascade rules, enums/checks, partial and covering indexes, ER diagram, JSONB used only for variable data |
| Backend Engineering | 20 | JWT auth, organization isolation, project/queue management, five scheduling modes, batches, Zod validation, pagination/filtering, structured errors, logs |
| Reliability & Concurrency | 15 | atomic `SKIP LOCKED` claim, global queue limits, rate limiting, retries with jitter, DLQ, idempotency, heartbeats, stale-job recovery, graceful shutdown, handler timeouts |
| Frontend & UX | 10 | responsive operations console, live health and throughput, queue pause/resume, job explorer/details/logs, worker cards, project creation, enqueue form |
| API Design | 5 | versioned resource routes, lifecycle action endpoints, stable error envelope, HTTP status codes, API reference and Swagger UI |
| Documentation | 5 | setup guide, architecture diagram, ER diagram, API guide, database rationale, trade-offs and production notes |
| Testing | 5 | API health test, retry-policy unit suite, strict TypeScript compilation and CI |

## Suggested five-minute demonstration

1. Start the Docker stack and sign in with the seeded account.
2. Show the architecture diagram and the atomic claim SQL function.
3. Open Queues and explain priority, global concurrency, rate limits and pause/resume.
4. Create one immediate echo job and inspect its execution logs and result.
5. Create a delayed job and a recurring cron definition.
6. Submit a failing HTTP job to demonstrate retries and eventual DLQ.
7. Scale workers and show that each job has only one claim attempt row.
8. Stop a worker during a long report job, wait for heartbeat expiry and show recovery.
9. Finish with the ER diagram and explain attempt history versus current job state.

## Important engineering statement

Say this clearly during review:

> PulseQueue provides atomic ownership and at-least-once execution. Exactly-once external side effects require idempotent handlers because a worker can crash after the side effect but before recording completion.

That distinction demonstrates distributed-systems maturity.
