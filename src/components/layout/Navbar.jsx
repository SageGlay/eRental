import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useLocale } from '../../context/LocaleContext.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { useUnreadCount } from '../../hooks/useUnreadCount.js'
import Brand from '../Brand.jsx'
import Icon from '../Icon.jsx'
import ThemeControl from '../ThemeControl.jsx'
import LanguageControl from '../LanguageControl.jsx'
import NotificationBell from '../NotificationBell.jsx'
import { accountText } from '../../lib/accountLocale.js'
import '../../styles/account-navigation.css'

const discover = ['/', 'discover', 'home']
const browse = ['/listings', 'browse', 'search']
const listings = ['/my-listings', 'myListings', 'grid']
const bookings = ['/bookings', 'bookings', 'calendar']
const messages = ['/messages', 'messages', 'message']
const accountLinks = [
  ['/profile', 'profile', 'user'],
  ['/verification', 'verification', 'shield'],
  ['/profile#account-settings', 'accountSettings', 'sliders'],
  ['/review-disputes', 'reviewDisputes', 'star'],
  ['/my-user-reports', 'accountReports', 'shield'],
]
const activityLinks = [
  ['/dashboard', 'dashboard', 'grid'],
  bookings,
  ['/payments', 'payments', 'wallet'],
  ['/saved', 'saved', 'bookmark'],
  ['/viewings', 'viewings', 'calendar'],
]

