# Database design

## Entity relationship diagram

![PulseQueue entity relationship diagram](assets/er-diagram.png)

## Normalization

The operational schema is in third normal form:

- user, organization and membership data are separated so a user can belong to multiple organizations;
- retry policies are reusable project-owned records instead of repeated queue columns;
- recurring definitions are separate from concrete job occurrences;
- immutable attempt history is separated from the job's current state;
- high-volume logs and heartbeats are append-only child tables;
- DLQ metadata is separate from the job while retaining the original job as the canonical record.

JSONB is used only for variable handler payloads, results, structured logs and metrics. Relational fields used for filtering, ordering or integrity remain typed columns.

## Keys and constraints

- UUID primary keys allow IDs to be generated without a central sequence and are safe to expose in APIs.
- `worker_heartbeats` and `job_logs` use `bigserial` because they are high-volume, internal append-only streams.
- Foreign keys encode ownership and prevent orphaned operational data.
- enum types constrain lifecycle values at the database boundary.
- check constraints enforce positive concurrency, valid attempt counts and sensible retry limits.
- unique project/queue names and organization/project slugs keep resource addressing deterministic.
- the partial unique idempotency index permits many null keys while preventing duplicate keyed submissions.

## Cascading behavior

| Relationship | Delete action | Reason |
|---|---|---|
| Organization → project | CASCADE | organization removal owns its complete data tree |
| Project → queue/policy | CASCADE | these resources have no meaning outside the project |
| Queue → job/schedule/DLQ | CASCADE | queue data is an owned aggregate |
| Job → execution/log/dependency | CASCADE | attempt history belongs to the job |
| Worker → job/execution | SET NULL | preserve job history if worker metadata is removed |
| User → created jobs/schedules | SET NULL | retain operational records after account deletion |
| Policy → queue | SET NULL | a queue can fall back to worker defaults |

Production deletion endpoints should use soft-delete and retention workflows even though the physical schema has explicit cascade behavior.

## Index strategy

### Claim hot path

`jobs_claim_idx(queue_id, priority DESC, scheduled_for, created_at)` is partial on claimable statuses. It remains much smaller than a full-table index and supports due-job ordering.

### Operations UI

- `jobs(status, created_at DESC)` supports status filters and recent-job browsing.
- `job_executions(job_id, attempt DESC)` supports a job's timeline.
- `job_logs(job_id, created_at)` supports ordered log retrieval.
- `worker_heartbeats(worker_id, recorded_at DESC)` supports recent health history.
- `dead_letter_entries(queue_id, dead_lettered_at DESC)` supports DLQ inspection.

### Scheduler

`scheduled_jobs(next_run_at) WHERE enabled = true` makes the due-definition lookup efficient.

## Concurrency and isolation

The claim function relies on normal `READ COMMITTED` transactions and row locks. `FOR UPDATE SKIP LOCKED` gives each worker a different candidate. No distributed lock service is necessary for job ownership.

The claim query also locks the selected queue row. This serializes only the brief capacity check for a given queue, making its global concurrency and per-minute rate limits strict across worker replicas. Other queues remain independently claimable, so unrelated workloads do not block each other.

## Retention and partitioning

- Heartbeats should be pruned after seven days; a helper function is included.
- Logs and executions can be range-partitioned by month when they reach tens of millions of rows.
- Completed jobs can move to archive partitions after the compliance retention period.
- Vacuum and analyze settings should be tuned for frequent job status updates.
