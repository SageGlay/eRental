import { isAuthApiError, isAuthSessionMissingError } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { supportText } from '../lib/support.js'
import Dialog from './Dialog.jsx'

const RESPONSE_DEADLINE_MS = 15_000
const activeRevocations = new Map()
const messages = {
  revoked: 'Other sessions were revoked.',
  rejected: 'Could not revoke the other sessions. Try again.',
  waiting: 'We haven’t received confirmation. You can keep using eRental while this request finishes.',
  unknown: 'Could not confirm sign-out. Check your other devices before trying again.',
}

function revocationFailure(error) {
  if (isAuthSessionMissingError(error) || (
    isAuthApiError(error) && error.status >= 400 && error.status < 500 && ![408, 499].includes(error.status)
  )) return 'rejected'
  return 'unknown'
}

export default function AccountSessions() {
  const { user, session } = useAuth()
  const { locale } = useLocale()
  const tr = text => supportText(locale, text)
  const accountId = user?.id
  const [confirm, setConfirm] = useState(false)
  const [request, setRequest] = useState(() => activeRevocations.get(accountId))
  const [feedback, setFeedback] = useState(() => request && Date.now() >= request.deadline ? 'waiting' : null)
  const busy = Boolean(request) && feedback !== 'waiting'

  useEffect(() => {
    if (!request) return
    let mounted = true
    const timeout = setTimeout(() => setFeedback('waiting'), Math.max(0, request.deadline - Date.now()))
    request.outcome.then(result => {
      if (!mounted) return
      clearTimeout(timeout)
      setFeedback(result)
      setRequest(undefined)
      setConfirm(false)
    })
    return () => {
      mounted = false
      clearTimeout(timeout)
    }
  }, [request])

  function revoke() {
    if (activeRevocations.has(accountId)) return
    if (!accountId || !session?.access_token) {
      setFeedback('rejected')
      setConfirm(false)
      return
    }
    const deadline = Date.now() + RESPONSE_DEADLINE_MS
    // Call the scoped logout endpoint with the current user's token. This SDK
    // method preserves the session and surfaces Auth's authorization errors.
    const outcome = supabase.auth.admin.signOut(session.access_token, 'others')
      .then(({ error }) => error ? revocationFailure(error) : 'revoked', revocationFailure)
      .finally(() => activeRevocations.delete(accountId))
    const pending = { deadline, outcome }
    // Auth does not expose cancellation here. Keep the lock across a UI
    // timeout or navigation until the original request actually settles.
    activeRevocations.set(accountId, pending)
    setFeedback(null)
    setRequest(pending)
  }

  const notice = feedback && <p role={feedback === 'revoked' ? 'status' : 'alert'}>{tr(messages[feedback])}</p>
  return <>
    <div className="profile-settings__row">
      <div>
        <h3>{tr('Other sessions')}</h3>
        {!confirm && notice}
      </div>
      <button type="button" className="btn btn-small" onClick={() => { if (!request) setFeedback(null); setConfirm(true) }}>
        {tr('Sign out other devices')}
      </button>
    </div>
    {confirm && <Dialog title={tr('Sign out other devices')} busy={busy} onClose={() => setConfirm(false)}>
      <p>{tr('This device stays signed in. Other devices will need to sign in again after their current access tokens expire.')}</p>
      {notice}
      <button type="button" className="btn btn-primary" onClick={revoke} disabled={Boolean(request)}>{tr(busy ? 'Signing out other devices…' : 'Confirm sign out')}</button>
    </Dialog>}
  </>
}
