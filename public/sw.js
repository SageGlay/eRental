// Network-only service worker. Never store user records or replay mutations.
const offlineHtml = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline · eRental</title><style>html{color-scheme:light dark}body{font:1rem/1.6 system-ui,sans-serif;margin:0;padding:24px;background:#eee9df;color:#1b2632}main{max-width:36rem;margin:12vh auto}h1{font-size:clamp(1.8rem,5vw,2.6rem);line-height:1.2}a{display:inline-block;padding:12px 20px;background:#2c3b4d;color:white;border-radius:8px;text-decoration:underline}a:focus-visible{outline:3px solid #a35139;outline-offset:4px}@media(prefers-color-scheme:dark){body{background:#1b2632;color:#eee9df}a{background:#ffb162;color:#1b2632}}</style><main><p>eRental · Online rental marketplace</p><h1>You’re offline</h1><p>Reconnect to check availability, view rental records or make changes. No payment or other action has been queued by this page.</p><a href="/">Return to eRental</a></main></html>'
self.addEventListener('fetch', event => {
  const request = event.request
  // API, storage, scripts, images, cross-origin requests and writes bypass us.
  if (request.method !== 'GET' || request.mode !== 'navigate' || new URL(request.url).origin !== self.location.origin) return
  event.respondWith(fetch(request, { cache: 'no-store' }).catch(() => new Response(offlineHtml, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    },
  })))
})
