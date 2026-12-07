# eRental

eRental is a web-based rental marketplace for Iligan City. We developed it as an academic project to make it easier for renters to find available items and spaces, and for rental owners and businesses to manage their listings and bookings in one place.

Users can browse without an account. A registered user can rent items and manage their own listings using the same account.

## Features

**Renters**
- Search, filter, compare and save rental listings.
- Check availability, request rentals and arrange viewing appointments.
- Review rental agreements, complete simulated checkout and track rental progress.
- Message owners, submit handover and return evidence, and leave eligible reviews.

**Rental owners**
- Create, edit and manage listings, photos, drafts and availability.
- Review rental applications and manage bookings, agreements and fixed-term leases.
- Track rental schedules, payment records and listing activity.

**Administrators**
- Review individual and business verification requests.
- Manage reports, listings, account restrictions and support tickets.
- Review rental disputes and eligible settlement requests.

The website also includes in-app notifications, a financial center, and light and dark appearance settings.

## Built with

- React, Vite and React Router
- Supabase (Authentication, PostgreSQL, Storage and Realtime)
- CSS
- Cloudflare Pages for hosting
- Playwright and Node.js for testing

## Running the project locally

Install Git and Node.js 22 or newer.

Clone the repository and install its dependencies:

```bash
git clone https://github.com/SageGlay/eRental.git
cd eRental
npm ci
```

Copy `.env.example` to `.env` and fill in the public configuration for an authorized eRental Supabase environment.

```env
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
```

Use the public publishable or anon key only. Never use a service-role key or database password in the frontend. Do not commit the `.env` file.

Start the development server:

```bash
npm run dev
```

Open the local URL shown in the terminal (usually http://localhost:5173).

For more detailed setup instructions, including Windows PowerShell, see [Local setup and testing](LOCAL_SETUP_AND_TESTING.md).

## Testing the system

For the academic demonstration, use the dedicated test accounts provided separately by the project team. Renter, owner, business and administrator credentials are not included in this public repository.

A typical rental demonstration follows these steps:

1. Browse a listing and submit a rental request.
2. Sign in as the owner and review the request.
3. Once accepted, prepare and acknowledge the rental agreement.
4. Complete the eligible simulated payment.
5. Follow the handover, rental, return and settlement steps as they become available.

Some actions require verified accounts, eligible rental dates or administrator review.

To run the automated checks:

```bash
npx playwright install chromium
npm run test:unit
npm test
npm run test:db
npm run build
```

The browser tests use simulated API responses. The database tests require Docker and run against disposable PostgreSQL environments. These checks do not replace testing with authorized accounts against the hosted backend.

## Project structure

| Folder | Contents |
| --- | --- |
| `src/pages/` | Application pages |
| `src/components/` | Shared interface components |
| `src/hooks/` and `src/context/` | Application state and reusable logic |
| `src/lib/` | Supabase client and application utilities |
| `src/styles/` | Styles and design tokens |
| `supabase/` | Database migrations, contracts and Edge Functions |
| `tests/` | Unit, browser and database tests |

## Notes and limitations

eRental is an academic prototype. Payments, deposits, refunds and payouts are simulated; no actual money is transferred. Live transactional email and automatic rental reminders are outside the enabled release scope. Password recovery depends on the configured authentication email service.

The system supports the recording of rental agreements and physical handover or return evidence, but the actual exchange of items takes place between the renter and owner.

Existing Supabase environments must follow the reviewed migration history. Do not reset or replay the foundation schema against an existing hosted database. Follow the [production release guide](PRODUCTION_RELEASE.md) for database and deployment changes, including recovery and approval checks.

## Documentation

- [Design system](DESIGN.md)
- [Interaction and UX guidelines](UX-CONTRACT.md)
- [Interface screenshots and handoff](ERENTAL_3_HANDOFF.md)
- [Verification testing](VERIFICATION_TESTING.md)
- [QA remediation](docs/finalization/qa-remediation.md)
- [Release readiness](RELEASE_READINESS.md)
- [Production release guide](PRODUCTION_RELEASE.md)
