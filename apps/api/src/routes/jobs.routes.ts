import type { FastifyPluginAsync } from 'fastify';
import { CronExpressionParser } from 'cron-parser';
import { z } from 'zod';
import { db, inTransaction } from '../db.js';
import { AppError } from '../errors.js';

const taskTypes = ['echo', 'http', 'report', 'email'] as const;
const baseJob = z.object({
  queueId: z.string().uuid(),
  name: z.string().min(1).max(160),
  taskType: z.enum(taskTypes),
  payload: z.record(z.unknown()).default({}),
  priority: z.number().int().min(-1000).max(1000).default(0),
  maxAttempts: z.number().int().min(1).max(100).optional(),
  idempotencyKey: z.string().min(1).max(200).optional(),
  dependsOn: z.array(z.string().uuid()).max(50).default([])
});

const createSchema = z.discriminatedUnion('scheduleType', [
  baseJob.extend({ scheduleType: z.literal('immediate') }),
  baseJob.extend({ scheduleType: z.literal('delayed'), delaySeconds: z.number().int().min(1).max(31_536_000) }),
  baseJob.extend({ scheduleType: z.literal('scheduled'), scheduledFor: z.string().datetime() }),
  baseJob.extend({
    scheduleType: z.literal('recurring'),
    cronExpression: z.string().min(5).max(100),
    timezone: z.string().min(1).max(80).default('UTC')
  })
]);

const batchSchema = z.object({
  queueId: z.string().uuid(),
  namePrefix: z.string().min(1).max(100),
  taskType: z.enum(taskTypes),
  jobs: z.array(z.object({
    payload: z.record(z.unknown()),
    idempotencyKey: z.string().min(1).max(200).optional(),
    priority: z.number().int().min(-1000).max(1000).default(0)
  })).min(1).max(500),
  maxAttempts: z.number().int().min(1).max(100).optional()
});

