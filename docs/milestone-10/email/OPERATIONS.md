# Marketplace email activation and operations

The database starts in `disabled` and the worker uses `disabled` when its mode is absent or invalid. Activation requires a matching database and Edge Function mode. Marketplace email uses the Resend API. Supabase Auth controls its own confirmation and password recovery messages through Auth configuration.

## Staging and activation

| Mode | Database admission | Worker behavior |
| --- | --- | --- |
| `disabled` | New notifications do not queue. | An authorized invocation returns zero claims without calling the database. |
| `mock` | Verified fixture addresses at `example.test` only. | Renders templates locally and records synthetic acceptance without provider access. |
| `provider_test` | Verified fixture addresses at `example.test` only. | Sends a fixed synthetic message from `onboarding@resend.dev` to `delivered@resend.dev` after explicit approval. |
| `real` | Eligible marketplace members with current verified email, explicit opt-in and a matching category. | Uses the verified sender and confirmed eRental website, after owner approval. |

1. Apply the migrations to the designated environment in order. Verify that the settings row is `disabled` and authenticated clients lack worker RPC access.
2. Prepare the Edge Function runtime on the designated staging project. Use the platform’s service-role credentials for the database client and a dedicated random 32–128 character `ERENTAL_EMAIL_WORKER_TOKEN`. Invoke internally by POST with `x-erental-email-worker-token` and an empty body or `{}`. Supply the gateway credential for the project’s standard Edge Function verification. Keep both credentials in secret storage and out of frontend builds and scheduler logs.
3. Rehearse using `ERENTAL_EMAIL_DELIVERY_MODE=mock` and synthetic confirmed `@example.test` accounts. An authorized database operator can change the database mode in a controlled rollout using the statement below. Verify a new opted-in event, a revoked event and the matching admin counts. Provider test requires separate approval through `ERENTAL_EMAIL_PROVIDER_TEST_APPROVED=yes` and `RESEND_API_KEY` before switching both modes to `provider_test`.
4. A real rollout requires owner approval. Confirm the eRental HTTPS origin, a verified marketplace sender domain, restricted provider credentials, complaint and bounce handling, and operational access for unknown-outcome review. Set `ERENTAL_EMAIL_REAL_APPROVED=yes`, `ERENTAL_EMAIL_FROM_ADDRESS`, `ERENTAL_EMAIL_SITE_ORIGIN` and `RESEND_API_KEY` on the approved server project. The site setting is an HTTPS origin without application paths or credentials. Approve the worker deployment and invocation schedule separately. Switch the database to `real` only when the worker’s gates and the verified invitation flow are ready.
5. To pause, set the database mode to `disabled` and pause invocation. A new mode creates a new queue generation. After reactivation, any still-pending previous-generation jobs are suppressed during worker maintenance. Already dispatched requests can still finish.

Example database-owner statement for a designated test project.

```sql
UPDATE erental_events.transactional_email_settings SET mode = 'mock' WHERE singleton;
```

## Admission, dispatch and retries

Only a new notification can create a queue job. The six category bits and independent delivery opt-in are checked against the live preference row. The pre-existing preview records are never replayed. Each job holds an address fingerprint scoped to its mode generation and confirmation timestamp. The worker gets the current address only after the `real` dispatch check. The queue has one job per notification and channel, and an expired, unsent claim can be re-leased. The final database check revalidates the preference revision, verified identity, current account eligibility and authoritative rental event. A concurrent write to a checked source defers the job without consuming an attempt.

The dispatch check commits before the external request starts. A preference change, account change or obsolete event committed after that check may occur before Resend responds or during the short interval before the function opens the request. The database cannot atomically revoke that dispatch across the network. An update committed before the final check is observed before sending, and a provider call with an unknown result is never automatically retried.

Each job has three attempts at most over a 12-hour queue lifetime. Explicit rate limits and classified temporary errors can retry under the same `Idempotency-Key`, taking the larger of provider `Retry-After` and the database backoff. Resend retains the key for 24 hours and returns the original successful result for the same key and payload. If sender, website or template changes while a retry is pending and the provider reports a key conflict, the job moves to `unknown`. Timeouts, unexpected provider failures, malformed successful responses and expired leases after dispatch also move to `unknown`. [Resend sending guidance](https://github.com/resend/resend-skills/blob/main/skills/resend/references/sending/best-practices.md) · [Resend API contract](https://github.com/resend/resend-openapi/blob/main/resend.yaml)

## Review an unknown outcome

Use the admin automation summary to detect a growing unknown or failure count. An authorized operator can inspect the restricted outbox for timestamps, job ID, mode and sanitized outcome code, then compare the `erental-transactional-v1/<job ID>` key and the dispatch time with authorized provider logs where available. Record the confirmed result through the incident process. Leave the job in `unknown` when evidence is insufficient and keep the customer’s in-app record as the source of rental activity. Do not replay or recreate that job to test an uncertain result.

An `accepted` row records the provider’s acknowledgement and message ID. Mock acceptance is reported separately as synthetic. Verified delivery, bounce and complaint events are outside this worker’s scope. For real rollout, use the approved provider account’s suppression controls and operations review to handle these outcomes. The development validation used a disposable database, a mocked HTTP transport, and browser-rendered synthetic examples.
