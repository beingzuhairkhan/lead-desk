# Lead Desk Incidents

## 1. Late-night leads missing from the daily summary

**Symptom:** Leads received late in an IST day could be absent from the following morning's digest when the process timezone was not IST.

**How I found it:** Traced the scheduled `POST /api/internal/digest` route through `runDigest` to `digestWindow` and the `created_at` query. The date label was calculated with an IST offset, but the start boundary was parsed as process-local midnight.

**Root cause:** `new Date("YYYY-MM-DDT00:00:00")` depends on the host timezone, while lead timestamps are stored in UTC. Under UTC, the digest start was 05:30 IST too late.

**Fix:** Calculate explicit IST day boundaries, independent of the host timezone, and use an exclusive next-midnight end boundary.

**Files Changed:** `server/lib/time.js`, `server/lib/digest.js`, `test/digest.test.js`.

**Test + Proof:** `daily digest includes leads received late at night in IST` in `test/digest.test.js`. With the timezone boundary fix temporarily reverted, the `TZ=UTC` test failed because it expected 1 lead and received 0. Restored fix: test passed with 1 lead.

## 2. “Leads today” resetting on the live site

**Symptom:** The dashboard counter could show zero on another API instance or after an instance restarted.

**How I found it:** Traced `GET /api/stats` and lead creation in `server/app.js`. The count was held in two local variables inside `createApp`; the database already stored each lead's timestamp.

**Root cause:** The counter was process memory, so it was neither shared by Lambda instances nor restored from the database.

**Fix:** Calculate the current IST day window and count matching database rows for each stats request. The same timezone-independent window helper is used by the digest.

**Files Changed:** `server/app.js`, `server/lib/time.js`, `test/helpers.js`, `test/leads.test.js`.

**Test + Proof:** `leads today is read from the database across API instances` in `test/leads.test.js`. With the DB-backed counter temporarily reverted to per-app memory, the second app returned 0 instead of 1. Restored fix: test passed with 1.

## 3. Slow leads list

**Symptom:** Listing a few hundred leads caused many database round trips.

**How I found it:** Traced `GET /api/leads` and counted SQL statements for 25 leads with owners. The endpoint selected the lead list, then queried each owner and each lead's notes separately.

**Root cause:** The route performed two queries per lead in addition to the list query. The pre-fix regression test observed 52 `SELECT` statements for 25 rows (including the authentication lookup).

**Fix:** Fetch leads, owner names, and aggregated note counts in one row query. The request now uses two `SELECT`s total: one for authentication and one for the list. Added indexes for lead ordering and note grouping in migration `006_lead_list_indexes.sql`.

**Files Changed:** `server/app.js`, `server/migrations/006_lead_list_indexes.sql`, `test/leads.test.js`, `test/performance.test.js`.

**Test + Proof:** `leads list makes one row query instead of per-lead queries` in `test/leads.test.js`. With the N+1 implementation temporarily restored, 25 owned leads caused 52 `SELECT`s and the test failed. Restored fix: test passed with 2 total `SELECT`s (one list query plus authentication). `lead list sort and note counts use supporting indexes` in `test/performance.test.js` failed before migration 006 because SQLite reported `SCAN leads USE TEMP B-TREE FOR ORDER BY`; after migration, the query plan uses the new indexes.

## 4. Managers seeing another team's leads

**Symptom:** A team manager could list leads belonging to the other team.

**How I found it:** Traced `leadScope` and the backend list, detail, and add-note routes. `leadScope` returned an unrestricted predicate for managers, and detail/note lookups did not apply the scope.

**Root cause:** The manager role was treated like admin in the shared scope helper; direct detail and note endpoints also lacked team checks.

**Fix:** Limit managers to their own team's leads and apply the same scope to list, detail, and note creation. Out-of-scope detail/note requests return 404.

**Files Changed:** `server/lib/access.js`, `server/app.js`, `test/leads.test.js`.

**Test + Proof:** `manager can list leads from their own team only` in `test/leads.test.js`. With the unrestricted manager scope temporarily restored, the accounts manager received both `accounts` and `sales` leads and the test failed. Restored fix: test passed with only `accounts`; cross-team detail and note requests returned 404.

## 5. Existing notes appearing empty after migration

**Symptom:** Existing notes had text in `body` but the app's detail route read the new `content` column, which was empty.

**How I found it:** Traced migrations `002_notes.sql` and `003_notes_content.sql` and the note detail query in `server/app.js`. Migration 003 added `content` as nullable, then attempted to copy rows with `WHERE content IS NOT NULL`.

**Root cause:** Newly added `content` values were NULL, so migration 003's backfill predicate skipped every existing note.

**Fix:** Added migration `004_backfill_note_content.sql` to copy `body` into `content` only where content is NULL, preserving any existing content. Updated the seed script to write both columns for notes it creates after migrations have run.

**Files Changed:** `server/migrations/004_backfill_note_content.sql`, `server/seed.js`, `test/migrations.test.js`.

**Test + Proof:** `migrations preserve existing note text and duplicate legacy leads` in `test/migrations.test.js`. With the original inverted backfill predicate temporarily restored, the test failed because `content` was NULL. Restored fix: test passed; both `body` and `content` contained the existing note text.

## 6. Duplicate leads and thank-you emails after repeated submissions

**Symptom:** Repeated submissions with the same form submission ID could create multiple leads and send multiple thank-you emails; the Send button remained active while a request was pending.

**How I found it:** Traced `submission_id` from `web/src/EnquiryForm.jsx` through `POST /api/leads`. The browser sent an ID, but the API did not use it for deduplication and sent the email before inserting the lead.

**Root cause:** There was no backend idempotency record or uniqueness protection, and the frontend allowed another submit while the first was in flight.

**Fix:** Added migration `005_idempotent_submissions.sql` with an idempotency table, backfilled from existing IDs without deleting legacy leads. The API transaction creates one lead/key and returns the existing lead for retries without sending another thank-you. The form now guards duplicate submit events and disables Send while pending.

**Files Changed:** `server/migrations/005_idempotent_submissions.sql`, `server/app.js`, `web/src/EnquiryForm.jsx`, `test/leads.test.js`, `test/migrations.test.js`.

**Test + Proof:** `retries with the same submission id create one lead and send one thank-you` in `test/leads.test.js`. With the backend ignoring submission IDs, the concurrent requests returned different lead IDs and the test failed. Restored fix: test passed with one lead and one outbox message. Manual local UI double-tap check: Send was disabled during the request, only one POST was issued, and the database contained one lead and one thank-you.
