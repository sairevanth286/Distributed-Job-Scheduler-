import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { db } from '../db.js';

export const operationsRoutes: FastifyPluginAsync = async (app) => {
  app.get('/workers', async (request) => {
    const result = await db.query(
      `SELECT w.*,
              CASE WHEN w.last_heartbeat_at < now() - interval '30 seconds'
                   THEN 'OFFLINE' ELSE w.status::text END AS effective_status,
              count(j.id) FILTER (WHERE j.status IN ('CLAIMED','RUNNING'))::int AS actual_active_jobs
       FROM workers w
       LEFT JOIN jobs j ON j.worker_id = w.id
       LEFT JOIN queues q ON q.id = j.queue_id
       LEFT JOIN projects p ON p.id = q.project_id
       WHERE p.organization_id = $1 OR j.id IS NULL
       GROUP BY w.id ORDER BY w.last_heartbeat_at DESC`,
      [request.user.organizationId]
    );
    return { data: result.rows };
  });

  app.get('/metrics/overview', async (request) => {
    const range = z.object({
      hours: z.coerce.number().int().min(1).max(168).default(24)
    }).parse(request.query);
    const params = [request.user.organizationId, range.hours];
    const [counts, latency, throughput, workers] = await Promise.all([
      db.query(
        `SELECT
          count(*) FILTER (WHERE j.status IN ('QUEUED','SCHEDULED','RETRYING'))::int AS pending,
          count(*) FILTER (WHERE j.status IN ('CLAIMED','RUNNING'))::int AS running,
          count(*) FILTER (WHERE j.status = 'COMPLETED' AND j.completed_at > now() - ($2 || ' hours')::interval)::int AS completed,
          count(*) FILTER (WHERE j.status IN ('FAILED','DEAD_LETTERED') AND j.failed_at > now() - ($2 || ' hours')::interval)::int AS failed
         FROM jobs j JOIN queues q ON q.id = j.queue_id
         JOIN projects p ON p.id = q.project_id WHERE p.organization_id = $1`,
        params
      ),
      db.query(
        `SELECT
          round(avg(je.duration_ms))::int AS average_ms,
          percentile_cont(0.95) WITHIN GROUP (ORDER BY je.duration_ms)::int AS p95_ms
         FROM job_executions je JOIN jobs j ON j.id = je.job_id
         JOIN queues q ON q.id = j.queue_id JOIN projects p ON p.id = q.project_id
         WHERE p.organization_id = $1 AND je.finished_at > now() - ($2 || ' hours')::interval`,
        params
      ),
      db.query(
        `WITH buckets AS (
           SELECT generate_series(
             date_trunc('hour', now() - ($2 || ' hours')::interval),
             date_trunc('hour', now()), interval '1 hour'
           ) AS bucket
         )
         SELECT b.bucket,
                count(j.id) FILTER (WHERE p.organization_id = $1 AND j.status = 'COMPLETED')::int AS completed,
                count(j.id) FILTER (WHERE p.organization_id = $1 AND j.status IN ('FAILED','DEAD_LETTERED'))::int AS failed
         FROM buckets b
         LEFT JOIN jobs j ON j.completed_at >= b.bucket AND j.completed_at < b.bucket + interval '1 hour'
         LEFT JOIN queues q ON q.id = j.queue_id
         LEFT JOIN projects p ON p.id = q.project_id
         GROUP BY b.bucket ORDER BY b.bucket`,
        params
      ),
      db.query(
        `SELECT
           count(*) FILTER (WHERE last_heartbeat_at >= now() - interval '30 seconds')::int AS online,
           coalesce(sum(active_jobs) FILTER (WHERE last_heartbeat_at >= now() - interval '30 seconds'), 0)::int AS active_jobs,
           coalesce(sum(concurrency) FILTER (WHERE last_heartbeat_at >= now() - interval '30 seconds'), 0)::int AS capacity
         FROM workers`
      )
    ]);
    const c = counts.rows[0];
    const total = c.completed + c.failed;
    return {
      counts: c,
      successRate: total ? Number(((c.completed / total) * 100).toFixed(1)) : 100,
      latency: latency.rows[0],
      workers: workers.rows[0],
      throughput: throughput.rows
    };
  });
};
