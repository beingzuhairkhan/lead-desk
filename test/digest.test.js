import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';

test('daily digest includes leads received late at night in IST', async () => {
  const previousTimeZone = process.env.TZ;
  process.env.TZ = 'UTC';
  const t = await startTestServer({ clock: () => new Date('2026-10-03T03:30:00.000Z') });
  try {
    t.db.prepare(
      `INSERT INTO leads (name, email, message, team, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run('Late lead', 'late@example.test', 'Sent shortly after IST midnight', 'sales', '2026-10-01T18:45:00.000Z');

    const res = await t.request('/api/internal/digest', { method: 'POST' });

    assert.equal(res.status, 200);
    assert.equal(res.body.date, '2026-10-02');
    assert.equal(res.body.count, 1);
    assert.equal(res.body.leads[0].name, 'Late lead');
  } finally {
    await t.close();
    if (previousTimeZone === undefined) delete process.env.TZ;
    else process.env.TZ = previousTimeZone;
  }
});
