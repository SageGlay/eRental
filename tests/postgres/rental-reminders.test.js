import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_rental_reminders')
const migration = '20261204095212_rental_reminder_automation.sql'
const owner = uuid(1)
const renter = uuid(2)
const other = uuid(3)
const session = uuid(4)
const admin = uuid(5)
const day = "(now() AT TIME ZONE 'Asia/Manila')::date"

const user = (actor, statement) => db.query(asUser(actor, statement))
const service = statement => db.query(asUser(null, statement, 'service_role'))
const runSql = instant => `SELECT erental_events.run_rental_reminders(${instant}, false)`
const run = instant => db.query(runSql(instant)).then(JSON.parse)
const runPayments = instant => db.query(`SELECT erental_events.run_rental_reminders(${instant}, true)`).then(JSON.parse)
const clock = (date, time = '08:15') => `(${date}::date + time '${time}') AT TIME ZONE 'Asia/Manila'`
const events = (entity, family, actor = null) => {
  const sql = `SELECT event_type, recipient_role FROM public.notifications
    WHERE entity_id = '${entity}' AND event_type LIKE '${family}'
    ORDER BY created_at, event_type, recipient_role`
  return (actor ? user(actor, sql) : db.query(sql)).then(value => value ? value.split('\n') : [])
}

async function seedListing(number, fixed = false, deposit = 0) {
  const id = uuid(number)
  await db.query(`INSERT INTO public.listings(id, owner_id, category_id, title, description, price, price_period, deposit, location_text, terms)
    SELECT '${id}', '${owner}', id, 'Synthetic reminder rental', 'Reminder rehearsal rental', 5000, 'month', ${deposit}, 'Iligan City', 'Utilities separate'
    FROM public.categories WHERE slug = '${fixed ? 'residential-properties' : 'other'}'`)
  if (fixed) await user(owner, `UPDATE public.listings SET rental_arrangement='fixed_term' WHERE id='${id}'`)
  return id
}

async function acceptedRental(number, { start = `(${day} + 10)`, end = `(${day} + 39)`, fixed = false,
  deposit = 0, publish = true, accept = [owner, renter], installments = 1 } = {}) {
  const listing = await seedListing(number, fixed, deposit)
  const booking = await user(renter, fixed
    ? `SELECT public.request_fixed_term_lease('${listing}', ${start}, ${end},
       public.fixed_term_lease_quote('${listing}', ${start}, ${end}), NULL, '{}'::jsonb)`
    : `INSERT INTO public.bookings(listing_id, renter_id, start_date, end_date)
       VALUES ('${listing}', '${renter}', ${start}, ${end}) RETURNING id`)
  await user(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${booking}'`)
  const agreement = uuid(number + 1000)
  if (publish) {
    await user(owner, `SELECT public.publish_secure_contract('${booking}', '${agreement}', ${installments}, 'Synthetic conditions')`)
    for (const actor of accept)
      await user(actor, `SELECT public.accept_rental_agreement('${booking}', '${agreement}')`)
  }
  return { listing, booking, agreement, start, end }
}

async function startCheckout(booking, request) {
  return user(renter, `SELECT public.begin_sandbox_checkout(
    (SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}' AND installment_no=1), '${uuid(request)}')`)
}

async function submitHandover(booking, evidence) {
  await db.query(`INSERT INTO storage.objects(bucket_id,name,metadata,owner_id) VALUES
    ('secure-handover-photos','${booking}/${evidence}.jpg','{"mimetype":"image/jpeg","size":12}'::jsonb,'${owner}')`)
  await user(owner, `SELECT public.submit_secure_handover('${booking}', '${evidence}', 'good', 'Synthetic inspection')`)
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, migration)
  await db.query(`
    INSERT INTO auth.users(id) VALUES ('${owner}'), ('${renter}'), ('${other}'), ('${admin}');
    INSERT INTO auth.sessions(id, user_id) VALUES ('${session}', '${renter}');
    UPDATE public.profiles SET verified_kind = 'identity', verified_at = now();
    INSERT INTO public.admin_users(user_id) VALUES ('${admin}');
  `)
})
after(db.stop)

