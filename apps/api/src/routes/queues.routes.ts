import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { db } from '../db.js';
import { AppError } from '../errors.js';

const queueSchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().min(1).max(80).regex(/^[a-zA-Z0-9._-]+$/),
  description: z.string().max(500).optional(),
  priority: z.number().int().min(-1000).max(1000).default(0),
  concurrencyLimit: z.number().int().min(1).max(10_000).default(5),
  rateLimitPerMinute: z.number().int().positive().nullable().optional()
});

const patchSchema = z.object({
  description: z.string().max(500).nullable().optional(),
  priority: z.number().int().min(-1000).max(1000).optional(),
  concurrencyLimit: z.number().int().min(1).max(10_000).optional(),
  rateLimitPerMinute: z.number().int().positive().nullable().optional()
}).refine((value) => Object.keys(value).length > 0, 'At least one field is required');

export const queueRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', async (request) => {
    const query = z.object({ projectId: z.string().uuid().optional() }).parse(request.query);
    const params: unknown[] = [request.user.organizationId];
    let projectFilter = '';
    if (query.projectId) {
      params.push(query.projectId);
      projectFilter = `AND p.id = $${params.length}`;
    }
    const result = await db.query(
      `SELECT q.*, p.name AS project_name,
              count(j.id) FILTER (WHERE j.status IN ('QUEUED','SCHEDULED','RETRYING'))::int AS pending,
              count(j.id) FILTER (WHERE j.status IN ('CLAIMED','RUNNING'))::int AS running,
              count(j.id) FILTER (WHERE j.status = 'COMPLETED' AND j.completed_at > now() - interval '24 hours')::int AS completed_24h,
              count(j.id) FILTER (WHERE j.status IN ('FAILED','DEAD_LETTERED') AND j.failed_at > now() - interval '24 hours')::int AS failed_24h
       FROM queues q
       JOIN projects p ON p.id = q.project_id
       LEFT JOIN jobs j ON j.queue_id = q.id
       WHERE p.organization_id = $1 ${projectFilter}
       GROUP BY q.id, p.name ORDER BY p.name, q.priority DESC, q.name`,
      params
    );
    return { data: result.rows };
  });

  app.post('/', async (request, reply) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const input = queueSchema.parse(request.body);
    const project = await db.query(
      `SELECT id FROM projects WHERE id = $1 AND organization_id = $2`,
      [input.projectId, request.user.organizationId]
    );
    if (!project.rowCount) throw new AppError(404, 'NOT_FOUND', 'Project not found');

    const policy = await db.query(
      `SELECT id FROM retry_policies WHERE project_id = $1 ORDER BY created_at LIMIT 1`,
      [input.projectId]
    );
    const result = await db.query(
      `INSERT INTO queues(project_id, retry_policy_id, name, description, priority, concurrency_limit, rate_limit_per_minute)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [input.projectId, policy.rows[0]?.id, input.name, input.description, input.priority, input.concurrencyLimit, input.rateLimitPerMinute]
    );
    return reply.status(201).send(result.rows[0]);
  });

  app.patch('/:id', async (request) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const input = patchSchema.parse(request.body);
    const current = await ownedQueue(id, request.user.organizationId);
    const result = await db.query(
      `UPDATE queues SET
        description = COALESCE($2, description),
        priority = COALESCE($3, priority),
        concurrency_limit = COALESCE($4, concurrency_limit),
        rate_limit_per_minute = CASE WHEN $5::boolean THEN $6 ELSE rate_limit_per_minute END
       WHERE id = $1 RETURNING *`,
      [current.id, input.description, input.priority, input.concurrencyLimit,
       Object.hasOwn(input, 'rateLimitPerMinute'), input.rateLimitPerMinute]
    );
    return result.rows[0];
  });

  app.post('/:id/:action', async (request) => {
    if (request.user.role === 'VIEWER') throw new AppError(403, 'FORBIDDEN', 'Insufficient role');
    const { id, action } = z.object({
      id: z.string().uuid(),
      action: z.enum(['pause', 'resume'])
    }).parse(request.params);
    await ownedQueue(id, request.user.organizationId);
    const state = action === 'pause' ? 'PAUSED' : 'ACTIVE';
    const result = await db.query(`UPDATE queues SET state = $2 WHERE id = $1 RETURNING *`, [id, state]);
    return result.rows[0];
  });
};

async function ownedQueue(id: string, organizationId: string) {
  const result = await db.query(
    `SELECT q.* FROM queues q JOIN projects p ON p.id = q.project_id
     WHERE q.id = $1 AND p.organization_id = $2`,
    [id, organizationId]
  );
  if (!result.rowCount) throw new AppError(404, 'NOT_FOUND', 'Queue not found');
  return result.rows[0];
}
