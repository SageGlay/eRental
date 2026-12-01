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
    loadingAccount: "Loading account…",
    saved: "Saved listings",
    viewings: "Viewings",
    reviewDisputes: "Review disputes",
    accountReports: "My account reports",
    verification: "Account verification",
    admin: "Admin",
    howRentingWorks: "How renting works",
    homeLabel: "eRental home",
    mainNav: "Main",
    mobileNav: "Mobile",
    quickNav: "Quick navigation",
    closeMenu: "Close menu",
    openMenu: "Open menu",
    unread: "unread",
    footerAbout: "Find and list equipment, vehicles and spaces around Iligan City.",
    footerPlace: "Iligan City, Philippines · Prices in PHP",
    explore: "Explore",
    exploreRentals: "Explore rentals",
    browseRentals: "Browse rentals",
    exploreCategories: "Explore categories",
    marketplace: "Your marketplace",
    yourAccount: "Your account",
    manageListings: "Manage your listings",
    legal: "Legal information",
    terms: "Terms and conditions",
    privacy: "Privacy notice",
    paymentNotice: "© 2026 eRental. Payments are simulated. No money changes hands on eRental.",
    navigationLanguage: "Navigation language",
    languageScope: "Navigation and shared layout only. Other pages remain in English.",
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
    loadingAccount: "Nilo-load ang account…",
    saved: "Mga naka-save na listing",
    viewings: "Mga pagtingin sa paupahan",
    reviewDisputes: "Mga dispute sa review",
    accountReports: "Mga ulat sa account ko",
    verification: "Pag-verify ng account",
    admin: "Admin",
    howRentingWorks: "Paano magrenta",
    homeLabel: "Home ng eRental",
    mainNav: "Pangunahing nabigasyon",
    mobileNav: "Nabigasyon sa mobile",
    quickNav: "Mabilis na nabigasyon",
    closeMenu: "Isara ang menu",
    openMenu: "Buksan ang menu",
    unread: "hindi pa nababasa",
    footerAbout: "Maghanap at mag-list ng kagamitan, sasakyan at espasyo sa Iligan City.",
    footerPlace: "Iligan City, Pilipinas · Mga presyo sa PHP",
    explore: "Tuklasin",
    exploreRentals: "Tuklasin ang mga paupahan",
    browseRentals: "Mag-browse ng mga paupahan",
    exploreCategories: "Tuklasin ang mga kategorya",
    marketplace: "Marketplace mo",
    yourAccount: "Account mo",
    manageListings: "Pamahalaan ang mga listing mo",
    legal: "Legal na impormasyon",
    terms: "Mga tuntunin at kondisyon",
    privacy: "Abiso sa privacy",
    paymentNotice: "© 2026 eRental. Simulasyon lamang ang mga bayad. Walang totoong perang inililipat sa eRental.",
    navigationLanguage: "Wika ng nabigasyon",
    languageScope: "Para sa nabigasyon at pangkalahatang layout lamang. Nasa English pa ang ibang pahina.",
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
