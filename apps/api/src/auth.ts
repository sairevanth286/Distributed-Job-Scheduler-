import type { FastifyInstance, FastifyRequest } from 'fastify';
import fastifyJwt from '@fastify/jwt';
import { config } from './config.js';

export interface TokenPayload {
  userId: string;
  organizationId: string;
  role: 'OWNER' | 'ADMIN' | 'DEVELOPER' | 'VIEWER';
  email: string;
}

export async function registerAuth(app: FastifyInstance): Promise<void> {
  await app.register(fastifyJwt, { secret: config.JWT_SECRET });
  app.decorate('authenticate', async function authenticate(request: FastifyRequest) {
    await request.jwtVerify<TokenPayload>();
  });
}
