# Design decisions and trade-offs

## 1. PostgreSQL as queue and source of truth

**Decision:** coordinate job claims in PostgreSQL with row locking.

**Why:** the assignment already requires a rich relational model. Keeping job state and claim ownership in one transactional system avoids a database/broker dual-write problem. `SKIP LOCKED` is a proven work-queue primitive and easy to demonstrate locally.

**Trade-off:** a dedicated broker can offer lower latency and greater event throughput. At very high scale, PulseQueue would keep PostgreSQL as the source of truth and publish an outbox event to Kafka/SQS for wake-up delivery.

## 2. At-least-once execution with idempotency

**Decision:** provide at-least-once execution, not claim exactly-once side effects.

**Why:** a worker can complete an external side effect and crash before committing success. No generic scheduler can make that external operation and its own database transaction atomic. PulseQueue prevents duplicate claims but documents that handlers must be idempotent.

**Controls:** submission idempotency keys, occurrence keys for cron jobs, per-attempt records, deterministic handler keys and retry history.

## 3. Database claim function

**Decision:** place the critical claim algorithm in a SQL function.

**Why:** selection and state transition stay inseparable. Queue pause, due time, dependency state, rate limit, global concurrency and ordering are evaluated at the ownership boundary, not in application code after a race.

**Trade-off:** SQL is less portable. This project deliberately chooses PostgreSQL-specific correctness over database neutrality.

## 4. Separate API and worker processes

**Decision:** use independent deployable processes in one monorepo.

**Why:** HTTP traffic and background workloads scale differently. A long job cannot starve the API event loop, and workers can be rolled or scaled without restarting the control plane.

## 5. Registered handlers instead of arbitrary scripts

**Decision:** allow only named worker handlers.

**Why:** arbitrary shell or JavaScript execution would turn a scheduler API into remote code execution. Registered handlers are testable, versioned and can validate payloads. The example HTTP handler is useful but needs an outbound allowlist in an internet-facing deployment.

## 6. Polling dashboard

**Decision:** use two-to-five-second HTTP polling.

**Why:** it is reliable through normal infrastructure, easy to cache and sufficient for an operational view. It also keeps the API stateless.

**Trade-off:** WebSockets would reduce update latency and repeated reads. A production enhancement would publish job events through PostgreSQL `LISTEN/NOTIFY` or a broker to a WebSocket gateway.

## 7. Retry strategy and full jitter

**Decision:** support fixed, linear and exponential backoff; enable full jitter by default.

**Why:** different downstream failures need different pacing. Jitter avoids a thundering herd when thousands of jobs fail on the same dependency and become eligible together.

## 8. Heartbeats and orphan recovery

**Decision:** workers update a current heartbeat and append heartbeat history. Any worker may recover jobs from a worker silent for 45 seconds.

**Why:** the current row enables cheap health checks while history supports diagnostics. `SKIP LOCKED` on recovery allows multiple maintenance loops safely.

**Trade-off:** a long network partition can cause an original worker and a recovery worker to overlap. Handler idempotency remains mandatory; a fencing token would strengthen this at additional complexity.

## 9. Multi-tenancy

**Decision:** every resource belongs to an organization through its project.

**Why:** organization scope is included in every API lookup rather than trusting resource IDs. Roles prevent viewers from mutating state.

**Future hardening:** PostgreSQL Row-Level Security, refresh tokens, API keys scoped to projects, audit trails and invitation flows.

## 10. Logs in PostgreSQL

**Decision:** store structured execution logs in the relational database for this project.

**Why:** it gives a complete inspectable demonstration with no extra dependency.

**Trade-off:** high-volume production logs belong in an append-optimized system such as OpenSearch or Loki. The job record would retain pointers and summary data.
