import { useId } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { accountText } from '../lib/accountLocale.js'

export default function LanguageControl({ labelVisible = false }) {
  const id = useId()
  const { locale, setLocale } = useLocale()
  return (
    <div className="language-control" lang={locale}>
      <label htmlFor={id} className={labelVisible ? undefined : 'sr-only'}>
        {accountText(locale, 'language')}
      </label>
      <select id={id} value={locale} onChange={event => setLocale(event.target.value)}>
        <option value="en" lang="en">English</option>
        <option value="fil" lang="fil">Filipino</option>
      </select>
    </div>
  )
}