test('only the service can manage automation and the default scheduler is disabled', async () => {
  for (const role of ['anon', 'authenticated']) {
    const invoke = sql => db.query(asUser(other, sql, role))
    await assert.rejects(invoke('SELECT public.run_rental_reminders()'), /permission denied/)
    await assert.rejects(invoke('SELECT public.enqueue_secure_payment_reminders()'), /permission denied/)
    await assert.rejects(invoke('SELECT public.set_rental_reminders_enabled(true)'), /permission denied/)
    await assert.rejects(invoke('SELECT * FROM erental_events.rental_reminder_runs'), /permission denied/)
  }
  await assert.rejects(service(runSql(clock(day))), /permission denied/)
  assert.equal(JSON.parse(await service('SELECT public.run_rental_reminders()')).outcome, 'disabled')
  assert.equal(await service('SELECT public.enqueue_secure_payment_reminders()'), '0')
  assert.equal(await service('SELECT public.set_rental_reminders_enabled(true)'), 't')
})

test('payment phases follow Manila dates and reuse historical deduplication keys', async () => {
  const { booking, start } = await acceptedRental(10)
  const obligation = await db.query(`SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}'`)
  const payment = `secure_payment_due_soon:${obligation}`
  await run(clock(`(${start} - 4)`, '23:59'))
  await run(clock(`(${start} - 3)`, '07:59'))
  assert.deepEqual(await events(booking, 'secure_payment_%'), [])
  await run(clock(`(${start} - 3)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_soon|renter'])
  assert.equal(await db.query(`SELECT event_key FROM public.notifications WHERE entity_id='${booking}' AND event_type='secure_payment_due_soon'`), payment)
  await run(clock(`(${start} - 1)`))
  await run(clock(start))
  await run(clock(start))
  await run(clock(`(${start} + 1)`))
  await run(clock(`(${start} + 1)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), [
    'secure_payment_due_soon|renter',
    'secure_payment_due_today|renter',
    'secure_payment_overdue|owner',
    'secure_payment_overdue|renter',
  ])
  assert.deepEqual(await events(booking, 'secure_payment_%', other), [])
})

test('payment catch-up emits overdue directly and follows up no sooner than seven days', async () => {
  const { booking, start } = await acceptedRental(11)
  await run(clock(`(${start} + 2)`))
  await run(clock(`(${start} + 8)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_overdue|owner', 'secure_payment_overdue|renter'])
  await run(clock(`(${start} + 15)`))
  await run(clock(`(${start} + 16)`))
  await run(clock(`(${start} + 21)`))
  await run(clock(`(${start} + 22)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), [
    'secure_payment_overdue|owner',
    'secure_payment_overdue|renter',
    'secure_payment_overdue_followup|renter',
    'secure_payment_overdue_followup|renter',
  ])
})

test('pending checkout holds off payment reminders and funding invalidates queued reminders', async () => {
  const { booking, start } = await acceptedRental(12)
  const at = clock(`(${start} - 3)`)
  await run(at)
  const current = `SELECT erental_events.rental_reminder_current(n, ${at}) FROM public.notifications n
    WHERE n.entity_id='${booking}' AND n.event_type='secure_payment_due_soon'`
  assert.equal(await db.query(current), 't')
  const attempt = await startCheckout(booking, 17)
  assert.equal(await db.query(current), 'f')
  await run(clock(start))
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_soon|renter'])
  assert.equal(await service(`SELECT public.complete_self_service_sandbox('${renter}', '${session}', '${attempt}', 'succeeded')`), 'succeeded')
  await run(clock(`(${start} + 15)`))
  assert.equal(await db.query(current), 'f')
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_soon|renter'])
})

