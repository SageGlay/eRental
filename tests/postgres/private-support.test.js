import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_private_support')
const [requester, outsider, admin, ticket, reply, followup, closure] = Array.from({ length: 7 }, (_, index) => uuid(index + 1))
const query = (actor, sql, role) => db.query(asUser(actor, sql, role))
const open = (id, subject = 'Access request', category = 'privacy_access') =>
  "SELECT public.open_support_ticket('" + id + "','" + category + "','" + subject + "','Please review this synthetic request.')"
const respond = (id, message, status = 'NULL') =>
  "SELECT public.reply_to_support_ticket('" + ticket + "','" + id + "','" + message + "'," + status + ")"

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261204095252_admin_automation_overview.sql')
  await db.query(read('supabase/migrations/20261205090030_private_support.sql'))
  await db.query(
    "INSERT INTO auth.users(id) VALUES ('" + requester + "'),('" + outsider + "'),('" + admin + "');" +
    "INSERT INTO public.admin_users(user_id) VALUES ('" + admin + "');",
  )
})
after(db.stop)

test('keeps privacy requests private and tracks exact, idempotent responses without deleting records', async () => {
  await assert.rejects(query(null, open(ticket), 'anon'), /permission denied/)
  await assert.rejects(query(requester, open(ticket, 'abc', 'penalty')), /Invalid support ticket/)
  await assert.rejects(query(requester, open(ticket, ' ')), /Invalid support ticket/)
  assert.equal(await query(requester, open(ticket)), ticket)
  assert.equal(await query(requester, open(ticket)), ticket)
  await assert.rejects(query(requester, open(ticket, 'Other subject')), /could not be recorded/)
  assert.equal(await query(outsider, 'SELECT count(*) FROM public.support_tickets'), '0')
  assert.equal(await query(outsider, 'SELECT count(id) FROM public.support_ticket_messages'), '0')
  assert.equal(await query(admin, 'SELECT count(*) FROM public.support_tickets'), '1')
  await assert.rejects(query(requester, 'SELECT author_id FROM public.support_ticket_messages'), /permission denied/)
  await assert.rejects(query(requester, "UPDATE public.support_tickets SET status='closed'"), /permission denied/)
  await assert.rejects(query(outsider, respond(reply, 'Unauthorized')), /Ticket unavailable/)
  await assert.rejects(query(requester, respond(reply, 'Unauthorized', "'closed'")), /Status change unavailable/)

  await query(admin, respond(reply, 'Please clarify the scope.', "'awaiting_customer'"))
  await query(requester, respond(followup, 'Only my account display name.'))
  await query(admin, respond(closure, 'The administrator reviewed the request.', "'closed'"))
  await query(admin, respond(closure, 'The administrator reviewed the request.', "'closed'"))
  await assert.rejects(query(requester, respond(uuid(50), 'New reply')), /Ticket is closed/)
  assert.equal(await query(requester, 'SELECT status FROM public.support_tickets'), 'closed')
  assert.equal(await query(requester, 'SELECT count(id) FROM public.support_ticket_messages'), '4')
  assert.equal(await db.query('SELECT count(*) FROM public.profiles'), '3')
})

test('serializes the per-account intake quota for simultaneous requests', async () => {
  for (let number = 20; number < 24; number += 1) {
    assert.equal(await query(outsider, open(uuid(number))), uuid(number))
  }
  const second = await db.race(asUser(outsider, open(uuid(24))), asUser(outsider, open(uuid(25))))
  assert.match(second?.stderr ?? '', /Ticket limit reached/)
  assert.equal(await query(outsider, 'SELECT count(*) FROM public.support_tickets'), '5')
  assert.equal(await query(outsider, open(uuid(24))), uuid(24))
})
