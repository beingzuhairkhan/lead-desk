import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db.js';
import { startTestServer, addUser } from './helpers.js';

test('health check responds', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { ok: true });
  await t.close();
});

test('enquiry form creates a lead and sends a thank-you email', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/leads', {
    method: 'POST',
    body: { name: 'Test Person', email: 'test@mail.example', message: 'Hello' },
  });
  assert.equal(res.status, 201);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  await t.close();
});

test('enquiry form rejects a missing email', async () => {
  const t = await startTestServer();
  const res = await t.request('/api/leads', { method: 'POST', body: { name: 'A', message: 'Hi' } });
  assert.equal(res.status, 400);
  await t.close();
});

test('admin can list leads', async () => {
  const t = await startTestServer();
  addUser(t.db, { id: 1, role: 'admin', team: 'sales' });
  await t.request('/api/leads', { method: 'POST', body: { name: 'A', email: 'a@mail.example', message: 'Hi' } });
  const res = await t.request('/api/leads', { userId: 1 });
  assert.equal(res.status, 200);
  assert.equal(res.body.length, 1);
  await t.close();
});

test('leads today is read from the database across API instances', async () => {
  const first = await startTestServer();
  let second;
  try {
    await first.request('/api/leads', {
      method: 'POST',
      body: { name: 'A', email: 'today@mail.example', message: 'Today' },
    });
    await first.close();

    second = await startTestServer({ db: first.db });
    const res = await second.request('/api/stats');

    assert.equal(res.status, 200);
    assert.equal(res.body.leadsToday, 1);
  } finally {
    if (second) await second.close();
    await first.close();
  }
});

test('leads list makes one row query instead of per-lead queries', async () => {
  const db = openDb(':memory:');
  const statements = [];
  const trackedDb = new Proxy(db, {
    get(target, property) {
      if (property === 'prepare') {
        return (sql) => {
          statements.push(sql);
          return target.prepare(sql);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const t = await startTestServer({ db: trackedDb });
  try {
    addUser(db, { id: 1, role: 'admin', team: 'sales' });
    const insert = db.prepare(
      `INSERT INTO leads (name, email, message, team, owner_id)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (let i = 0; i < 25; i++) {
      insert.run(`Lead ${i}`, `lead${i}@example.test`, 'Message', 'sales', 1);
    }
    statements.length = 0;

    const res = await t.request('/api/leads', { userId: 1 });

    assert.equal(res.status, 200);
    assert.equal(res.body.length, 25);
    assert.equal(statements.filter((sql) => /^\s*SELECT\b/i.test(sql)).length, 2);
  } finally {
    await t.close();
    db.close();
  }
});

test('manager can list leads from their own team only', async () => {
  const t = await startTestServer();
  try {
    addUser(t.db, { id: 3, role: 'manager', team: 'accounts' });
    const salesLead = await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'Sales lead', email: 'sales@example.test', message: 'Sales', team: 'sales' },
    });
    await t.request('/api/leads', {
      method: 'POST',
      body: { name: 'Accounts lead', email: 'accounts@example.test', message: 'Accounts', team: 'accounts' },
    });

    const res = await t.request('/api/leads', { userId: 3 });

    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((lead) => lead.team), ['accounts']);
    assert.equal((await t.request(`/api/leads/${salesLead.body.id}`, { userId: 3 })).status, 404);
    assert.equal(
      (await t.request(`/api/leads/${salesLead.body.id}/notes`, {
        method: 'POST',
        userId: 3,
        body: { text: 'Unauthorized note' },
      })).status,
      404,
    );
  } finally {
    await t.close();
  }
});

test('retries with the same submission id create one lead and send one thank-you', async () => {
  const t = await startTestServer();
  const body = {
    name: 'Retry Person',
    email: 'retry@example.test',
    message: 'Please contact me',
    submission_id: 'submission-123',
  };
  try {
    const responses = await Promise.all([
      t.request('/api/leads', { method: 'POST', body }),
      t.request('/api/leads', { method: 'POST', body }),
    ]);

    assert.ok(responses.every((res) => res.status === 201 || res.status === 200));
    assert.equal(responses[0].body.id, responses[1].body.id);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 1);
    assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n, 1);
  } finally {
    await t.close();
  }
});
