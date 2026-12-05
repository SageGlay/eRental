import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_automation_monitor')
const administrator = uuid(81)
const member = uuid(82)
const read = actor => db.query(asUser(actor, 'SELECT public.admin_automation_overview()'))

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261204095252_admin_automation_overview.sql')
  await db.query(`INSERT INTO auth.users(id) VALUES ('${administrator}'), ('${member}');
    INSERT INTO public.admin_users(user_id) VALUES ('${administrator}');`)
})
after(db.stop)

test('automation status is restricted to administrators and reports an absent schedule', async () => {
  await assert.rejects(db.query(asUser(null, 'SELECT public.admin_automation_overview()', 'anon')), /permission denied/)
  await assert.rejects(read(member), /Automation status unavailable/)
  const { scheduler, email, queues } = JSON.parse(await read(administrator))
  assert.equal(scheduler.status, 'not_configured')
  assert.deepEqual(scheduler.recent_runs, [])
  assert.equal(email.mode, 'disabled')
  assert.deepEqual(queues, { conversation_reports: 0, review_disputes: 0 })
})

test('only the approved active cron command contributes to scheduler status', async () => {
  // The catalog in this disposable fixture has no scheduler and executes no jobs.
  await db.query(`CREATE SCHEMA cron; CREATE TABLE cron.job(jobname text, command text, active boolean, database text);
    INSERT INTO cron.job VALUES ('erental-rental-reminders', 'SELECT 1', true, current_database());`)
  assert.equal(JSON.parse(await read(administrator)).scheduler.status, 'not_configured')
  await db.query(`UPDATE cron.job SET command = 'SELECT public.run_rental_reminders();';`)
  assert.equal(JSON.parse(await read(administrator)).scheduler.status, 'paused')
  await db.query('UPDATE erental_events.rental_reminder_settings SET enabled = true WHERE singleton;')
  assert.equal(JSON.parse(await read(administrator)).scheduler.status, 'awaiting_run')
})
