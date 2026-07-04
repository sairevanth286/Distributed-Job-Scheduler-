import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { db, inTransaction } from '../db.js';
import { AppError } from '../errors.js';

const createSchema = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(500).optional()
});

const slugify = (value: string) =>
  value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export const projectRoutes: FastifyPluginAsync = async (app) => {
  app.get('/', async (request) => {
    const { organizationId } = request.user;
    const result = await db.query(
      `SELECT p.*,
              count(DISTINCT q.id)::int AS queue_count,
              count(DISTINCT j.id) FILTER (WHERE j.status IN ('QUEUED','SCHEDULED','RETRYING'))::int AS pending_jobs
       FROM projects p
       LEFT JOIN queues q ON q.project_id = p.id
       LEFT JOIN jobs j ON j.queue_id = q.id
       WHERE p.organization_id = $1
       GROUP BY p.id ORDER BY p.created_at DESC`,
      [organizationId]
    );
    return { data: result.rows };
  });

  app.post('/', async (request, reply) => {
    if (request.user.role === 'VIEWER') {
      throw new AppError(403, 'FORBIDDEN', 'Viewer role cannot create projects');
    }
    const input = createSchema.parse(request.body);
    const project = await inTransaction(async (client) => {
      const result = await client.query(
        `INSERT INTO projects(organization_id, name, slug, description)
         VALUES ($1, $2, $3, $4) RETURNING *`,
        [request.user.organizationId, input.name, `${slugify(input.name)}-${crypto.randomUUID().slice(0, 4)}`, input.description]
      );
      const row = result.rows[0];
      const policy = await client.query(
        `INSERT INTO retry_policies(project_id, name, strategy, max_attempts, initial_delay_seconds)
         VALUES ($1, 'Default exponential', 'EXPONENTIAL', 3, 5) RETURNING id`,
        [row.id]
      );
      await client.query(
        `INSERT INTO queues(project_id, retry_policy_id, name, description)
         VALUES ($1, $2, 'default', 'Default project queue')`,
        [row.id, policy.rows[0].id]
      );
      return row;
    });
    return reply.status(201).send(project);
  });

  app.get('/:id', async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const result = await db.query(
      `SELECT * FROM projects WHERE id = $1 AND organization_id = $2`,
      [id, request.user.organizationId]
    );
    if (!result.rowCount) throw new AppError(404, 'NOT_FOUND', 'Project not found');
    return result.rows[0];
  });
};
