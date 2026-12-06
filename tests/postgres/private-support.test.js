import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, literal, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_private_support')
const [requester, outsider, admin, ticket, reply, followup, closure, secondAdmin] = Array.from({ length: 8 }, (_, index) => uuid(index + 1))
const cappedTicket = uuid(100)
const query = (actor, sql, role) => db.query(asUser(actor, sql, role))
const open = (id, subject = 'Access request', category = 'privacy_access') =>
  "SELECT public.open_support_ticket('" + id + "','" + category + "','" + subject + "','Please review this synthetic request.')"
const respond = (id, message, status = 'NULL', target = ticket) =>
  "SELECT public.reply_to_support_ticket('" + target + "','" + id + "','" + message + "'," + status + ")"

async function seedTicket(target, messageCount, author = requester) {
  assert.equal(await query(author, open(target)), target)
  await db.query(`
    INSERT INTO public.support_ticket_messages(id, ticket_id, author_id, author_role, body, resulting_status)
    SELECT gen_random_uuid(), '${target}', '${admin}', 'administrator', 'Synthetic reply ' || number, 'awaiting_customer'
    FROM generate_series(2, ${messageCount}) AS replies(number);
    UPDATE public.support_tickets SET status = 'awaiting_customer' WHERE id = '${target}';
  `)
}

async function verifyClosure(target, messageId, actor, messageCount, body = 'Final response') {
  assert.equal(await query(requester, `SELECT status FROM public.support_tickets WHERE id = '${target}'`), 'closed')
  assert.equal(await query(requester, `SELECT count(id) FROM public.support_ticket_messages WHERE ticket_id = '${target}'`), String(messageCount))
  assert.equal(await query(requester, `SELECT id FROM public.support_ticket_messages
    WHERE ticket_id = '${target}' AND resulting_status = 'closed'`), messageId)
  assert.equal(await db.query(`SELECT count(*) FROM public.support_ticket_messages
    WHERE id = '${messageId}' AND ticket_id = '${target}' AND author_id = '${actor}'
      AND author_role = 'administrator' AND created_at IS NOT NULL AND body = ${literal(body)}`), '1')
}

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261205090030_private_support.sql')
  await db.query(
    "INSERT INTO auth.users(id) VALUES ('" + requester + "'),('" + outsider + "'),('" + admin + "'),('" + secondAdmin + "');" +
    "INSERT INTO public.admin_users(user_id) VALUES ('" + admin + "'),('" + secondAdmin + "');",
  )
  await seedTicket(cappedTicket, 100)
  const rpcPrivileges = `SELECT proowner, proacl, prosecdef, proconfig FROM pg_proc
    WHERE oid = 'public.reply_to_support_ticket(uuid,uuid,text,text)'::regprocedure`
  const baselinePrivileges = await db.query(rpcPrivileges)
  await db.query(read('supabase/migrations/20261206090003_support_ticket_closure.sql'))
  assert.equal(await db.query(rpcPrivileges), baselinePrivileges)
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
  assert.equal(await query(admin, 'SELECT count(*) FROM public.support_tickets'), '2')
  await assert.rejects(query(requester, 'SELECT author_id FROM public.support_ticket_messages'), /permission denied/)
  await assert.rejects(query(requester, "UPDATE public.support_tickets SET status='closed'"), /permission denied/)
  await assert.rejects(query(outsider, respond(reply, 'Unauthorized')), /Ticket unavailable/)
  await assert.rejects(query(requester, respond(reply, 'Unauthorized', "'closed'")), /Status change unavailable/)

  await query(admin, respond(reply, 'Please clarify the scope.', "'awaiting_customer'"))
  await query(requester, respond(followup, 'Only my account display name.'))
  await query(admin, respond(closure, 'The administrator reviewed the request.', "'closed'"))
  await query(admin, respond(closure, 'The administrator reviewed the request.', "'closed'"))
  await assert.rejects(query(requester, respond(uuid(50), 'New reply')), /Ticket is closed/)
  await verifyClosure(ticket, closure, admin, 4, 'The administrator reviewed the request.')
  assert.equal(await db.query('SELECT count(*) FROM public.profiles'), '4')
})

test('the final administrator reply closes a pre-upgrade 100-message ticket once and stays visible to its requester', async () => {
  const target = cappedTicket
  const finalMessage = uuid(101)
  const close = respond(finalMessage, 'Final response', "'closed'", target)
  await assert.rejects(query(outsider, close), /Ticket unavailable/)
  await assert.rejects(query(requester, close), /Status change unavailable/)
  await assert.rejects(query(null, close, 'anon'), /permission denied/)
  await assert.rejects(query(null, close, 'service_role'), /permission denied/)
  await assert.rejects(query(admin, respond(uuid(102), 'Ordinary reply', "'awaiting_customer'", target)), /Message limit reached/)
  await assert.rejects(query(requester, respond(uuid(103), 'Ordinary reply', 'NULL', target)), /Message limit reached/)

  const competingClosure = await db.race(asUser(admin, close),
    asUser(secondAdmin, respond(uuid(106), 'Competing closure', "'closed'", target)))
  assert.match(competingClosure?.stderr ?? '', /Ticket is closed/)
  await query(admin, close)
  await verifyClosure(target, finalMessage, admin, 101)
  await assert.rejects(query(admin, respond(finalMessage, 'Different text', "'closed'", target)), /could not be recorded/)
  await assert.rejects(query(admin, respond(uuid(104), 'Second closure', "'closed'", target)), /Ticket is closed/)
  await assert.rejects(query(requester, respond(uuid(105), 'Reopening reply', 'NULL', target)), /Ticket is closed/)
  assert.equal(await query(outsider, `SELECT count(id) FROM public.support_ticket_messages WHERE ticket_id = '${target}'`), '0')
  assert.equal(await query(outsider, `SELECT count(id) FROM public.support_tickets WHERE id = '${target}'`), '0')
})

test('an administrator cannot close their own ticket at the limit', async () => {
  const target = uuid(110)
  await seedTicket(target, 100, admin)
  await assert.rejects(query(admin, respond(uuid(111), 'Own ticket response', "'closed'", target)), /Status change unavailable/)
  assert.equal(await query(admin, `SELECT status FROM public.support_tickets WHERE id = '${target}'`), 'awaiting_customer')
})

test('the final ordinary reply and closure serialize at the limit', async () => {
  const target = uuid(120)
  const finalMessage = uuid(121)
  await seedTicket(target, 99)
  assert.equal(await db.race(
    asUser(admin, respond(uuid(122), 'Ordinary reply 100', "'awaiting_customer'", target)),
    asUser(secondAdmin, respond(finalMessage, 'Final response', "'closed'", target)),
  ), null)
  await verifyClosure(target, finalMessage, secondAdmin, 101)
})

test('closure at 99 messages serializes before an ordinary reply and rejects the reply', async () => {
  const target = uuid(130)
  const finalMessage = uuid(131)
  await seedTicket(target, 99)
  const error = await db.race(
    asUser(admin, respond(finalMessage, 'Final response', "'closed'", target)),
    asUser(secondAdmin, respond(uuid(132), 'Ordinary reply after closure', "'awaiting_customer'", target)),
  )
  assert.match(error?.stderr ?? '', /Ticket is closed/)
  await verifyClosure(target, finalMessage, admin, 100)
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