test('confirmed viewings use the actual schedule and a reschedule changes its reminder identity', async () => {
  const listing = await seedListing(20)
  const viewing = uuid(21)
  const first = "date_trunc('minute', now()) + interval '3 days 6 hours'"
  const second = "date_trunc('minute', now()) + interval '6 days 14 hours'"
  await user(renter, `SELECT public.request_viewing('${viewing}', '${listing}', ${first}, NULL)`)
  await user(owner, `SELECT public.update_viewing('${viewing}', 1, 'confirm', NULL, NULL)`)
  const readTime = `(SELECT confirmed_start_at FROM public.viewing_appointments WHERE id='${viewing}')`
  await run(`${readTime} - interval '24 hours 1 minute'`)
  assert.deepEqual(await events(viewing, 'viewing_reminder'), [])
  await run(`${readTime} - interval '24 hours'`)
  assert.deepEqual(await events(viewing, 'viewing_reminder'), ['viewing_reminder|owner', 'viewing_reminder|renter'])
  await user(owner, `SELECT public.update_viewing('${viewing}', 2, 'propose', ${second}, NULL)`)
  await user(renter, `SELECT public.update_viewing('${viewing}', 3, 'accept_proposal', NULL, NULL)`)
  const stale = `SELECT erental_events.rental_reminder_current(n, ${readTime} - interval '23 hours')
    FROM public.notifications n WHERE entity_id='${viewing}' AND event_type='viewing_reminder'`
  assert.equal(await db.query(stale), 'f\nf')
  await run(`${readTime} - interval '23 hours'`)
  await run(`${readTime} - interval '22 hours'`)
  assert.equal((await events(viewing, 'viewing_reminder')).length, 4)
  await user(renter, `SELECT public.update_viewing('${viewing}', 4, 'cancel', NULL, NULL)`)
  await run(`${readTime} - interval '21 hours'`)
  assert.equal(await db.query(stale), 'f\nf\nf\nf')
})

test('agreement reminders reach only missing signers while the current version is actionable', async () => {
  const { booking, agreement } = await acceptedRental(30, { accept: [owner] })
  const created = `(SELECT created_at FROM public.rental_agreements WHERE id='${agreement}')`
  await run(`${created} + interval '23 hours'`)
  assert.deepEqual(await events(booking, 'rental_agreement_reminder'), [])
  await run(`${created} + interval '30 hours'`)
  assert.deepEqual(await events(booking, 'rental_agreement_reminder'), ['rental_agreement_reminder|renter'])
  await user(renter, `SELECT public.accept_rental_agreement('${booking}', '${agreement}')`)
  await run(`${created} + interval '8 days'`)
  assert.deepEqual(await events(booking, 'rental_agreement_reminder'), ['rental_agreement_reminder|renter'])
})

test('a still unsigned agreement can require a handover reminder after the earlier acceptance notice', async () => {
  const { booking, start, agreement } = await acceptedRental(31, { start: `(${day} + 4)`, accept: [owner] })
  const created = `(SELECT created_at FROM public.rental_agreements WHERE id='${agreement}')`
  await run(`${created} + interval '30 hours'`)
  assert.deepEqual(await events(booking, 'rental_agreement_reminder'), ['rental_agreement_reminder|renter'])
  await run(clock(`(${start} - 1)`))
  await run(clock(start))
  assert.deepEqual(await events(booking, 'rental_handover_%'), [
    'rental_handover_agreement_pending|renter', 'rental_handover_agreement_pending|renter',
  ])
  await user(renter, `SELECT public.accept_rental_agreement('${booking}', '${agreement}')`)
  assert.equal(await db.query(`SELECT bool_or(erental_events.rental_reminder_current(n, ${clock(start)}))
    FROM public.notifications n WHERE n.entity_id='${booking}' AND n.event_type LIKE 'rental_handover_%'`), 'f')
})

