import 'dotenv/config';
import os from 'node:os';
import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url().default('postgresql://scheduler:scheduler@localhost:5432/scheduler'),
  WORKER_NAME: z.string().default(`${os.hostname()}-${process.pid}`),
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(1000).default(8),
  POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
  HEARTBEAT_INTERVAL_MS: z.coerce.number().int().min(1000).default(10_000),
  JOB_TIMEOUT_MS: z.coerce.number().int().min(1000).default(300_000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info')
});

export const config = schema.parse(process.env);
export const workerIdentity = { hostname: os.hostname(), processId: process.pid };
