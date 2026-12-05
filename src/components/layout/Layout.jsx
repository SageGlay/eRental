import { Suspense, useEffect, useRef, useState } from 'react'
import { matchPath, Outlet, useLocation } from 'react-router-dom'
import { useLocale } from '../../context/LocaleContext.jsx'
import { translateKnown } from '../../lib/localization.js'
import Navbar from './Navbar.jsx'
import MarketplaceRestrictionNotice from '../MarketplaceRestrictionNotice.jsx'
import Footer from './Footer.jsx'
import { fragmentId, focusDestination, reachFragment } from '../../lib/routeFocus.js'

export default function Layout() {
  const { locale, t } = useLocale()
  const [offline, setOffline] = useState(() => !navigator.onLine)
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine)
    window.addEventListener('offline', sync)
    window.addEventListener('online', sync)
    return () => {
      window.removeEventListener('offline', sync)
      window.removeEventListener('online', sync)
    }
  }, [])
  const { pathname, hash } = useLocation()
  const previousPath = useRef(pathname)

  useEffect(() => {
    const titles = {
      '/': 'Rent locally in Iligan City',
      '/listings': 'Browse rentals',
      '/listings/:id': 'Rental details',
      '/listings/:id/edit': 'Edit listing',
      '/listings/:id/manage': 'Manage listing',
      '/list': 'Create listing',
      '/bookings': 'Bookings',
      '/dashboard': 'Dashboard',
      '/payments': 'Financial center',
      '/dashboard/analytics': 'Business analytics',
      '/admin/handovers': 'Handover verification',
      '/admin/settlements': 'Return and refund review',
      '/admin/transactions/disputes': 'Transaction disputes',
      '/messages': 'Messages',
      '/messages/:id': 'Conversation',
      '/owners/:id': 'Rental owner',
      '/rentals/:id': 'Rental record',
      '/viewings': 'Viewings',
      '/review-disputes': 'Review disputes',
      '/saved': 'Saved listings',
      '/notifications': 'Notifications',
      '/terms': 'Terms and conditions',
      '/privacy': 'Privacy notice',
      '/help': 'Help and safety',
      '/support': 'Support tickets',
      '/my-listings': 'My listings',
      '/login': 'Log in',
      '/register': 'Create account',
      '/forgot-password': 'Reset password',
      '/reset-password': 'Choose a new password',
      '/profile': 'My profile',
      '/verification': 'Account verification',
      '/admin': 'Listing reports',
      '/admin/workspace': 'Platform administration',
      '/admin/support': 'Support queue',
      '/my-user-reports': 'My account reports',
      '/admin/verification': 'Verification review',
      '/admin/conversation-reports': 'Conversation reports',
      '/admin/review-disputes': 'Review dispute moderation',
    }
    const title = Object.entries(titles).find(([pattern]) => matchPath(pattern, pathname))?.[1] ?? 'Page not found'
    document.title = `${translateKnown(locale, title)} · eRental`
  }, [locale, pathname])

  // On a new route, move keyboard focus out of the collapsed navigation.
  // Query-only filter changes must not interrupt typing or move focus.
  useEffect(() => {
    const changed = previousPath.current !== pathname
    previousPath.current = pathname
    const main = document.getElementById('main')
    if (!hash || fragmentId(hash) === null) {
      if (changed) {
        window.scrollTo(0, 0)
        main?.focus({ preventScroll: true })
      }
      return
    }
    if (reachFragment(document, hash) || !main) return
    // Lazy route sections may arrive later. Bound observation and cancel
    // if the user starts another pointer/keyboard interaction.
    const stop = () => {
      observer.disconnect()
      clearTimeout(timer)
      document.removeEventListener('pointerdown', stop, true)
      document.removeEventListener('keydown', stop, true)
    }
    const observer = new MutationObserver(() => { if (reachFragment(document, hash)) stop() })
    const timer = setTimeout(stop, 10000)
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'inert', 'disabled', 'class', 'style'] })
    document.addEventListener('pointerdown', stop, true)
    document.addEventListener('keydown', stop, true)
    return stop
  }, [pathname, hash])

  return (
    <>
      <a lang={locale} className="skip-link" href="#main" onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        if (focusDestination(document.getElementById('main'))) event.preventDefault()
      }}>
        {t('skip')}
      </a>
      <Navbar />
      <MarketplaceRestrictionNotice />
      {offline && <p lang={locale} className="offline-notice" role="status">{t('offline')}</p>}
      <main id="main" tabIndex={-1}>
        <Suspense
          fallback={
            <p lang={locale} className="container page" role="status">
              {t('loading')}
            </p>
          }
        >
          <Outlet />
        </Suspense>
      </main>
      <Footer />
    </>
  )
}
