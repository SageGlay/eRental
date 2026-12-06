# Support and account operations

The public Help and safety page points users to booking records, message and listing reports, verification, and notification preferences. Signed-in users can open an account, marketplace, technical, privacy access, correction, or deletion request. Follow-up messages stay in the private ticket. The administrator queue can reply, await a customer response, and close a reviewed request. Existing reports and rental disputes retain their separate evidence and financial controls.

Migration 20261205090030 grants ticket reads to the requester and administrators. Customers can read their own tickets and write through validated RPCs. Administrators cannot mark their own tickets reviewed. Replies record the internal author and decision timestamp. The client receives the author role and message detail. Ticket and message quotas are checked under transaction locks. Submission IDs allow exact retries after a lost response. The history preserves messages and status transitions.

At 100 messages, the requester can still read the ticket. An eligible administrator can add a final reply to close it. Migration 20261206090003 records that reply and closes the ticket in the same transaction. The requester can read the final reply in the history. If the response is interrupted, retry the same submission to check its result without adding another message.

Review privacy requests in the administrator queue. Establish the requester's authority through the approved verification process before taking action. Keep raw identity evidence and sensitive information out of tickets and replies. The privacy workflow tracks requests and decisions. Execution of access exports, redaction, or deletion depends on the approved privacy and financial retention policies. The customer-facing policies, support contact and retention periods require owner approval.

The profile uses Supabase Auth to revoke other refresh sessions. The current device stays signed in. Existing access tokens on other devices expire according to the Auth configuration. The password recovery route remains the entry point for password changes.
