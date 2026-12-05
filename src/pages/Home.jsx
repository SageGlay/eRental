import { useLocale } from '../context/LocaleContext.jsx'
import { Link } from 'react-router-dom'
import SearchBar from '../components/SearchBar.jsx'
import DiscoveryInventory from '../components/DiscoveryInventory.jsx'
import PromotedRentals from '../components/PromotedRentals.jsx'
import { useAuth } from '../context/AuthContext.jsx'
import Icon from '../components/Icon.jsx'
import LoadError from '../components/LoadError.jsx'
import { useCategories } from '../hooks/useCategories.js'
import '../styles/home.css'

const categoryIcons = {
  'vehicles-transportation': 'car', 'residential-properties': 'home',
  'commercial-properties': 'building', 'land-lots': 'tree',
  'tools-machinery-equipment': 'tool', 'electronics-gadgets': 'laptop',
  'events-parties-recreation': 'party', 'furniture-household': 'armchair',
  'clothing-special-occasion': 'shirt', other: 'box',
}

const rentingSteps = [
  ['chooseRental', 'compareRentals'],
  ['requestDates', 'ownerReviews'],
  ['arrangeHandover', 'messagesHandover'],
]

export default function Home() {
  const { locale, t } = useLocale()
  const { categories, loading, error, retry } = useCategories()
  const auth = useAuth()

  return (
    <div className="home-page container" lang={locale}>
      <section className="home-hero" aria-labelledby="home-title">
        <div className="home-hero__layout">
          <div className="home-hero__content">
            <h1 id="home-title">{t('heroLead')} <em>Iligan.</em></h1>
            <p>{t('heroDescription')}</p>
          </div>
          <div className="home-hero__photo" aria-hidden="true">
            <img
              src="/assets/rental-counter.webp"
              srcSet="/assets/rental-counter-320.webp 320w, /assets/rental-counter-480.webp 480w, /assets/rental-counter-720.webp 720w, /assets/rental-counter.webp 1200w"
              sizes="(max-width: 419px) 42.5vw, (max-width: 767px) 47.5vw, (max-width: 1300px) 46vw, 36rem"
              width="1200" height="800" fetchPriority="high" alt=""
            />
          </div>
        </div>
        <SearchBar />
      </section>

      <section className="home-categories" id="categories" aria-labelledby="categories-title">
        <div className="home-section-head">
          <h2 id="categories-title">{t('categories')}</h2>
          <Link className="home-text-link" to="/listings">{t('allRentals')} <Icon name="arrowRight" size={16} /></Link>
        </div>
        {loading && <p role="status">{t('loadingCategories')}</p>}
        {error && <LoadError onRetry={retry}>{error}</LoadError>}
        {!loading && !error && !categories.length && <p>{t('categoriesEmpty')}</p>}
        {categories.length > 0 && (
          <ul className="home-category-list">
            {categories.map((category) => (
              <li key={category.slug}>
                <Link className="home-category" to={'/listings?category=' + encodeURIComponent(category.slug)}>
                  <Icon name={categoryIcons[category.slug] || 'box'} size={19} />
                  <span>{category.name}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!auth.loading && <PromotedRentals key={auth.user?.id || 'guest'} />}
      {auth.loading
        ? <p role="status">{t('loadingListings')}</p>
        : <DiscoveryInventory key={auth.user?.id || 'guest'} userId={auth.user?.id || null} />}

      <div className="home-guide" id="how-it-works">
        <section aria-labelledby="how-title">
          <h2 id="how-title">{t('howRentingWorks')}</h2>
          <ol className="home-steps">
            {rentingSteps.map(([title, description]) => <li key={title}><h3>{t(title)}</h3><p>{t(description)}</p></li>)}
          </ol>
        </section>
        <div className="home-guide__side">
          <section>
            <h2>{t('listSomething')}</h2>
            <p>{t('setPrice')}</p>
            <Link className="home-text-link" to="/list">{t('createListing')} <Icon name="arrowRight" size={16} /></Link>
          </section>
          <section>
            <h2>{t('verification')}</h2>
            <p>{t('verificationInfo')}</p>
            <Link className="home-text-link" to="/verification">{t('checkVerification')} <Icon name="arrowRight" size={16} /></Link>
          </section>
        </div>
      </div>
    </div>
  )
}
