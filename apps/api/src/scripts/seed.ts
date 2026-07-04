import bcrypt from 'bcryptjs';
import { db, inTransaction } from '../db.js';

const passwordHash = await bcrypt.hash('DemoPass123!', 12);

await inTransaction(async (client) => {
  const user = await client.query(
    `INSERT INTO users(email, password_hash, display_name)
     VALUES ('demo@pulsequeue.dev', $1, 'Demo Operator')
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name
     RETURNING id`,
    [passwordHash]
  );
  const org = await client.query(
    `INSERT INTO organizations(name, slug) VALUES ('Acme Engineering', 'acme-engineering')
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name RETURNING id`
  );
  await client.query(
    `INSERT INTO organization_members(organization_id, user_id, role)
     VALUES ($1,$2,'OWNER') ON CONFLICT DO NOTHING`,
    [org.rows[0].id, user.rows[0].id]
  );
  const project = await client.query(
    `INSERT INTO projects(organization_id, name, slug, description)
     VALUES ($1,'Commerce Platform','commerce-platform','Demo project for order processing')
     ON CONFLICT (organization_id, slug) DO UPDATE SET description = EXCLUDED.description
     RETURNING id`,
    [org.rows[0].id]
  );
  const policy = await client.query(
    `INSERT INTO retry_policies(project_id, name, strategy, max_attempts, initial_delay_seconds, max_delay_seconds)
     VALUES ($1,'Default exponential','EXPONENTIAL',5,5,1800)
     ON CONFLICT (project_id, name) DO UPDATE SET max_attempts = EXCLUDED.max_attempts
     RETURNING id`,
    [project.rows[0].id]
  );
  for (const queue of [
    ['email', 'Transactional email delivery', 10, 10],
    ['reports', 'Long-running report generation', 5, 3],
    ['webhooks', 'Outbound partner webhooks', 8, 20]
  ] as const) {
    await client.query(
      `INSERT INTO queues(project_id, retry_policy_id, name, description, priority, concurrency_limit)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (project_id, name) DO UPDATE SET description = EXCLUDED.description`,
      [project.rows[0].id, policy.rows[0].id, ...queue]
    );
  }
});

console.log('Seeded demo@pulsequeue.dev / DemoPass123!');
await db.end();
