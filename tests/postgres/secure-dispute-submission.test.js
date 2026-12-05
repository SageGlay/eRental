import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { asUser, disposableDatabase, read, uuid } from './helpers/disposable-database.js'
import { applyLeaseChain } from './helpers/lease-chain.js'

const db = disposableDatabase('erental_dispute_submission')
const [owner, renter, outsider, listing, firstCase, otherCase, statement] = Array.from(
  { length: 7 }, (_, index) => uuid(index + 1),
)
const migration = '20261205090003_secure_dispute_submission_recovery.sql'
let booking

const open = (reference, category, note) =>
  "SELECT public.open_secure_dispute('" + booking + "','" + reference + "','" + category + "','" + note + "')"

before(async () => {
  await db.start()
  await applyLeaseChain(db.query, '20261204095252_admin_automation_overview.sql')
  await db.query(read('supabase/migrations/' + migration))
  await db.query(
    "INSERT INTO auth.users(id) VALUES ('" + owner + "'),('" + renter + "'),('" + outsider + "');" +
    "UPDATE public.profiles SET verified_kind='identity', verified_at=now();" +
    'INSERT INTO public.listings(id, owner_id, category_id, title, description, price, location_text) ' +
    "SELECT '" + listing + "','" + owner + "',id,'Synthetic camera','Synthetic test rental',100,'Test area' " +
    "FROM public.categories WHERE slug='other';",
  )
  booking = await db.query(asUser(renter,
    "INSERT INTO public.bookings(listing_id,renter_id,start_date,end_date) VALUES ('" +
    listing + "','" + renter + "',CURRENT_DATE+3,CURRENT_DATE+4) RETURNING id",
  ))
  await db.query(asUser(owner, "UPDATE public.bookings SET status='accepted' WHERE id='" + booking + "'"))
})
after(db.stop)

test('serializes concurrent no-show reports without falsely acknowledging the second statement', async () => {
  await assert.rejects(db.query(asUser(outsider, open(firstCase, 'owner_no_show', 'Synthetic account'))), /Dispute unavailable/)
  await assert.rejects(db.query(asUser(renter, open(firstCase, 'owner_no_show', ' '))), /Dispute unavailable/)
  const renterReport = open(firstCase, 'owner_no_show', 'Renter watched the pickup point')
  const otherReport = open(otherCase, 'renter_no_show', 'Owner waited at the agreed place')
  const otherError = await db.race(asUser(renter, renterReport), asUser(owner, otherReport))
  assert.match(otherError?.stderr ?? '', /A dispute is already open/)
  assert.equal(await db.query(asUser(renter, renterReport)), firstCase)
  await assert.rejects(db.query(asUser(renter, open(firstCase, 'owner_no_show', 'Changed body'))), /reference conflict/)
  assert.equal(await db.query('SELECT count(*) FROM public.secure_release_holds'), '1')
  assert.equal(await db.query('SELECT count(*) FROM public.secure_dispute_statements'), '1')

  const append = "SELECT public.add_secure_dispute_statement('" + firstCase + "','" + statement +
    "','statement','Owner waited at the agreed place',false)"
  await db.query(asUser(owner, append))
  await db.query(asUser(owner, append))
  assert.equal(await db.query('SELECT count(*) FROM public.secure_dispute_statements'), '2')
  assert.equal(await db.query(asUser(outsider, 'SELECT count(*) FROM public.secure_dispute_statements')), '0')
})