test('scheduler reports a concurrent run and skips a locked booking until the next run', async () => {
  const { booking, start } = await acceptedRental(40)
  const at = clock(`(${start} - 3)`)
  await db.withHeldTransaction(`${runSql(at)};`, async () => {
    assert.equal((await run(at)).outcome, 'busy')
  })
  assert.deepEqual(await events(booking, 'secure_payment_%'), [])
  await db.withHeldTransaction(`SELECT id FROM public.bookings WHERE id='${booking}' FOR UPDATE;`, async () => {
    assert.equal((await run(at)).outcome, 'succeeded')
    assert.deepEqual(await events(booking, 'secure_payment_%'), [])
  })
  assert.equal((await run(at)).outcome, 'succeeded')
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_soon|renter'])
})

test('an old worker reminder on the due date already covers that day', async () => {
  const { booking, start } = await acceptedRental(41)
  await db.query(`SELECT erental_events.emit('${renter}', 'renter', 'secure_payment_due_soon',
    '${booking}', id::text, ${clock(start, '01:00')})
    FROM public.secure_payment_obligations WHERE booking_id='${booking}'`)
  await run(clock(start))
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_soon|renter'])
  await run(clock(`(${start} + 1)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), [
    'secure_payment_due_soon|renter', 'secure_payment_overdue|owner', 'secure_payment_overdue|renter',
  ])
})

test('existing overdue notices remain unique and permit only a renter follow-up', async () => {
  const { booking, start } = await acceptedRental(42)
  for (const [party, role] of [[owner, 'owner'], [renter, 'renter']]) {
    await db.query(`SELECT erental_events.emit('${party}', '${role}', 'secure_payment_overdue',
      '${booking}', id::text, ${clock(`(${start} + 2)`)})
      FROM public.secure_payment_obligations WHERE booking_id='${booking}'`)
  }
  await run(clock(`(${start} + 5)`))
  await run(clock(`(${start} + 10)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), [
    'secure_payment_overdue|owner', 'secure_payment_overdue|renter', 'secure_payment_overdue_followup|renter',
  ])
})

test('a cancellation, a release hold and an active dispute suppress payment notices', async () => {
  const cancelled = await acceptedRental(43)
  const held = await acceptedRental(44)
  const disputed = await acceptedRental(45)
  await user(owner, `UPDATE public.bookings SET status='cancelled' WHERE id='${cancelled.booking}'`)
  await user(renter, `SELECT public.freeze_secure_release('${held.booking}', 'Synthetic open hold')`)
  await user(renter, `SELECT public.open_secure_dispute('${disputed.booking}', '${uuid(47)}', 'other', 'Synthetic open dispute')`)
  await run(clock(cancelled.start))
  for (const { booking } of [cancelled, held, disputed])
    assert.deepEqual(await events(booking, 'secure_payment_%'), [])
})

test('payment reminders defer while checkout commits and then use the new authoritative state', async () => {
  const { booking, start } = await acceptedRental(48)
  const at = clock(`(${start} - 3)`)
  const begin = `SELECT public.begin_sandbox_checkout(
    (SELECT id FROM public.secure_payment_obligations WHERE booking_id='${booking}' AND installment_no=1),
    '${uuid(49)}')`
  await db.withHeldTransaction(asUser(renter, begin), async release => {
    assert.equal((await run(at)).outcome, 'succeeded')
    assert.deepEqual(await events(booking, 'secure_payment_%'), [])
    await release()
  })
  await run(at)
  assert.deepEqual(await events(booking, 'secure_payment_%'), [])
})

