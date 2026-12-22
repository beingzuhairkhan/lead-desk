import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, migrate } from '../server/db.js';

test('migrations preserve existing note text and duplicate legacy leads', () => {
  const migrationDir = fileURLToPath(new URL('../server/migrations/', import.meta.url));
  const oldMigrationsDir = mkdtempSync(join(tmpdir(), 'lead-desk-migrations-'));
  copyFileSync(join(migrationDir, '001_init.sql'), join(oldMigrationsDir, '001_init.sql'));
  copyFileSync(join(migrationDir, '002_notes.sql'), join(oldMigrationsDir, '002_notes.sql'));
  const db = openDb(':memory:');

  try {
    migrate(db, oldMigrationsDir);
    db.prepare('INSERT INTO users (id, name, email, role, team) VALUES (1, ?, ?, ?, ?)').run(
      'Author',
      'author@example.test',
      'admin',
      'sales',
    );
    const insertLead = db.prepare(
      'INSERT INTO leads (id, name, email, message, submission_id) VALUES (?, ?, ?, ?, ?)',
    );
    insertLead.run(
      1,
      'Lead',
      'lead@example.test',
      'Message',
      'legacy-submission',
    );
    insertLead.run(
      2,
      'Duplicate lead',
      'duplicate@example.test',
      'Message',
      'legacy-submission',
    );
    db.prepare('INSERT INTO notes (lead_id, author_id, body) VALUES (1, 1, ?)').run('Existing note text');

    migrate(db, migrationDir);

    const note = db.prepare('SELECT body, content FROM notes WHERE lead_id = 1').get();
    assert.equal(note.body, 'Existing note text');
    assert.equal(note.content, 'Existing note text');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM leads').get().n, 2);
    assert.equal(
      db.prepare('SELECT lead_id FROM lead_submissions WHERE submission_id = ?').get('legacy-submission').lead_id,
      1,
    );
  } finally {
    db.close();
    rmSync(oldMigrationsDir, { recursive: true, force: true });
  }
});