export const jobRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', async (request) => {
    const query = z.object({
      page: z.coerce.number().int().positive().default(1),
      limit: z.coerce.number().int().min(1).max(100).default(25),
      status: z.enum(['QUEUED','SCHEDULED','CLAIMED','RUNNING','COMPLETED','RETRYING','FAILED','DEAD_LETTERED','CANCELLED']).optional(),
      queueId: z.string().uuid().optional(),
      batchId: z.string().uuid().optional(),
      search: z.string().max(100).optional()
    }).parse(request.query);

    const conditions = ['p.organization_id = $1'];
    const params: unknown[] = [request.user.organizationId];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      conditions.push(sql.replace('?', `$${params.length}`));
    };
    if (query.status) add('j.status = ?', query.status);
    if (query.queueId) add('j.queue_id = ?', query.queueId);
    if (query.batchId) add('j.batch_id = ?', query.batchId);
    if (query.search) add('(j.name ILIKE ? OR j.id::text = ?)', `%${query.search}%`);

    // The search expression has two placeholders, so handle it explicitly.
    if (query.search) {
      conditions.pop();
      const valueIndex = params.length;
      conditions.push(`(j.name ILIKE $${valueIndex} OR j.id::text = $${valueIndex})`);
    }

    const count = await db.query(
      `SELECT count(*)::int AS total FROM jobs j
       JOIN queues q ON q.id = j.queue_id JOIN projects p ON p.id = q.project_id
       WHERE ${conditions.join(' AND ')}`,
      params
    );
    params.push(query.limit, (query.page - 1) * query.limit);
    const rows = await db.query(
      `SELECT j.id, j.name, j.task_type, j.status, j.priority, j.attempt, j.max_attempts,
              j.scheduled_for, j.started_at, j.completed_at, j.created_at, j.batch_id,
              q.id AS queue_id, q.name AS queue_name, w.name AS worker_name
       FROM jobs j
       JOIN queues q ON q.id = j.queue_id
       JOIN projects p ON p.id = q.project_id
       LEFT JOIN workers w ON w.id = j.worker_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY j.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return {
      data: rows.rows,
      pagination: { page: query.page, limit: query.limit, total: count.rows[0].total }
    };
  });

  app.post('/', async (request, reply) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const input = createSchema.parse(request.body);
    const queue = await getOwnedQueue(input.queueId, request.user.organizationId);

    if (input.scheduleType === 'recurring') {
      let next: Date;
      try {
        next = CronExpressionParser.parse(input.cronExpression, {
          tz: input.timezone,
          currentDate: new Date()
        }).next().toDate();
      } catch {
        throw new AppError(400, 'INVALID_CRON', 'Cron expression or timezone is invalid');
      }
      const result = await db.query(
        `INSERT INTO scheduled_jobs(queue_id, name, task_type, payload, cron_expression, timezone,
                                    priority, next_run_at, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [input.queueId, input.name, input.taskType, input.payload, input.cronExpression,
         input.timezone, input.priority, next, request.user.userId]
      );
      return reply.status(201).send({ type: 'recurring', scheduledJob: result.rows[0] });
    }

    let scheduledFor = new Date();
    if (input.scheduleType === 'delayed') scheduledFor = new Date(Date.now() + input.delaySeconds * 1000);
    if (input.scheduleType === 'scheduled') scheduledFor = new Date(input.scheduledFor);
    const status = scheduledFor.getTime() > Date.now() ? 'SCHEDULED' : 'QUEUED';
    const maxAttempts = input.maxAttempts ?? queue.max_attempts ?? 3;

    const job = await inTransaction(async (client) => {
      if (input.idempotencyKey) {
        const existing = await client.query(
          `SELECT * FROM jobs WHERE queue_id = $1 AND idempotency_key = $2`,
          [input.queueId, input.idempotencyKey]
        );
        if (existing.rowCount) return { row: existing.rows[0], existed: true };
      }
      const result = await client.query(
        `INSERT INTO jobs(queue_id, name, task_type, payload, status, priority, max_attempts,
                          scheduled_for, idempotency_key, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [input.queueId, input.name, input.taskType, input.payload, status, input.priority,
         maxAttempts, scheduledFor, input.idempotencyKey, request.user.userId]
      );
      for (const dependencyId of input.dependsOn) {
        const dependency = await client.query(
          `SELECT j.id FROM jobs j JOIN queues q ON q.id = j.queue_id
           JOIN projects p ON p.id = q.project_id
           WHERE j.id = $1 AND p.organization_id = $2`,
          [dependencyId, request.user.organizationId]
        );
        if (!dependency.rowCount) throw new AppError(400, 'INVALID_DEPENDENCY', `Dependency ${dependencyId} was not found`);
        await client.query(
          `INSERT INTO job_dependencies(job_id, depends_on_job_id) VALUES ($1, $2)`,
          [result.rows[0].id, dependencyId]
        );
      }
      return { row: result.rows[0], existed: false };
    });
    return reply.status(job.existed ? 200 : 201).send({ ...job.row, idempotentReplay: job.existed });
  });

  app.post('/batch', async (request, reply) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const input = batchSchema.parse(request.body);
    const queue = await getOwnedQueue(input.queueId, request.user.organizationId);
    const batchId = crypto.randomUUID();
    const created = await inTransaction(async (client) => {
      const ids: string[] = [];
      for (let index = 0; index < input.jobs.length; index += 1) {
        const item = input.jobs[index]!;
        const result = await client.query(
          `INSERT INTO jobs(queue_id, batch_id, name, task_type, payload, priority, max_attempts,
                            idempotency_key, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (queue_id, idempotency_key) WHERE idempotency_key IS NOT NULL
           DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
           RETURNING id`,
          [input.queueId, batchId, `${input.namePrefix} #${index + 1}`, input.taskType,
           item.payload, item.priority, input.maxAttempts ?? queue.max_attempts ?? 3,
           item.idempotencyKey, request.user.userId]
        );
        ids.push(result.rows[0].id);
      }
      return ids;
    });
    return reply.status(201).send({ batchId, count: created.length, jobIds: created });
  });

  app.get('/:id', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const job = await getOwnedJob(id, request.user.organizationId);
    const [executions, logs, dependencies] = await Promise.all([
      db.query(`SELECT * FROM job_executions WHERE job_id = $1 ORDER BY attempt DESC`, [id]),
      db.query(`SELECT * FROM job_logs WHERE job_id = $1 ORDER BY created_at ASC LIMIT 1000`, [id]),
      db.query(
        `SELECT d.depends_on_job_id AS id, j.name, j.status
         FROM job_dependencies d JOIN jobs j ON j.id = d.depends_on_job_id WHERE d.job_id = $1`,
        [id]
      )
    ]);
    return { ...job, executions: executions.rows, logs: logs.rows, dependencies: dependencies.rows };
  });

  app.post('/:id/retry', async (request) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const job = await getOwnedJob(id, request.user.organizationId);
    if (!['FAILED', 'DEAD_LETTERED', 'CANCELLED'].includes(job.status)) {
      throw new AppError(409, 'INVALID_STATE', `Cannot retry a ${job.status} job`);
    }
    return inTransaction(async (client) => {
      const result = await client.query(
        `UPDATE jobs SET status = 'QUEUED', scheduled_for = now(), worker_id = NULL,
                         claimed_at = NULL, started_at = NULL, completed_at = NULL,
                         failed_at = NULL, error_code = NULL, error_message = NULL
         WHERE id = $1 RETURNING *`,
        [id]
      );
      await client.query(
        `UPDATE dead_letter_entries SET retried_at = now(), retried_by = $2 WHERE job_id = $1`,
        [id, request.user.userId]
      );
      return result.rows[0];
    });
  });

  app.post('/:id/cancel', async (request) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const job = await getOwnedJob(id, request.user.organizationId);
    if (!['QUEUED', 'SCHEDULED', 'RETRYING'].includes(job.status)) {
      throw new AppError(409, 'INVALID_STATE', `Cannot cancel a ${job.status} job`);
    }
    const result = await db.query(
      `UPDATE jobs SET status = 'CANCELLED', completed_at = now() WHERE id = $1 RETURNING *`,
      [id]
    );
    return result.rows[0];
  });
};

async function getOwnedQueue(id: string, organizationId: string) {
  const result = await db.query(
    `SELECT q.*, rp.max_attempts FROM queues q
     JOIN projects p ON p.id = q.project_id
     LEFT JOIN retry_policies rp ON rp.id = q.retry_policy_id
     WHERE q.id = $1 AND p.organization_id = $2`,
    [id, organizationId]
  );
  if (!result.rowCount) throw new AppError(404, 'NOT_FOUND', 'Queue not found');
  return result.rows[0];
}

async function getOwnedJob(id: string, organizationId: string) {
  const result = await db.query(
    `SELECT j.*, q.name AS queue_name, p.name AS project_name, w.name AS worker_name
     FROM jobs j JOIN queues q ON q.id = j.queue_id
     JOIN projects p ON p.id = q.project_id
     LEFT JOIN workers w ON w.id = j.worker_id
     WHERE j.id = $1 AND p.organization_id = $2`,
    [id, organizationId]
  );
  if (!result.rowCount) throw new AppError(404, 'NOT_FOUND', 'Job not found');
  return result.rows[0];
}
