import { NavLink } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useNotifications } from '../context/NotificationsContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { accountText } from '../lib/accountLocale.js'
import Icon from './Icon.jsx'
import '../styles/notification-bell.css'

export default function NotificationBell() {
  const { user } = useAuth()
  const { unreadCount } = useNotifications()
  const { locale } = useLocale()
  if (!user) return null
  const title = accountText(locale, 'notifications')
  const label = unreadCount === null ? title : `${title}, ${unreadCount} ${accountText(locale, 'unreadCount')}`
  return (
    <NavLink to="/notifications" className="notification-bell" lang={locale} aria-label={label} title={label}>
      <Icon name="bell" size={21} />
      {unreadCount > 0 && (
        <span aria-hidden="true" className="notification-bell__count">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </NavLink>
  )
}
