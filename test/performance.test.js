import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb, migrate } from '../server/db.js';

test('lead list sort and note counts use supporting indexes', () => {
  const db = openDb(':memory:');
  try {
    migrate(db);
    const leadSortPlan = db
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM leads ORDER BY created_at DESC')
      .all()
      .map((row) => row.detail)
      .join(' ');
    const noteCountPlan = db
      .prepare('EXPLAIN QUERY PLAN SELECT lead_id, COUNT(*) FROM notes GROUP BY lead_id')
      .all()
      .map((row) => row.detail)
      .join(' ');

    assert.match(leadSortPlan, /idx_leads_created_at/);
    assert.match(noteCountPlan, /idx_notes_lead_id/);
  } finally {
    db.close();
  }
});
