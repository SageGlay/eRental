# Interface polish verification

The document language follows the current English or Filipino preference, including changes from another tab. The title matches the actual route and uses the selected language. Unrecognized paths show a translated recovery page with working Browse and Home links. The unused ComingSoon component had no imports or routes.

On route changes, keyboard focus moves to the main content. Query-only filters preserve focus. Fragment navigation skips hidden, inert and disabled controls and waits for the actual destination to become focusable. Sign-in and administrator checks retain the existing session and role restrictions while exposing localized loading, retry and denial states.

Chromium verified the guest recovery page at 320 pixels across light and dark themes. The Playwright case checks skip-link focus, keyboard navigation, 44-pixel minimum controls, absence of horizontal overflow, reduced motion, text contrast of at least 4.5:1 and focus contrast of at least 3:1 for the tested action. It also checks the document language and page title after the visitor changes languages. A second case exercises localized administrator status, an interrupted access lookup, keyboard retry and privilege denial. The account-recovery and discovery suites cover the associated guest and signed-in flows.

These checks cover the specified routes and controls in Chromium. A manual screen-reader and keyboard audit of every guest, renter, owner and administrator route remains necessary for a WCAG 2.2 AA assessment. Ask a native Filipino speaker to review final terminology, especially transaction, privacy and support wording. User-authored descriptions and canonical internal values retain their original language and keys.
