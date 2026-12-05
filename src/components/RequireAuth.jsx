import { Navigate, useLocation } from 'react-router-dom'
import { Fragment, useEffect, useRef } from 'react'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import LoadError from './LoadError.jsx'

// Wrap any page that needs a signed-in user: <RequireAuth><MyPage /></RequireAuth>
export default function RequireAuth({ children }) {
  const { user, loading, authError, retrySession } = useAuth()
  const { locale, t } = useLocale()
  const location = useLocation()
  const previouslySignedIn = useRef(false)
  useEffect(() => { if (user) previouslySignedIn.current = true }, [user])
  if (loading) return <p className="container page" role="status">{t('loadingMore')}</p>
  if (authError) return (
    <section className="container page">
      <LoadError onRetry={(event) => {
        event.currentTarget.closest('main')?.focus({ preventScroll: true })
        retrySession()
      }}>{translateKnown(locale, authError)}</LoadError>
    </section>
  )
  if (!user) {
    const state = previouslySignedIn.current ? null : { returnTo: location.pathname + location.search + location.hash }
    return <Navigate to="/login" replace state={state} />
  }
  return <Fragment key={user.id}>{children}</Fragment>
}
