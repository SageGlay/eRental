// No browser HTTP-cache reuse or storage of API/auth responses. This does
// not replace server Cache-Control, RLS, or a secure hosting configuration.
// Preserve caller headers, body, credentials, method and cancellation signal.
export function privateFetch(input, init = {}, fetcher = globalThis.fetch) {
  return fetcher(input, { ...init, cache: 'no-store', referrerPolicy: 'no-referrer' })
}

// Recovery has an isolated client and a deadline; retain caller cancellation.
export function recoveryFetch(input, init = {}, fetcher = globalThis.fetch) {
  const deadline = AbortSignal.timeout(15000)
  const caller = init.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : null)
  return privateFetch(input, {
    ...init,
    signal: caller ? AbortSignal.any([caller, deadline]) : deadline,
  }, fetcher)
}
