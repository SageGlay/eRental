import { Link } from 'react-router-dom'
import RequireAuth from './RequireAuth.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { translateKnown } from '../lib/localization.js'
import Icon from './Icon.jsx'
import PageHeading from './PageHeading.jsx'
import LoadError from './LoadError.jsx'

function AdministratorAccess({ children }) {
  const { isAdmin, adminError, retryAdmin } = useAuth()
  const { locale, t } = useLocale()
  if (adminError)
    return (
      <section className="container page">
        <LoadError onRetry={(event) => {
          event.currentTarget.closest('main')?.focus({ preventScroll: true })
          retryAdmin()
        }}>{translateKnown(locale, adminError)}</LoadError>
      </section>
    )
  if (isAdmin === null)
    return (
      <p className="container page" role="status">
        {t('checkingAdminAccess')}
      </p>
    )
  if (!isAdmin) {
    return (
      <section className="container page moderation-access">
        <Icon name="shield" size={36} />
        <PageHeading title={t('adminsOnly')}>
          <p>{t('adminAccessDescription')}</p>
        </PageHeading>
        <Link className="btn btn-primary" to="/">
          {t('backHome')}
        </Link>
        <Link className="btn btn-ghost" to="/profile">
          {t('profile')}
        </Link>
      </section>
    )
  }
  return children
}

export default function RequireAdmin({ children }) {
  return (
    <RequireAuth>
      <AdministratorAccess>{children}</AdministratorAccess>
    </RequireAuth>
  )
}
