export const DEFAULT_LOCALE = 'en'
export const LOCALE_STORAGE_KEY = 'erental-locale'
export const LOCALES = Object.freeze(['en', 'fil'])

const messages = Object.freeze({
  en: Object.freeze({
    discover: 'Discover', browse: 'Browse', categories: 'Categories',
    searchRentals: 'Search rentals', listItem: 'List an item',
    bookings: 'Bookings', messages: 'Messages', myListings: 'My listings',
    dashboard: 'Dashboard', payments: 'Financial center',
    login: 'Log in', signup: 'Sign up', logout: 'Log out',
    account: 'My account', profile: 'My profile', accountSettings: 'Account settings',
    skip: 'Skip to main content', loading: 'Loading page…',
    offline: 'You’re offline. Reconnect before sending changes or checking availability.',
    language: 'Language',
  }),
  fil: Object.freeze({
    discover: 'Tuklasin', browse: 'Mag-browse', categories: 'Mga kategorya',
    searchRentals: 'Maghanap ng mauupahan', listItem: 'Mag-list ng paupahan',
    bookings: 'Mga booking', messages: 'Mga mensahe', myListings: 'Mga listing ko',
    dashboard: 'Dashboard', payments: 'Sentro ng mga bayarin',
    login: 'Mag-log in', signup: 'Gumawa ng account', logout: 'Mag-log out',
    account: 'Account ko', profile: 'Profile ko', accountSettings: 'Mga setting ng account',
    skip: 'Lumaktaw sa pangunahing nilalaman', loading: 'Nilo-load ang pahina…',
    offline: 'Offline ka. Kumonekta muli bago magsumite ng pagbabago o tingnan kung may available na mauupahan.',
    language: 'Wika',
  }),
})

export function normalizeLocale(value) {
  return LOCALES.includes(value) ? value : DEFAULT_LOCALE
}

export function readLocale(storage) {
  try { return normalizeLocale(storage?.getItem(LOCALE_STORAGE_KEY)) }
  catch { return DEFAULT_LOCALE }
}

export function saveLocale(storage, value) {
  const locale = normalizeLocale(value)
  try { storage?.setItem(LOCALE_STORAGE_KEY, locale) } catch { /* Preference remains in memory. */ }
  return locale
}

export function translate(locale, key) {
  if (typeof key !== 'string' || !Object.hasOwn(messages.en, key)) return ''
  const dictionary = messages[normalizeLocale(locale)]
  return Object.hasOwn(dictionary, key) ? dictionary[key] : messages.en[key]
}

export function messageKeys() {
  return Object.keys(messages.en)
}
