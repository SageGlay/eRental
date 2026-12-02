import { useId } from 'react'
import { useTheme } from '../context/ThemeContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { accountText } from '../lib/accountLocale.js'
import Icon from './Icon.jsx'
export default function ThemeControl({ settings = false, inMenu = false }) {
  const id = useId()
  const { preference, setPreference } = useTheme()
  const { locale } = useLocale()
  return (
    <div className={settings ? 'theme-control theme-control--settings' : 'theme-control'} lang={locale}>
      {!settings && <Icon
        name={
          preference === 'system'
            ? 'monitor'
            : preference === 'dark'
              ? 'moon'
              : 'sun'
        }
        size={18}
      />}
      <label htmlFor={id} className={settings ? undefined : 'sr-only'}>
        {accountText(locale, inMenu ? 'menuTheme' : 'theme')}
      </label>
      <select
        id={id}
        value={preference}
        onChange={(e) => setPreference(e.target.value)}
      >
        <option value="system">{accountText(locale, 'system')}</option>
        <option value="light">{accountText(locale, 'light')}</option>
        <option value="dark">{accountText(locale, 'dark')}</option>
      </select>
    </div>
  )
}
