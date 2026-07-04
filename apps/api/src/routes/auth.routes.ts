import type { FastifyPluginAsync } from 'fastify';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, inTransaction } from '../db.js';
import { AppError } from '../errors.js';

const registerSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(8).max(72),
  displayName: z.string().min(2).max(80),
  organizationName: z.string().min(2).max(100)
});

const loginSchema = z.object({
  email: z.string().email().transform((value) => value.toLowerCase()),
  password: z.string().min(1)
});

const slugify = (value: string) =>
  value.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

export const authRoutes: FastifyPluginAsync = async (app) => {
  app.post('/register', async (request, reply) => {
    const input = registerSchema.parse(request.body);
    const passwordHash = await bcrypt.hash(input.password, 12);

    const account = await inTransaction(async (client) => {
      const user = await client.query(
        `INSERT INTO users(email, password_hash, display_name)
         VALUES ($1, $2, $3) RETURNING id, email, display_name`,
        [input.email, passwordHash, input.displayName]
      );
      const slug = `${slugify(input.organizationName)}-${crypto.randomUUID().slice(0, 6)}`;
      const organization = await client.query(
        `INSERT INTO organizations(name, slug) VALUES ($1, $2) RETURNING id, name, slug`,
        [input.organizationName, slug]
      );
      await client.query(
        `INSERT INTO organization_members(organization_id, user_id, role)
         VALUES ($1, $2, 'OWNER')`,
        [organization.rows[0].id, user.rows[0].id]
      );
      return { user: user.rows[0], organization: organization.rows[0], role: 'OWNER' as const };
    });

    const token = app.jwt.sign({
      userId: account.user.id,
      organizationId: account.organization.id,
      role: account.role,
      email: account.user.email
    }, { expiresIn: '12h' });

    return reply.status(201).send({ ...account, token });
  });

  app.post('/login', async (request) => {
    const input = loginSchema.parse(request.body);
    const result = await db.query(
      `SELECT u.id, u.email, u.password_hash, u.display_name,
              o.id AS organization_id, o.name AS organization_name, om.role
       FROM users u
       JOIN organization_members om ON om.user_id = u.id
       JOIN organizations o ON o.id = om.organization_id
       WHERE u.email = $1
       ORDER BY om.created_at ASC LIMIT 1`,
      [input.email]
    );
    const account = result.rows[0];
    if (!account || !(await bcrypt.compare(input.password, account.password_hash))) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
    }

    const token = app.jwt.sign({
      userId: account.id,
      organizationId: account.organization_id,
      role: account.role,
      email: account.email
    }, { expiresIn: '12h' });

    return {
      token,
      user: { id: account.id, email: account.email, displayName: account.display_name },
      organization: { id: account.organization_id, name: account.organization_name },
      role: account.role
    };
  });
};
