import { useLocale } from '../context/LocaleContext.jsx'
import { isVerified } from '../lib/verification.js'

export default function VerifiedBadge({ profile }) {
  const { locale, t } = useLocale()
  if (!isVerified(profile)) return null
  return (
    <span lang={locale} className="verified-badge">
      {profile.verified_kind === 'business'
        ? t('businessVerified')
        : t('identityVerified')}
    </span>
  )
}
