import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLocale } from '../context/LocaleContext.jsx'
import PageHeading from '../components/PageHeading.jsx'
import { matchingHelpTopics, supportText } from '../lib/support.js'
import '../styles/support.css'

export default function HelpPage() {
  const { locale } = useLocale()
  const tr = text => supportText(locale, text)
  const [query, setQuery] = useState('')
  const topics = matchingHelpTopics(locale, query)

  return <section className="container page support-workspace" lang={locale}>
    <PageHeading title={tr('Help and safety')} actions={<Link className="btn btn-primary" to="/support">{tr('Support tickets')}</Link>} />
    <div className="field">
      <label htmlFor="help-search">{tr('Search help')}</label>
      <input id="help-search" type="search" value={query} maxLength={120} onChange={event => setQuery(event.target.value)} />
    </div>
    {topics.length > 0
      ? <ul className="support-list">{topics.map(([path, title, body]) =>
        <li key={title} className="rental-section">
          <h2><Link to={path}>{tr(title)}</Link></h2>
          <p>{tr(body)}</p>
        </li>)}</ul>
      : <p role="status">{tr('No help topics match. Try another search or open a support ticket.')}</p>}
  </section>
}
