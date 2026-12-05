import { useLocale } from '../../context/LocaleContext.jsx'
import { supportText } from '../../lib/support.js'
import { Link } from 'react-router-dom'
import Brand from '../Brand.jsx'
export default function Footer() {
  const { locale, setLocale, t } = useLocale()
  return (
    <footer className="footer" lang={locale}>
      <div className="container">
        <div className="footer__grid">
          <div>
            <Link to="/" aria-label={t('homeLabel')}>
              <Brand />
            </Link>
            <p className="footer__about">
              {t('footerAbout')}
            </p>
            <span className="footer__place">
              {t('footerPlace')}
            </span>
            <div className="footer__language">
              <label>
                {t('navigationLanguage')}
                <select value={locale} onChange={event => setLocale(event.target.value)}>
                  <option value="en" lang="en">English</option>
                  <option value="fil" lang="fil">Filipino</option>
                </select>
              </label>
              <p>{t('languageScope')}</p>
            </div>
          </div>
          <nav aria-label={t('explore')}>
            <h3>{t('exploreRentals')}</h3>
            <ul>
              <li>
                <Link to="/listings">{t('browseRentals')}</Link>
              </li>
              <li>
                <Link to="/#categories">{t('exploreCategories')}</Link>
              </li>
              <li>
                <Link to="/#how-it-works">{t('howRentingWorks')}</Link>
              </li>
            </ul>
          </nav>
          <nav aria-label={t('marketplace')}>
            <h3>{t('yourAccount')}</h3>
            <ul>
              <li>
                <Link to="/list">{t('listItem')}</Link>
              </li>
              <li>
                <Link to="/my-listings">{t('manageListings')}</Link>
              </li>
              <li>
                <Link to="/profile">{t('yourAccount')}</Link>
              </li>
              <li>
                <Link to="/verification">{t('verification')}</Link>
              </li>
            </ul>
          </nav>
        </div>
        <div className="footer__legal">
          <p>{t('paymentNotice')}</p>
          <nav aria-label={t('legal')}>
            <Link to="/terms">{t('terms')}</Link>
            <Link to="/privacy">{t('privacy')}</Link>
            <Link to="/help">{supportText(locale, 'Help and safety')}</Link>
          </nav>
        </div>
      </div>
    </footer>
  )
}
