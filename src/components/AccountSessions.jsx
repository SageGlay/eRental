import { useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient.js'
import { useLocale } from '../context/LocaleContext.jsx'
import { supportText } from '../lib/support.js'
import Dialog from './Dialog.jsx'

export default function AccountSessions() {
  const { locale } = useLocale()
  const tr = text => supportText(locale, text)
  const submitting = useRef(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState(null)

  async function revoke() {
    if (submitting.current) return
    submitting.current = true
    setBusy(true)
    try {
      const { error } = await supabase.auth.signOut({ scope: 'others' })
      if (error) throw error
      setFeedback({ text: 'Other sessions were revoked.' })
    } catch {
      setFeedback({ text: 'Could not revoke the other sessions. Try again.', failed: true })
    } finally {
      submitting.current = false
      setBusy(false)
      setConfirm(false)
    }
  }

  return <>
    <div className="profile-settings__row">
      <div>
        <h3>{tr('Other sessions')}</h3>
        {feedback && <p role={feedback.failed ? 'alert' : 'status'}>{tr(feedback.text)}</p>}
      </div>
      <button type="button" className="btn btn-small" onClick={() => { setFeedback(null); setConfirm(true) }}>
        {tr('Sign out other devices')}
      </button>
    </div>
    {confirm && <Dialog title={tr('Sign out other devices')} busy={busy} onClose={() => setConfirm(false)}>
      <p>{tr('This device stays signed in. Other devices will need to sign in again after their current access tokens expire.')}</p>
      <button type="button" className="btn btn-primary" onClick={revoke} disabled={busy}>{tr(busy ? 'Saving…' : 'Confirm sign out')}</button>
    </Dialog>}
  </>
}
