import { z } from 'zod';

export interface JobContext {
  jobId: string;
  attempt: number;
  signal: AbortSignal;
  log(level: 'debug' | 'info' | 'warn' | 'error', message: string, context?: Record<string, unknown>): Promise<void>;
}

export type JobHandler = (payload: Record<string, unknown>, context: JobContext) => Promise<unknown>;

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new Error('Job aborted'));
    }, { once: true });
  });

const echo: JobHandler = async (payload, context) => {
  await context.log('info', 'Echo handler started', { keys: Object.keys(payload) });
  return { echo: payload, handledAt: new Date().toISOString() };
};

const http: JobHandler = async (payload, context) => {
  const input = z.object({
    url: z.string().url(),
    method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'),
    headers: z.record(z.string()).default({}),
    body: z.unknown().optional()
  }).parse(payload);
  const target = new URL(input.url);
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Only HTTP(S) targets are supported');
  await context.log('info', 'Sending HTTP request', { method: input.method, host: target.host });
  const response = await fetch(input.url, {
    method: input.method,
    headers: { 'content-type': 'application/json', ...input.headers },
    body: input.body === undefined || input.method === 'GET' ? undefined : JSON.stringify(input.body),
    signal: context.signal
  });
  const body = (await response.text()).slice(0, 100_000);
  if (!response.ok) throw new Error(`HTTP target returned ${response.status}: ${body.slice(0, 500)}`);
  return { status: response.status, body };
};

const report: JobHandler = async (payload, context) => {
  const input = z.object({
    reportName: z.string().default('Untitled report'),
    simulatedDurationMs: z.number().int().min(10).max(30_000).default(500)
  }).parse(payload);
  await context.log('info', 'Generating report', { reportName: input.reportName });
  await sleep(input.simulatedDurationMs, context.signal);
  return { reportName: input.reportName, rows: Math.floor(Math.random() * 10_000), generatedAt: new Date().toISOString() };
};

const email: JobHandler = async (payload, context) => {
  const input = z.object({
    to: z.string().email(),
    subject: z.string().min(1),
    body: z.string().default('')
  }).parse(payload);
  await context.log('info', 'Simulating email delivery', { to: input.to, subject: input.subject });
  await sleep(100, context.signal);
  return { messageId: crypto.randomUUID(), accepted: [input.to] };
};

export const handlers: Record<string, JobHandler> = { echo, http, report, email };
