import { CronExpressionParser } from 'cron-parser';
import type pg from 'pg';
import { transaction } from './db.js';

interface DueSchedule {
  id: string;
  queue_id: string;
  name: string;
  task_type: string;
  payload: Record<string, unknown>;
  cron_expression: string;
  timezone: string;
  priority: number;
  max_attempts: number;
  next_run_at: Date;
  created_by: string | null;
}

export async function materializeDueSchedules(): Promise<number> {
  let created = 0;
  while (created < 100) {
    const didCreate = await transaction(async (client) => materializeOne(client));
    if (!didCreate) break;
    created += 1;
  }
  return created;
}

async function materializeOne(client: pg.PoolClient): Promise<boolean> {
  const due = await client.query<DueSchedule>(
    `SELECT sj.*, coalesce(rp.max_attempts, 3) AS max_attempts
     FROM scheduled_jobs sj
     JOIN queues q ON q.id = sj.queue_id
     LEFT JOIN retry_policies rp ON rp.id = q.retry_policy_id
     WHERE sj.enabled = true AND sj.next_run_at <= now()
     ORDER BY sj.next_run_at FOR UPDATE OF sj SKIP LOCKED LIMIT 1`
  );
  if (!due.rowCount) return false;
  const schedule = due.rows[0]!;
  const occurrence = new Date(schedule.next_run_at);
  const next = CronExpressionParser.parse(schedule.cron_expression, {
    tz: schedule.timezone,
    currentDate: occurrence
  }).next().toDate();
  const idempotencyKey = `schedule:${schedule.id}:${occurrence.toISOString()}`;

  await client.query(
    `INSERT INTO jobs(queue_id, scheduled_job_id, name, task_type, payload, status, priority,
                      max_attempts, scheduled_for, idempotency_key, created_by)
     VALUES ($1,$2,$3,$4,$5,'QUEUED',$6,$7,$8,$9,$10)
     ON CONFLICT (queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
    [schedule.queue_id, schedule.id, schedule.name, schedule.task_type, schedule.payload,
     schedule.priority, schedule.max_attempts, occurrence, idempotencyKey, schedule.created_by]
  );
  await client.query(
    `UPDATE scheduled_jobs SET last_run_at = $2, next_run_at = $3 WHERE id = $1`,
    [schedule.id, occurrence, next]
  );
  return true;
}