test('handover and return reminders follow the actual evidence and funding work', async () => {
  const { booking, start, end } = await acceptedRental(50, { start: day, end: day })
  const preStart = clock(`(${start} - 1)`)
  await run(preStart)
  assert.deepEqual(await events(booking, 'rental_handover_%'), ['rental_handover_payment_pending|renter'])
  assert.deepEqual(await events(booking, 'rental_return_%'), [])
  const attempt = await startCheckout(booking, 51)
  await service(`SELECT public.complete_self_service_sandbox('${renter}', '${session}', '${attempt}', 'succeeded')`)
  await run(preStart)
  assert.deepEqual(await events(booking, 'rental_handover_%'), [
    'rental_handover_evidence_required|owner', 'rental_handover_payment_pending|renter',
  ])

  const evidence = uuid(52)
  await submitHandover(booking, evidence)
  await run(clock(start))
  assert.equal((await events(booking, 'rental_handover_%')).at(-1), 'rental_handover_acknowledgment_required|renter')
  const code = await user(renter, `SELECT public.issue_secure_handover_code('${booking}', '${evidence}')`)
  await user(owner, `SELECT public.confirm_secure_handover('${booking}', '${evidence}', '${code}')`)
  await run(clock(start))
  assert.equal((await events(booking, 'rental_handover_%')).at(-1), 'rental_handover_review_pending|owner')

  await user(admin, `SELECT public.review_secure_handover('${booking}', '${evidence}', 'approved', 'Synthetic authorized review')`)
  await run(preStart)
  await run(clock(end))
  await run(clock(`(${end} + 2)`))
  assert.deepEqual(await events(booking, 'rental_return_%'), [
    'rental_return_upcoming|owner', 'rental_return_upcoming|renter',
    'rental_return_due_today|owner', 'rental_return_due_today|renter',
    'rental_return_overdue|owner', 'rental_return_overdue|renter',
  ])
  assert.equal(await db.query(`SELECT count(*) FROM public.secure_returns WHERE booking_id='${booking}'`), '0')
  assert.equal(await db.query(`SELECT count(*) FROM public.secure_transaction_settlements WHERE booking_id='${booking}'`), '0')

  const returnId = uuid(53)
  await db.query(`INSERT INTO storage.objects(bucket_id,name,metadata,owner_id) VALUES
    ('secure-return-photos','${booking}/${returnId}.jpg','{"mimetype":"image/jpeg","size":12}'::jsonb,'${owner}')`)
  await user(owner, `SELECT public.submit_secure_return('${booking}', '${returnId}', 'good', 'Synthetic return', 0, NULL)`)
  await user(renter, `SELECT public.respond_secure_return('${booking}', '${returnId}', 'accept')`)
  await run(clock(`(${end} + 3)`))
  assert.equal(await db.query(`SELECT bool_or(erental_events.rental_reminder_current(n, ${clock(`(${end} + 3)`)}))
    FROM public.notifications n WHERE n.entity_id='${booking}' AND n.event_type LIKE 'rental_return_%'`), 'f')
  await user(admin, `SELECT public.finalize_secure_transaction('${booking}', 'completed', 0, 'Synthetic settlement')`)
  assert.equal(await db.query(`SELECT status FROM public.bookings WHERE id='${booking}'`), 'completed')
  await run(clock(`(${end} + 12)`))
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_soon|renter'])
})

test('rejected handover evidence reminds the owner to provide evidence without reusing the old review', async () => {
  const { booking, start } = await acceptedRental(56, { start: day, end: day })
  const attempt = await startCheckout(booking, 57)
  await service(`SELECT public.complete_self_service_sandbox('${renter}', '${session}', '${attempt}', 'succeeded')`)
  const evidence = uuid(58)
  await submitHandover(booking, evidence)
  const code = await user(renter, `SELECT public.issue_secure_handover_code('${booking}', '${evidence}')`)
  await user(owner, `SELECT public.confirm_secure_handover('${booking}', '${evidence}', '${code}')`)
  await user(admin, `SELECT public.review_secure_handover('${booking}', '${evidence}', 'rejected', 'Synthetic authorized rejection')`)
  await run(clock(start))
  assert.deepEqual(await events(booking, 'rental_handover_%'), ['rental_handover_evidence_required|owner'])
  await submitHandover(booking, uuid(59))
  await run(clock(start))
  assert.deepEqual(await events(booking, 'rental_handover_%'), [
    'rental_handover_acknowledgment_required|renter', 'rental_handover_evidence_required|owner',
  ])
})

