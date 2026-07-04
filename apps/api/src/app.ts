import Fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { config } from './config.js';
import { db } from './db.js';
import { registerAuth } from './auth.js';
import { registerErrorHandler } from './errors.js';
import { authRoutes } from './routes/auth.routes.js';
import { projectRoutes } from './routes/projects.routes.js';
import { queueRoutes } from './routes/queues.routes.js';
import { jobRoutes } from './routes/jobs.routes.js';
import { operationsRoutes } from './routes/operations.routes.js';

export async function buildApp() {
  const app = Fastify({
    logger: { level: config.LOG_LEVEL },
    requestIdHeader: 'x-request-id',
    genReqId: (request) => request.headers['x-request-id']?.toString() ?? crypto.randomUUID()
  });

  await app.register(cors, { origin: config.CORS_ORIGIN.split(',').map((value) => value.trim()) });
  await app.register(sensible);
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'PulseQueue Distributed Scheduler API',
        version: '1.0.0',
        description: 'REST API for projects, queues, jobs, workers and metrics.'
      },
      components: {
        securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } }
      }
    }
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  await registerAuth(app);
  registerErrorHandler(app);

  app.get('/health', async (_request, reply) => {
    try {
      await db.query('SELECT 1');
      return { status: 'ok', database: 'connected', timestamp: new Date().toISOString() };
    } catch {
      return reply.status(503).send({ status: 'unhealthy', database: 'disconnected' });
    }
  });

  await app.register(authRoutes, { prefix: '/api/v1/auth' });
  await app.register(async (protectedApp) => {
    protectedApp.addHook('onRequest', protectedApp.authenticate);
    await protectedApp.register(projectRoutes, { prefix: '/projects' });
    await protectedApp.register(queueRoutes, { prefix: '/queues' });
    await protectedApp.register(jobRoutes, { prefix: '/jobs' });
    await protectedApp.register(operationsRoutes);
  }, { prefix: '/api/v1' });

  app.addHook('onClose', async () => db.end());
  return app;
}
