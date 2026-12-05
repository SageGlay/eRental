import { Link } from 'react-router-dom'
import Icon from '../components/Icon.jsx'
import { useLocale } from '../context/LocaleContext.jsx'

export default function NotFound() {
  const { t } = useLocale()
  return (
    <section className="container page system-page">
      <p className="system-code" aria-hidden="true">404</p>
      <h1>{t('pageNotFound')}</h1>
      <p>{t('notFoundDescription')}</p>
      <div className="page-heading__actions">
        <Link className="btn btn-primary" to="/listings"><Icon name="search" size={18} />{t('browseRentals')}</Link>
        <Link className="btn" to="/">{t('backHome')}</Link>
      </div>
    </section>
  )
}