test('uses the stored leap-day installment schedule and emits current lease expiry stages', async () => {
  const { booking } = await acceptedRental(60, { start: "date '2040-01-31'", end: "date '2040-04-29'",
    fixed: true, installments: 3 })
  const leapSlot = await db.query(`SELECT id FROM public.secure_payment_obligations
    WHERE booking_id='${booking}' AND installment_no=2 AND due_date='2040-02-29'`)
  assert.ok(leapSlot)
  await run(clock("date '2040-02-26'"))
  assert.equal(await db.query(`SELECT count(*) FROM public.notifications WHERE entity_id='${booking}'
    AND event_key='secure_payment_due_soon:${leapSlot}'`), '1')
  await run(clock("date '2040-03-30'"))
  await run(clock("date '2040-04-22'"))
  await run(clock("date '2040-04-28'"))
  await run(clock("date '2040-04-29'"))
  assert.deepEqual(await events(booking, 'lease_expiration_%'), [
    'lease_expiration_30_days|owner', 'lease_expiration_30_days|renter',
    'lease_expiration_7_days|owner', 'lease_expiration_7_days|renter',
    'lease_expiration_1_day|owner', 'lease_expiration_1_day|renter',
  ])
})

test('short fixed terms recover the current threshold without replaying older thresholds', async () => {
  const { booking } = await acceptedRental(61, { start: "date '2040-01-31'", end: "date '2040-02-28'", fixed: true })
  await run(clock("date '2040-02-26'"))
  assert.deepEqual(await events(booking, 'lease_expiration_%'), ['lease_expiration_7_days|owner', 'lease_expiration_7_days|renter'])
  await run(clock("date '2040-03-05'"))
  assert.deepEqual(await events(booking, 'lease_expiration_%'), ['lease_expiration_7_days|owner', 'lease_expiration_7_days|renter'])
})

test('authoritative lease renewal decisions emit one notification to the other participant', async () => {
  const end = `(${day} + interval '1 month')::date - 1`
  const { booking, listing } = await acceptedRental(63, { start: day, end, fixed: true })
  const attempt = await startCheckout(booking, 64)
  await service(`SELECT public.complete_self_service_sandbox('${renter}', '${session}', '${attempt}', 'succeeded')`)
  const evidence = uuid(65)
  await submitHandover(booking, evidence)
  const code = await user(renter, `SELECT public.issue_secure_handover_code('${booking}', '${evidence}')`)
  await user(owner, `SELECT public.confirm_secure_handover('${booking}', '${evidence}', '${code}')`)
  await user(admin, `SELECT public.review_secure_handover('${booking}', '${evidence}', 'approved', 'Synthetic authorized approval')`)
  const nextStart = `((${end}) + 1)`
  const nextEnd = `(${nextStart} + interval '1 month')::date - 1`
  const request = number => user(renter, `SELECT public.request_lease_renewal('${booking}', '${uuid(number)}',
    ${nextEnd}, public.fixed_term_lease_quote('${listing}', ${nextStart}, ${nextEnd}), NULL, '{}'::jsonb)`)

  const declined = await request(66)
  await user(owner, `UPDATE public.bookings SET status='rejected' WHERE id='${declined}'`)
  assert.equal(await request(66), declined)
  assert.deepEqual(await events(declined, 'lease_renewal_%', owner), ['lease_renewal_requested|owner'])
  assert.deepEqual(await events(declined, 'lease_renewal_%', renter), ['lease_renewal_declined|renter'])
  assert.deepEqual(await events(declined, 'booking_%'), [])

  const accepted = await request(67)
  await user(owner, `UPDATE public.bookings SET status='accepted' WHERE id='${accepted}'`)
  assert.deepEqual(await events(accepted, 'lease_renewal_%', owner), ['lease_renewal_requested|owner'])
  assert.deepEqual(await events(accepted, 'lease_renewal_%', renter), ['lease_renewal_accepted|renter'])
  assert.deepEqual(await events(accepted, 'lease_renewal_%', other), [])
  assert.deepEqual(await events(accepted, 'booking_%'), [])
})

