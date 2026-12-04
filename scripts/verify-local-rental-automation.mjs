// Called only from the guarded, disposable local self-service rehearsal.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'

const context = {schema: 'public', table: 'notifications'}
const queue = 'erental_events.transactional_email_outbox'
const emailSettings = 'erental_events.transactional_email_settings'
const reminderSettings = 'erental_events.rental_reminder_settings'
const paymentTypes = ['secure_payment_due_soon', 'secure_payment_due_today', 'secure_payment_overdue', 'secure_payment_overdue_followup']

function deny(result, label) {
  assert.ok(['42501', 'PGRST202', 'PGRST205'].includes(result.error?.code), `${label} must be denied by PostgREST`)
}

async function waitForEvent(events, id, type) {
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    const event = events.find(row => row.eventType === type && row.new.id === id)
    if (event) {
      assert.ok(!Object.hasOwn(event.new, 'event_key'), 'Realtime must omit the private event key')
      return event.new
    }
    await delay(100)
  }
  throw Error(`Timed out waiting for a recipient-scoped Realtime ${type}`)
}

async function subscribe(account, scoped, events) {
  const {data} = await account.c.auth.getSession()
  assert.ok(data.session, 'Realtime requires a current Auth session')
  await account.c.realtime.setAuth(data.session.access_token)
  const filter = scoped
    ? {filter: `recipient_id=eq.${account.id}`, select: ['id', 'recipient_id', 'read_at']}
    : {}
  const channel = account.c.channel(`local-automation-${randomUUID()}`, {config: {postgres_changes_options: {wait: true}}})
    .on('postgres_changes', {...context, ...filter, event: 'INSERT'}, event => events.push(event))
    .on('postgres_changes', {...context, ...filter, event: 'UPDATE'}, event => events.push(event))
  await new Promise((resolve, reject) => {
    channel.subscribe(state => {
      if (state === 'SUBSCRIBED') resolve()
      else reject(Error(`Realtime subscription failed (${state})`))
    })
  })
}

