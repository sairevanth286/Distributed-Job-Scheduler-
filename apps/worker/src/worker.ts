import os from 'node:os';
import pino from 'pino';
import { config, workerIdentity } from './config.js';
import { db, transaction } from './db.js';
import { handlers } from './handlers.js';
import { calculateRetryDelayMs, type RetryPolicy } from './retry.js';
import { materializeDueSchedules } from './scheduler.js';

interface ClaimedJob {
  job_id: string;
  execution_id: string;
  queue_id: string;
  job_name: string;
  task_type: string;
  payload: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
}

const log = pino({ level: config.LOG_LEVEL, base: { service: 'worker', worker: config.WORKER_NAME } });

export class Worker {
  private id = '';
  private draining = false;
  private active = new Map<string, Promise<void>>();
  private pollTimer?: NodeJS.Timeout;
  private heartbeatTimer?: NodeJS.Timeout;
  private maintenanceTimer?: NodeJS.Timeout;

  async start(): Promise<void> {
    this.id = await this.register();
    await this.recoverAbandonedJobs();
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), config.HEARTBEAT_INTERVAL_MS);
    this.maintenanceTimer = setInterval(() => void this.maintenance(), 15_000);
    await this.heartbeat();
    await this.poll();
    log.info({ workerId: this.id, concurrency: config.WORKER_CONCURRENCY }, 'Worker started');
  }

  async shutdown(signal: string): Promise<void> {
    if (this.draining) return;
    this.draining = true;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    if (this.maintenanceTimer) clearInterval(this.maintenanceTimer);
    log.info({ signal, activeJobs: this.active.size }, 'Graceful shutdown: draining active jobs');
    await db.query(`UPDATE workers SET status = 'DRAINING' WHERE id = $1`, [this.id]);
    await Promise.allSettled(this.active.values());
    await db.query(
      `UPDATE workers SET status = 'OFFLINE', active_jobs = 0, stopped_at = now(), last_heartbeat_at = now() WHERE id = $1`,
      [this.id]
    );
    await db.end();
    log.info('Worker stopped cleanly');
  }

  private async register(): Promise<string> {
    const result = await db.query(
      `INSERT INTO workers(name, hostname, process_id, concurrency, version, metadata)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (name) DO UPDATE SET
         hostname = EXCLUDED.hostname, process_id = EXCLUDED.process_id,
         concurrency = EXCLUDED.concurrency, status = 'ONLINE',
         active_jobs = 0, version = EXCLUDED.version, started_at = now(),
         stopped_at = NULL, last_heartbeat_at = now(), metadata = EXCLUDED.metadata
       RETURNING id`,
      [config.WORKER_NAME, workerIdentity.hostname, workerIdentity.processId,
       config.WORKER_CONCURRENCY, '1.0.0', { platform: process.platform, node: process.version }]
    );
    return result.rows[0].id;
  }

  private async poll(): Promise<void> {
    if (this.draining) return;
    try {
      while (!this.draining && this.active.size < config.WORKER_CONCURRENCY) {
        const result = await db.query<ClaimedJob>('SELECT * FROM claim_next_job($1)', [this.id]);
        const job = result.rows[0];
        if (!job) break;
        const promise = this.execute(job)
          .catch((error) => log.error({ err: error, jobId: job.job_id }, 'Unexpected execution finalization error'))
          .finally(() => this.active.delete(job.job_id));
        this.active.set(job.job_id, promise);
      }
    } catch (error) {
      log.error({ err: error }, 'Polling failed');
    } finally {
      if (!this.draining) this.pollTimer = setTimeout(() => void this.poll(), config.POLL_INTERVAL_MS);
    }
  }

  private async execute(job: ClaimedJob): Promise<void> {
    const started = performance.now();
    const handler = handlers[job.task_type];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.JOB_TIMEOUT_MS);
    const jobLog = async (level: 'debug' | 'info' | 'warn' | 'error', message: string, context = {}) => {
      await db.query(
        `INSERT INTO job_logs(job_id, execution_id, level, message, context) VALUES ($1,$2,$3,$4,$5)`,
        [job.job_id, job.execution_id, level, message, context]
      );
    };

    try {
      if (!handler) throw new Error(`No handler registered for task type "${job.task_type}"`);
      await transaction(async (client) => {
        await client.query(
          `UPDATE jobs SET status = 'RUNNING', started_at = now()
           WHERE id = $1 AND worker_id = $2 AND status = 'CLAIMED'`,
          [job.job_id, this.id]
        );
        await client.query(
          `UPDATE job_executions SET status = 'RUNNING', started_at = now() WHERE id = $1`,
          [job.execution_id]
        );
      });
      await jobLog('info', 'Job execution started', { attempt: job.attempt, worker: config.WORKER_NAME });
      const result = await handler(job.payload, {
        jobId: job.job_id,
        attempt: job.attempt,
        signal: controller.signal,
        log: jobLog
      });
      const duration = Math.round(performance.now() - started);
      await transaction(async (client) => {
        await client.query(
          `UPDATE jobs SET status = 'COMPLETED', result = $2, completed_at = now() WHERE id = $1`,
          [job.job_id, result]
        );
        await client.query(
          `UPDATE job_executions SET status = 'SUCCEEDED', result = $2, finished_at = now(),
                                     duration_ms = $3, metrics = $4 WHERE id = $1`,
          [job.execution_id, result, duration, { hostname: os.hostname() }]
        );
        await client.query(
          `INSERT INTO job_logs(job_id, execution_id, level, message, context)
           VALUES ($1,$2,'info','Job completed successfully',$3)`,
          [job.job_id, job.execution_id, { durationMs: duration }]
        );
      });
      log.info({ jobId: job.job_id, duration }, 'Job completed');
    } catch (error) {
      await this.handleFailure(job, error, Math.round(performance.now() - started), controller.signal.aborted);
    } finally {
      clearTimeout(timeout);
    }
  }

  private async handleFailure(job: ClaimedJob, error: unknown, duration: number, timedOut: boolean): Promise<void> {
    const err = error instanceof Error ? error : new Error(String(error));
    const code = timedOut ? 'JOB_TIMEOUT' : 'HANDLER_ERROR';
    const policyResult = await db.query(
      `SELECT rp.strategy, rp.initial_delay_seconds, rp.max_delay_seconds,
              rp.backoff_multiplier, rp.jitter
       FROM queues q LEFT JOIN retry_policies rp ON rp.id = q.retry_policy_id
       WHERE q.id = $1`,
      [job.queue_id]
    );
    const row = policyResult.rows[0] ?? {};
    const policy: RetryPolicy = {
      strategy: row.strategy ?? 'EXPONENTIAL',
      initialDelaySeconds: row.initial_delay_seconds ?? 5,
      maxDelaySeconds: row.max_delay_seconds ?? 3600,
      backoffMultiplier: Number(row.backoff_multiplier ?? 2),
      jitter: row.jitter ?? true
    };
    const shouldRetry = job.attempt < job.max_attempts;
    const delay = shouldRetry ? calculateRetryDelayMs(job.attempt, policy) : 0;

    await transaction(async (client) => {
      await client.query(
        `UPDATE job_executions SET status = $2, error_code = $3, error_message = $4,
                                   error_stack = $5, finished_at = now(), duration_ms = $6
         WHERE id = $1`,
        [job.execution_id, timedOut ? 'TIMED_OUT' : 'FAILED', code, err.message, err.stack, duration]
      );
      if (shouldRetry) {
        await client.query(
          `UPDATE jobs SET status = 'RETRYING', scheduled_for = now() + ($2 || ' milliseconds')::interval,
                           failed_at = now(), error_code = $3, error_message = $4, worker_id = NULL
           WHERE id = $1`,
          [job.job_id, delay, code, err.message]
        );
        await client.query(
          `INSERT INTO job_logs(job_id, execution_id, level, message, context)
           VALUES ($1,$2,'warn','Execution failed; retry scheduled',$3)`,
          [job.job_id, job.execution_id, { attempt: job.attempt, delayMs: delay, error: err.message }]
        );
      } else {
        await client.query(
          `UPDATE jobs SET status = 'DEAD_LETTERED', failed_at = now(),
                           error_code = $2, error_message = $3 WHERE id = $1`,
          [job.job_id, code, err.message]
        );
        await client.query(
          `INSERT INTO dead_letter_entries(job_id, queue_id, final_error_code, final_error_message,
                                           attempts, payload_snapshot)
           SELECT id, queue_id, $2, $3, attempt, payload FROM jobs WHERE id = $1
           ON CONFLICT (job_id) DO UPDATE SET final_error_code = EXCLUDED.final_error_code,
             final_error_message = EXCLUDED.final_error_message, attempts = EXCLUDED.attempts,
             dead_lettered_at = now()`,
          [job.job_id, code, err.message]
        );
        await client.query(
          `INSERT INTO job_logs(job_id, execution_id, level, message, context)
           VALUES ($1,$2,'error','Job moved to dead letter queue',$3)`,
          [job.job_id, job.execution_id, { attempt: job.attempt, error: err.message }]
        );
      }
    });
    log.warn({ jobId: job.job_id, err, shouldRetry, delay }, 'Job execution failed');
  }

  private async heartbeat(): Promise<void> {
    if (!this.id) return;
    try {
      const memoryMb = process.memoryUsage().rss / 1024 / 1024;
      await transaction(async (client) => {
        await client.query(
          `UPDATE workers SET status = $2, active_jobs = $3, last_heartbeat_at = now() WHERE id = $1`,
          [this.id, this.draining ? 'DRAINING' : 'ONLINE', this.active.size]
        );
        await client.query(
          `INSERT INTO worker_heartbeats(worker_id, active_jobs, memory_mb) VALUES ($1,$2,$3)`,
          [this.id, this.active.size, memoryMb]
        );
      });
    } catch (error) {
      log.error({ err: error }, 'Heartbeat failed');
    }
  }

  private async maintenance(): Promise<void> {
    try {
      const created = await materializeDueSchedules();
      if (created) log.info({ created }, 'Materialized recurring jobs');
      await this.recoverAbandonedJobs();
    } catch (error) {
      log.error({ err: error }, 'Maintenance tick failed');
    }
  }

  private async recoverAbandonedJobs(): Promise<void> {
    const count = await transaction(async (client) => {
      const stale = await client.query(
        `SELECT j.id FROM jobs j JOIN workers w ON w.id = j.worker_id
         WHERE j.status IN ('CLAIMED','RUNNING')
           AND w.last_heartbeat_at < now() - interval '45 seconds'
         FOR UPDATE OF j SKIP LOCKED`
      );
      if (!stale.rowCount) return 0;
      const ids = stale.rows.map((row) => row.id);
      await client.query(
        `UPDATE job_executions SET status = 'FAILED', error_code = 'WORKER_LOST',
             error_message = 'Worker heartbeat expired', finished_at = now(),
             duration_ms = greatest(0, extract(epoch FROM (now() - coalesce(started_at, claimed_at))) * 1000)::int
         WHERE job_id = ANY($1::uuid[]) AND status IN ('CLAIMED','RUNNING')`,
        [ids]
      );
      await client.query(
        `UPDATE jobs SET status = 'RETRYING', worker_id = NULL, scheduled_for = now(),
                         error_code = 'WORKER_LOST', error_message = 'Worker heartbeat expired'
         WHERE id = ANY($1::uuid[])`,
        [ids]
      );
      return ids.length;
    });
    if (count) log.warn({ count }, 'Recovered abandoned jobs');
  }
}