test('a payment backlog advances in bounded batches and sends each current phase once', async () => {
  const bookings = []
  for (const number of [70, 71, 72, 73, 74]) {
    const { booking } = await acceptedRental(number, {
      start: "date '2050-01-01'", end: "date '2050-01-12'", installments: 12,
    })
    bookings.push(booking)
  }
  const filter = `WHERE entity_id IN (${bookings.map(id => `'${id}'`).join(',')})`
  const notices = event => db.query(`SELECT count(*) FROM public.notifications ${filter} AND event_type='${event}'`).then(Number)
  const at = clock("date '2050-02-01'")
  const first = await runPayments(at)
  assert.equal(first.outcome, 'succeeded')
  assert.equal(first.records_evaluated, 50)
  assert.ok(first.payment_obligations_reminded > 0 && first.payment_obligations_reminded <= 50)
  assert.ok(await notices('secure_payment_overdue') < 120)
  for (let pass = 0; pass < 3; pass += 1) {
    const result = await runPayments(at)
    assert.equal(result.outcome, 'succeeded')
    assert.ok(result.records_evaluated <= 50)
  }
  assert.equal(await notices('secure_payment_overdue'), 120)
  assert.equal(await notices('secure_payment_due_soon'), 0)
  assert.equal(await notices('secure_payment_due_today'), 0)
  assert.equal(await notices('secure_payment_overdue_followup'), 0)
})

test('a retryable worker error rolls back its notification writes and logs only its SQLSTATE', async () => {
  const { booking, start } = await acceptedRental(80, { start: "date '2060-02-01'", end: "date '2060-02-28'" })
  const at = clock(start)
  await db.query(`CREATE FUNCTION erental_events.test_reminder_failure() RETURNS trigger
    LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.entity_id = '${booking}' THEN
        RAISE EXCEPTION 'Synthetic private failure detail.' USING ERRCODE = '40001';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER test_reminder_failure BEFORE INSERT ON public.notifications
      FOR EACH ROW EXECUTE FUNCTION erental_events.test_reminder_failure();`)
  try {
    let result
    // Earlier synthetic obligations can occupy the first page before this one.
    for (let pass = 0; pass < 3; pass += 1) {
      result = await runPayments(at)
      if (result.outcome === 'failed') break
    }
    assert.equal(result.outcome, 'failed')
    assert.equal(result.error_code, '40001')
    assert.equal(result.retry_eligible, true)
    assert.equal(result.notifications_generated, 0)
    assert.doesNotMatch(JSON.stringify(result), /Synthetic private failure detail/)
    assert.deepEqual(await events(booking, 'secure_payment_%'), [])
  } finally {
    await db.query('DROP TRIGGER test_reminder_failure ON public.notifications; DROP FUNCTION erental_events.test_reminder_failure()')
  }
  assert.equal((await runPayments(at)).outcome, 'succeeded')
  assert.deepEqual(await events(booking, 'secure_payment_%'), ['secure_payment_due_today|renter'])
})

test('the operator stop suppresses scheduled reminders and status persists without records or recipients', async () => {
  await service('SELECT public.set_rental_reminders_enabled(false)')
  const result = await run(clock(day))
  assert.equal(result.outcome, 'disabled')
  assert.equal(result.records_evaluated, 0)
  assert.equal(result.notifications_generated, 0)
  assert.equal(await db.query(`SELECT outcome, records_evaluated, retry_eligible
    FROM erental_events.rental_reminder_runs WHERE id=${result.id}`), 'disabled|0|f')
  await service('SELECT public.set_rental_reminders_enabled(true)')
})