export async function prepareAutomationRehearsal({owner, renter, other, reviewer, admin, anonymous, publicKey, adminToken,
  sql, concurrentSql, ok, localFetch, origin, addDays, onStage}) {
  const token = process.env.ERENTAL_EMAIL_WORKER_TOKEN
  assert.match(token ?? '', /^[A-Za-z0-9_-]{32,128}$/, 'Use a dedicated synthetic local email worker token')
  assert.equal(sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version IN ('20261204095212','20261204095214','20261204095216','20261204095217','20261204095252');"), '5', 'Apply the Milestone 10 prerequisite migrations locally')
  assert.equal(sql(`SELECT mode FROM ${emailSettings} WHERE singleton;`), 'disabled', 'Mock email must start disabled')
  assert.equal(sql(`SELECT enabled FROM ${reminderSettings} WHERE singleton;`), 'f', 'The local scheduler must start disabled')
  const ownerEvents = []
  const renterEvents = []
  const otherEvents = []
  let booking, listing, preferences, schedulerEnabled = false, emailEnabled = false
  const stopRealtime = () => Promise.all([owner, renter, other].map(({c}) => c.removeAllChannels()))
  const notification = async (account, event, entity = booking) => ok(await account.c.from('notifications')
    .select('id,recipient_id,event_type,entity_id,read_at').eq('entity_id', entity).eq('event_type', event).single(), event)
  const actions = async (account, role) => {
    const result = ok(await account.c.rpc('rental_action_center', {p_role: role}), `${role} Action Center`)
    return [...result.attention, ...result.upcoming, ...result.recent]
  }
  const assertAction = async (account, role, kind, entity = booking, present = true) => {
    assert.equal((await actions(account, role)).some(row => row.entity_id === entity && row.kind === kind), present,
      `${role} ${kind} action should be ${present ? 'present' : 'resolved'}`)
  }
  const setPreferences = async (mask, enabled) => {
    const result = ok(await renter.c.rpc('save_notification_delivery_preferences', {
      p_email: mask, p_revision: preferences?.revision ?? 0, p_email_delivery_enabled: enabled, p_email_locale: 'en',
    }), 'Save synthetic notification preferences')
    assert.equal(result.email_delivery_enabled, enabled)
    assert.equal(result.email_mask, mask)
    return result
  }
  const runAsOf = async (day, holdTransaction = false) => {
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/)
    const statement = `SELECT erental_events.run_rental_reminders('${day}T02:00:00Z'::timestamptz, false);`
    // Keep the transaction advisory lock long enough for the other session to observe it.
    const query = holdTransaction ? `BEGIN; ${statement} SELECT pg_sleep(2); COMMIT;` : statement
    return JSON.parse(await concurrentSql(query))
  }
  const queueState = id => sql(`SELECT state || ':' || attempt_count FROM ${queue} WHERE notification_id='${id}';`)
  const worker = async authenticated => {
    const headers = {apikey: publicKey, Authorization: `Bearer ${adminToken}`, 'Content-Type': 'application/json'}
    if (authenticated) headers['x-erental-email-worker-token'] = token
    const response = await localFetch(`${origin}/functions/v1/erental-transactional-email`, {method: 'POST', headers, body: '{}'})
    await response.text()
    return response.status
  }

  deny(await anonymous.rpc('run_rental_reminders'), 'Anonymous scheduler execution')
  deny(await renter.c.rpc('run_rental_reminders'), 'Renter scheduler execution')
  deny(await anonymous.from('notifications').select('id'), 'Anonymous notification access')
  deny(await renter.c.rpc('claim_transactional_email_batch', {p_mode: 'mock'}), 'Renter email queue access')
  deny(await renter.c.rpc('secure_email_preview_batch'), 'Renter email preview access')
  deny(await anonymous.rpc('admin_automation_overview'), 'Anonymous automation monitoring')
  deny(await owner.c.rpc('admin_automation_overview'), 'Owner automation monitoring')
  const overview = async () => ok(await reviewer.c.rpc('admin_automation_overview'), 'Administrative automation monitoring')
  const initialOverview = await overview()
  assert.equal(initialOverview.email.mode, 'disabled')
  assert.equal(initialOverview.scheduler.status, 'not_configured', 'No cron job should be installed in the rehearsal')
  assert.ok([401, 403].includes(await worker(false)), 'The email worker must require the dedicated token')
  try {
    // The outsider omits the filter to test the server's authorization policy.
    await Promise.all([subscribe(owner, true, ownerEvents), subscribe(renter, true, renterEvents), subscribe(other, false, otherEvents)])
  } catch (error) {
    await stopRealtime()
    throw error
  }

  return {
    async application(bookingId, listingId) {
      onStage('application trigger, Realtime delivery and recipient RLS')
      booking = bookingId
      listing = listingId
      const requested = await notification(owner, 'booking_requested')
      assert.equal((await waitForEvent(ownerEvents, requested.id, 'INSERT')).recipient_id, owner.id)
      assert.deepEqual(ok(await other.c.from('notifications').select('id').eq('id', requested.id), 'Read outsider notification list'), [])
      deny(await other.c.rpc('mark_notification_read', {p_notification_id: requested.id}), 'Cross-account mark read')
      assert.equal(queueState(requested.id), '', 'An application while disabled must not queue email')
      await assertAction(owner, 'owner', 'application_review')
      preferences = await setPreferences(26, true)
      assert.deepEqual(ok(await other.c.from('notification_preferences').select('user_id,email_mask').eq('user_id', renter.id), 'Read outsider preferences'), [])
    },
    async accepted() {
      onStage('approval trigger, opt-in with disabled delivery and Action Center')
      const accepted = await notification(renter, 'booking_accepted')
      assert.equal((await waitForEvent(renterEvents, accepted.id, 'INSERT')).recipient_id, renter.id)
      assert.equal(queueState(accepted.id), '', 'An eligible event in disabled delivery mode must not queue email')
      await assertAction(owner, 'owner', 'agreement_publish')
      emailEnabled = true
      sql(`UPDATE ${emailSettings} SET mode='mock' WHERE singleton;`)
      assert.equal(queueState(accepted.id), '', 'Changing mode must not replay earlier notifications')
    },
    async published() {
      onStage('agreement Action Center and Realtime read synchronization')
      const agreement = await notification(renter, 'rental_agreement_published')
      await waitForEvent(renterEvents, agreement.id, 'INSERT')
      assert.equal(queueState(agreement.id), 'queued:0')
      const workerStatuses = await Promise.all([worker(true), worker(true)])
      assert.ok(workerStatuses.every(status => status === 200), `Unexpected mock worker statuses (${workerStatuses.join(', ')})`)
      assert.equal(queueState(agreement.id), 'accepted:1', 'Concurrent workers must accept one current, opted-in mock delivery once')
      await assertAction(renter, 'renter', 'agreement_accept')
      assert.ok(!(await actions(other, 'renter')).some(row => row.listing_id === listing), 'Unrelated renters must have no listing actions')
      ok(await renter.c.rpc('mark_notification_read', {p_notification_id: agreement.id}), 'Read agreement notification')
      assert.ok((await waitForEvent(renterEvents, agreement.id, 'UPDATE')).read_at, 'Realtime update must show the read timestamp')
      assert.ok((await notification(renter, 'rental_agreement_published')).read_at)
      await assertAction(renter, 'renter', 'agreement_accept')
      await delay(300)
      assert.ok(renterEvents.every(event => event.new.recipient_id === renter.id))
      assert.ok(ownerEvents.every(event => event.new.recipient_id === owner.id))
      assert.deepEqual(otherEvents, [], 'Unfiltered outsider subscription must receive no participant events')
      await stopRealtime()
      console.log('PASS native application/decision triggers, recipient-only Realtime inserts and read update, cross-account RLS and disabled email')
      console.log('PASS concurrent native Edge workers accept one eligible synthetic agreement email through mock transport')
    },
    async mutuallyAccepted(obligation) {
      onStage('mutual agreement and initial payment Action Center')
      await assertAction(renter, 'renter', 'agreement_accept', booking, false)
      const payment = (await actions(renter, 'renter')).find(row => row.entity_id === booking && row.kind === 'payment_initial' && row.source_id === obligation)
      assert.equal(Number(payment?.amount_centavos), 500000, 'Initial action must come from the agreed obligation')
      assert.ok(!(await actions(owner, 'owner')).some(row => row.entity_id === booking && row.kind === 'payment_initial'), 'Owners must have no renter payment action')
    },
    async initialFundingComplete() {
      onStage('funding resolves initial payment and enables handover')
      await assertAction(renter, 'renter', 'payment_initial', booking, false)
      await assertAction(owner, 'owner', 'handover_prepare')
      console.log('PASS reading an agreement notice leaves its action open; mutual agreement and reconciled checkout resolve the corresponding tasks')
    },
    async handoverSubmitted() {
      onStage('submitted handover evidence produces renter action')
      await assertAction(renter, 'renter', 'handover_acknowledge')
    },
    async handoverAcknowledged() {
      onStage('renter acknowledgment produces owner handover action')
      await assertAction(owner, 'owner', 'handover_confirm')
    },
    async handoverComplete() {
      onStage('reviewed handover resolves participant actions')
      await assertAction(owner, 'owner', 'handover_confirm', booking, false)
      await assertAction(renter, 'renter', 'handover_acknowledge', booking, false)
      console.log('PASS physical handover and independent review update the respective participant actions')
    },
    async paymentApproaching(second) {
      onStage('concurrent monthly reminder and recipient Realtime delivery')
      const ledger = ok(await renter.c.rpc('secure_transaction_reconciliation', {p_booking: booking}), 'Ledger before scheduler')
      const asOf = addDays(second.due_date, -2)
      assert.equal((await runAsOf(asOf)).outcome, 'disabled')
      assert.deepEqual(ok(await renter.c.from('notifications').select('id').eq('entity_id', booking).in('event_type', paymentTypes), 'Notifications before activation'), [])
      schedulerEnabled = true
      ok(await admin.rpc('set_rental_reminders_enabled', {p_enabled: true}), 'Enable local reminder scheduler')
      const actualRun = ok(await admin.rpc('run_rental_reminders'), 'Run scheduler as service role at the local database clock')
      assert.equal(actualRun.outcome, 'succeeded')
      await Promise.all([subscribe(renter, true, renterEvents), subscribe(other, false, otherEvents)])
      const concurrentRuns = await Promise.all([runAsOf(asOf, true), runAsOf(asOf, true)])
      assert.deepEqual(concurrentRuns.map(run => run.outcome).sort(), ['busy', 'succeeded'])
      assert.equal((await runAsOf(asOf)).outcome, 'succeeded')
      const dueSoon = await notification(renter, 'secure_payment_due_soon')
      assert.equal((await waitForEvent(renterEvents, dueSoon.id, 'INSERT')).recipient_id, renter.id)
      await delay(300)
      assert.deepEqual(otherEvents, [], 'Outsider must receive no payment reminders over Realtime')
      assert.equal(queueState(dueSoon.id), '', 'A simulated future reminder must not dispatch early on the actual clock')
      assert.deepEqual(ok(await renter.c.rpc('secure_transaction_reconciliation', {p_booking: booking}), 'Ledger after scheduler'), ledger)
      const currentOverview = await overview()
      assert.equal(currentOverview.email.mode, 'mock')
      assert.ok(currentOverview.email.mock_accepted > initialOverview.email.mock_accepted)
      assert.equal(currentOverview.email.provider_accepted, initialOverview.email.provider_accepted)
      assert.ok(currentOverview.scheduler.last_success_at)
      console.log('PASS disabled scheduler, service-role execution, concurrent deterministic database runs, one Realtime monthly reminder and administrator monitoring')
    },
    async paymentComplete(second) {
      onStage('funded obligation suppresses due-today and overdue reminders')
      await runAsOf(second.due_date)
      await runAsOf(addDays(second.due_date, 1))
      const paymentReminders = ok(await renter.c.from('notifications').select('event_type').eq('entity_id', booking).in('event_type', paymentTypes), 'Funded payment reminders')
      assert.deepEqual(paymentReminders.map(row => row.event_type), ['secure_payment_due_soon'])
      const paymentRows = await actions(renter, 'renter')
      assert.ok(paymentRows.every(row => row.source_id !== second.id), 'Funded installment action must be resolved')
      console.log('PASS simulated payment resolves its task and suppresses due-today and overdue reminders')
    },
    async leaseExpiring(end) {
      onStage('lease expiration reminders for both participants')
      await runAsOf(addDays(end, -7))
      const event = 'lease_expiration_7_days'
      const [ownerNotice, renterNotice] = await Promise.all([notification(owner, event), notification(renter, event)])
      assert.equal(ownerNotice.recipient_id, owner.id)
      assert.equal(renterNotice.recipient_id, renter.id)
      assert.equal(queueState(ownerNotice.id), '')
      assert.equal(queueState(renterNotice.id), '', 'The expiration notification also uses a simulated future clock')
      console.log('PASS both participants receive lease expiration reminders at the expected Philippine business date')
    },
    async renewalRequested(successor) {
      onStage('renewal application produces isolated owner Action Center task')
      await assertAction(owner, 'owner', 'renewal_review', successor)
      const renewal = await notification(owner, 'lease_renewal_requested', successor)
      assert.equal(queueState(renewal.id), '', 'Default opt-out prevents an eligible owner email in mock mode')
      assert.ok(!(await actions(other, 'owner')).some(row => row.entity_id === successor), 'Unrelated owners must not see the renewal')
    },
    async renewalApproved(successor) {
      onStage('renewal decisions resolve the prior owner action')
      await assertAction(owner, 'owner', 'renewal_review', successor, false)
      await assertAction(renter, 'renter', 'renewal_approved', successor)
      const renewal = await notification(renter, 'lease_renewal_accepted', successor)
      assert.equal(queueState(renewal.id), 'queued:0')
      preferences = await setPreferences(26, false)
      assert.equal(await worker(true), 200)
      assert.match(queueState(renewal.id), /^suppressed:/, 'Revoked consent must suppress the queued mock delivery')
      console.log('PASS renewal creates and resolves the role-specific tasks, and default opt-out and withdrawn consent prevent mock deliveries')
    },
    async close() {
      try {
        await stopRealtime()
      } finally {
        try {
          if (emailEnabled) sql(`UPDATE ${emailSettings} SET mode='disabled' WHERE singleton;`)
        } finally {
          if (schedulerEnabled) ok(await admin.rpc('set_rental_reminders_enabled', {p_enabled: false}), 'Disable local reminder scheduler')
        }
      }
    },
  }
}
