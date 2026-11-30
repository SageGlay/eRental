# Complete rental management — first development increment (PB-014)

## Scope
This increment adds a read-only month calendar to existing listing detail booking requests and to the owner's listing detail. It preserves the native inclusive date inputs and existing booking creation/status/payment flows. It calls the existing `listing_booked_ranges` RPC through `useListingAvailability`, not a new backend. No booking identities or other participants' data are fetched. The calendar is not a substitute for transactional overlap checks.

The connected Supabase catalog at review still reports the eight original migration versions and twelve original application tables; the availability RPC returns accepted booking dates only. Its existing anonymous EXECUTE grant and lack of an explicit listing visibility check are a pre-existing API hardening issue. This increment does not extend calendar UI to signed-out visitors and does not change the hosted RPC or grants. Full public availability, owner-wide schedule and permission verification remain open. No database changes were made.

Dates without accepted bookings are labelled “No confirmed booking,” not guaranteed availability. Past dates and unavailable listings have separate states. The calendar displays the current month and eleven future months. It does not limit the existing date inputs. Pending applications and viewings do not reserve inventory.

## Tests
Pure date logic: `node --test tests/unit/availability-calendar.test.js`. Browser/build and hosted checks must be executed before release. Manual: open an available listing as renter, inspect a month containing an accepted booking (including first and last dates), advance month, refresh, confirm loading/error does not imply availability, submit overlapping dates and verify rejection. As owner open own listing, inspect the same calendar and unavailable state. Confirm no horizontal overflow at 320/390 px, both themes, keyboard navigation and screen-reader labels. Verify other existing booking flows remain unchanged.

## Backlog
PB-014 partially implemented: signed-in renter/owner listing calendar added. Full public visibility and owner-wide calendar are deferred. PB-020, PB-023, PB-024, PB-025 and related notification extensions remain separate work. No Scrum status changed. The earlier six migrations and hosted acceptance remain release gates.
