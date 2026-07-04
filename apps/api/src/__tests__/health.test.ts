import { describe, expect, it, vi } from 'vitest';

vi.mock('../db.js', () => ({
  db: {
    query: vi.fn().mockResolvedValue({ rows: [{ '?column?': 1 }] }),
    end: vi.fn()
  }
}));

describe('health endpoint', () => {
  it('returns a structured health response', async () => {
    const { buildApp } = await import('../app.js');
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: 'ok', database: 'connected' });
    await app.close();
  });
});