function TaskLinks({ items, unread = 0 }) {
  const { t } = useLocale()
  const { pathname, hash } = useLocation()
  const inSettings = pathname === '/profile' && hash === '#account-settings'
  return items.map(([to, label, icon]) => to.includes('#') ? (
    <Link key={to} to={to} aria-current={pathname + hash === to ? 'location' : undefined}><Icon name={icon} size={18} />{t(label)}</Link>
  ) : (
    <NavLink key={to} end={to === '/'} to={to} aria-current={to === '/profile' && inSettings ? false : undefined}>
      <Icon name={icon} size={18} />
      <span>{t(label)}</span>
      {to === '/messages' && unread > 0 && (
        <span className="nav-badge" aria-label={`${unread} ${t('unread')}`}>{unread}</span>
      )}
    </NavLink>
  ))
}
function AccountActions({ mobile = false }) {
  const { locale, t } = useLocale()
  const { user, profile, loading, signOut } = useAuth()
  if (loading)
    return (
      <span className="field__hint" role="status">
        {t('loadingAccount')}
      </span>
    )
  if (!user)
    return (
      <>
        <Link to="/login" className="btn btn-ghost">
          {t('login')}
        </Link>
        <Link to="/register" className="btn btn-primary">
          {t('signup')}
          <Icon name="arrowRight" size={16} />
        </Link>
      </>
    )
  const items = <>
    <div className="account-menu__groups">
      {[[accountText(locale, 'accountGroup'), accountLinks], [accountText(locale, 'activityGroup'), activityLinks]].map(([group, items]) => (
        <div className="account-menu__group" key={group} role="group" aria-label={group}>
          <p className="account-menu__label" aria-hidden="true">{group}</p>
          <TaskLinks items={items} />
        </div>
      ))}
    </div>
    <div className="account-menu__preferences" role="group" aria-label={accountText(locale, 'preferencesGroup')}>
      <p className="account-menu__label" aria-hidden="true">{accountText(locale, 'preferencesGroup')}</p>
      <div className="account-preferences">
        <ThemeControl settings inMenu />
        <LanguageControl labelVisible />
      </div>
    </div>
    <div className="account-menu__session" role="group" aria-label={accountText(locale, 'sessionGroup')}>
      <button type="button" onClick={signOut}>
        <Icon name="logOut" />
        {t('logout')}
      </button>
    </div>
  </>
  return (
    <>
      <Link to="/list" className="btn btn-primary">
        <Icon name="plus" size={18} />
        {t('listItem')}
      </Link>
      {mobile ? (
        <div className="mobile-account">
          <p className="account-menu__identity">{profile?.display_name ?? t('account')}</p>
          {items}
        </div>
      ) : (
        <details className="account-menu">
          <summary aria-label={t('account')}>
            <Icon name="user" />
            <Icon name="chevronDown" size={14} />
          </summary>
          <div className="account-menu__panel">
            <p className="account-menu__identity">{profile?.display_name ?? t('account')}</p>
            {items}
          </div>
        </details>
      )}
    </>
  )
}
export default function Navbar() {
  const { locale, t } = useLocale()
  const { user, isAdmin } = useAuth()
  const unread = useUnreadCount()
  const taskLinks = user
    ? [bookings, messages, listings, ...(isAdmin ? [['/admin/workspace', 'admin', 'shield']] : [])]
    : [discover, ['/#categories', 'categories', 'grid'], ['/list', 'listItem', 'plus']]
  const shortcuts = user
    ? [discover, browse, bookings, messages]
    : [discover, browse, ['/list', 'listItem', 'plus'], ['/login', 'login', 'user']]
  const menuLinks = user
    ? [listings, ...(isAdmin ? [['/admin/workspace', 'admin', 'shield']] : [])]
    : [['/#categories', 'categories', 'grid'], ['/#how-it-works', 'howRentingWorks', 'key']]
  const [open, setOpen] = useState(false)
  const toggle = useRef(null)
  const header = useRef(null)
  const lastFocused = useRef(null)
  const { pathname, hash } = useLocation()
  useEffect(() => {
    const breakpoint = matchMedia('(min-width: 1200px)')
    const remember = (event) => {
      lastFocused.current = event.target
    }
    const recover = () => {
      const previous = lastFocused.current
      const wasMobile =
        previous === toggle.current ||
        header.current?.querySelector('#mobile-menu')?.contains(previous)
      const wasDesktop =
        header.current?.querySelector('.navbar__links')?.contains(previous) ||
        header.current?.querySelector('.navbar__actions')?.contains(previous)
      setOpen(false)
      header.current?.querySelectorAll('details[open]').forEach((element) => {
        element.open = false
      })
      if (breakpoint.matches && wasMobile)
        requestAnimationFrame(() =>
          (
            header.current?.querySelector('.account-menu > summary') ||
            header.current?.querySelector('.navbar__links a')
          )?.focus(),
        )
      if (!breakpoint.matches && wasDesktop)
        requestAnimationFrame(() => toggle.current?.focus())
    }
    document.addEventListener('focusin', remember)
    breakpoint.addEventListener('change', recover)
    return () => {
      document.removeEventListener('focusin', remember)
      breakpoint.removeEventListener('change', recover)
    }
  }, [])
  useEffect(() => {
    setOpen(false)
    header.current?.querySelectorAll('details[open]').forEach((el) => {
      el.open = false
    })
  }, [pathname, hash])
  useEffect(() => {
    const close = (e) => {
      // The top-layer modal owns Escape and pointer interactions until it closes.
      if (document.querySelector('dialog[open]')) return
      if (e.type === 'keydown' && e.key !== 'Escape') return
      const expanded = header.current?.querySelector('details[open]')
      if (expanded && (e.type === 'keydown' || !expanded.contains(e.target))) {
        expanded.open = false
        if (e.type === 'keydown') expanded.querySelector('summary').focus()
      }
      if (open && (e.type === 'keydown' || !header.current?.contains(e.target))) {
        setOpen(false)
        if (e.type === 'keydown') toggle.current?.focus()
      }
    }
    document.addEventListener('keydown', close)
    document.addEventListener('pointerdown', close)
    return () => {
      document.removeEventListener('keydown', close)
      document.removeEventListener('pointerdown', close)
    }
  }, [open])
  return (
    <>
      <header className="navbar" ref={header}>
        <div className="container navbar__inner">
          <Link lang={locale} to="/" aria-label={t('homeLabel')} className="brand-link">
            <Brand />
          </Link>
          <Link lang={locale} to="/listings#q" className="nav-search" aria-label={t('searchRentals')} title={t('searchRentals')}>
            <Icon name="search" size={18} />
            <span>{t('searchRentals')}</span>
          </Link>
          <nav lang={locale} className="navbar__links" aria-label={t('mainNav')}>
            <TaskLinks items={taskLinks} unread={unread} />
          </nav>
          <div className="navbar__end">
            <NotificationBell />
            <ThemeControl />
            <div lang={locale} className="navbar__actions">
              <AccountActions />
            </div>
            <button
              ref={toggle}
              lang={locale}
              type="button"
              className="navbar__toggle"
              aria-expanded={open}
              aria-controls="mobile-menu"
              aria-label={open ? t('closeMenu') : t('openMenu')}
              onClick={() => setOpen(!open)}
            >
              <Icon name={open ? 'x' : 'menu'} />
            </button>
          </div>
        </div>
        {open && (
          <nav
            id="mobile-menu"
            lang={locale}
            className="mobile-menu container"
            aria-label={t('mobileNav')}
          >
            <TaskLinks items={menuLinks} />
            <AccountActions mobile />
          </nav>
        )}
      </header>
      <nav lang={locale} className="mobile-shortcuts" aria-label={t('quickNav')}>
        <TaskLinks items={shortcuts} unread={unread} />
      </nav>
    </>
  )
}
