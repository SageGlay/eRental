import { useLocale } from '../context/LocaleContext.jsx'
import { Link } from 'react-router-dom'
import Icon from './Icon.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import '../styles/account-auth.css'

export default function AccountFormFrame({
  title,
  description,
  mode,
  returnTo,
  children,
}) {
  const { locale, t } = useLocale()
  const { user } = useAuth()
  const signingIn = mode === 'login' || mode === 'register'
  return (
    <section lang={locale} className="container page account-entry">
      <Link
        className="account-entry__back"
        to={signingIn || user ? '/listings' : '/login'}
      >
        <Icon name="arrowLeft" size={16} />
        {signingIn || user ? t('browseRentals') : t('backLogin')}
      </Link>
      <div className="account-entry__sheet">
        <header className="account-entry__head">
          <div className="account-entry__symbol" aria-hidden="true">
            <Icon name={signingIn ? 'user' : 'key'} size={24} />
          </div>
          <h1>{title}</h1>
          <p>{description}</p>
        </header>
        <div className="account-entry__body">
          {signingIn && (
            <nav className="account-entry__modes" aria-label={t('accountAccess')}>
              <Link
                to="/login"
                state={{ returnTo }}
                aria-current={mode === 'login' ? 'page' : undefined}
              >
                {t('login')}
              </Link>
              <Link
                to="/register"
                state={{ returnTo }}
                aria-current={mode === 'register' ? 'page' : undefined}
              >
                {t('createAccount')}
              </Link>
            </nav>
          )}
          {children}
        </div>
      </div>
    </section>
  )
}
