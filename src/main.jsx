import React from 'react'
import ReactDOM from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import App from './App.jsx'
import { AuthProvider } from './context/AuthContext.jsx'
import { SavedListingsProvider } from './context/SavedListingsContext.jsx'
import { NotificationsProvider } from './context/NotificationsContext.jsx'
import { LocaleProvider } from './context/LocaleContext.jsx'
import { ListingComparisonProvider } from './context/ListingComparisonContext.jsx'
import { ThemeProvider } from './context/ThemeContext.jsx'
import { ToastProvider } from './context/ToastContext.jsx'
import './styles/fonts.css'
import './styles/tokens.css'
import './styles/base.css'
import './styles/app.css'
import './styles/auth.css'
import './styles/listings.css'
import './styles/verification.css'

const router = createBrowserRouter([{
  path: '*',
  element: <App />,
  errorElement: (
    <main className="container page system-page">
      <h1>This page couldn’t open</h1>
      <p>Reload the page to try again, or return to the marketplace.</p>
      <a className="btn btn-primary" href="/">Return to eRental</a>
    </main>
  ),
}])

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <LocaleProvider>
      <ThemeProvider>
        <AuthProvider>
          <ToastProvider>
            <SavedListingsProvider>
              <NotificationsProvider>
                <ListingComparisonProvider>
                  <RouterProvider router={router} />
                </ListingComparisonProvider>
              </NotificationsProvider>
            </SavedListingsProvider>
          </ToastProvider>
        </AuthProvider>
      </ThemeProvider>
    </LocaleProvider>
  </React.StrictMode>,
)

// Registration is non-blocking; dev builds do not install a service worker.
if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  const register = () => navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(() => {})
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}
