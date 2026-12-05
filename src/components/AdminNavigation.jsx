import { useLocale } from '../context/LocaleContext.jsx'
import { NavLink, useLocation } from 'react-router-dom'
import { adminText } from '../lib/adminLocalization.js'
import Icon from './Icon.jsx'
import '../styles/admin-workspace.css'

const groups = [
  {
    name: 'Marketplace management',
    links: [['/admin/workspace', 'Management workspace', 'grid'], ['/admin/support', 'Support queue', 'message']],
  },
  {
    name: 'Safety and moderation',
    links: [
      ['/admin', 'Listing reports', 'box'],
      ['/admin/verification', 'Account verification', 'user'],
      ['/admin/conversation-reports', 'Conversation reports', 'message'],
      ['/admin/review-disputes', 'Review disputes', 'star'],
    ],
  },
  {
    name: 'Rental operations',
    links: [
      ['/admin/handovers', 'Handover verification', 'key'],
      ['/admin/settlements', 'Return and refund review', 'check'],
      ['/admin/transactions/disputes', 'Transaction disputes', 'shield'],
    ],
  },
]

function NavigationGroups({ locale, onActivate }) {
  return (
    <div className="admin-section-nav__links">
      {groups.map(({ name, links }) => (
        <section key={name} className="admin-section-nav__group">
          <p className="admin-section-nav__group-name">{adminText(locale, name)}</p>
          <ul aria-label={adminText(locale, name)}>
            {links.map(([to, label, icon]) => (
              <li key={to}>
                <NavLink end to={to} onClick={onActivate}>
                  <Icon name={icon} size={18} />
                  <span>{adminText(locale, label)}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

export default function AdminNavigation() {
  const { locale } = useLocale()
  const { pathname } = useLocation()
  const current = groups.flatMap(({ links }) => links).find(([path]) => path === pathname)
  const title = adminText(locale, 'Administration')
  const activeSection = current ? adminText(locale, current[1]) : title
  return (
    <nav lang={locale} className="admin-section-nav" aria-label={title}>
      <details className="admin-section-nav__disclosure">
        <summary>
          <Icon name="shield" size={18} />
          <span>
            <small>{title}</small>
            <strong>{activeSection}</strong>
          </span>
          <Icon name="chevronDown" size={16} className="admin-section-nav__chevron" />
        </summary>
        <NavigationGroups locale={locale} onActivate={event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
          const disclosure = event.currentTarget.closest('details')
          disclosure.open = false
          if (event.currentTarget.getAttribute('aria-current') === 'page') disclosure.querySelector('summary').focus()
        }} />
      </details>
      <div className="admin-section-nav__desktop">
        <p className="admin-section-nav__title"><Icon name="shield" size={18} />{title}</p>
        <NavigationGroups locale={locale} />
      </div>
    </nav>
  )
}
