import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import LoadError from '../components/LoadError.jsx'
import VerifiedBadge from '../components/VerifiedBadge.jsx'
import ThemeControl from '../components/ThemeControl.jsx'
import LanguageControl from '../components/LanguageControl.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { accountText } from '../lib/accountLocale.js'
import PageHeading from '../components/PageHeading.jsx'
import BlockedAccounts from '../components/BlockedAccounts.jsx'
import AccountSessions from '../components/AccountSessions.jsx'
import { supportText } from '../lib/support.js'
import Icon from '../components/Icon.jsx'
import UnsavedChangesGuard from '../components/UnsavedChangesGuard.jsx'
import '../styles/profile.css'

function ProfileForm({ user, profile, onSaved }) {
  const { locale } = useLocale()
  const text = key => accountText(locale, key)
  const toast = useToast()
  const [displayName, setDisplayName] = useState(profile.display_name)
  const [accountType, setAccountType] = useState(profile.account_type)
  const [businessName, setBusinessName] = useState(profile.business_name ?? '')
  const [error, setError] = useState('')
  const [invalidField, setInvalidField] = useState('')
  const [busy, setBusy] = useState(false)
  const [baseline, setBaseline] = useState({
    displayName: profile.display_name,
    accountType: profile.account_type,
    businessName: profile.business_name ?? '',
  })
  const submitting = useRef(false)
  const nameInput = useRef(null)
  const businessInput = useRef(null)
  const dirty =
    displayName !== baseline.displayName ||
    accountType !== baseline.accountType ||
    (accountType === 'business' && businessName !== baseline.businessName)

  function invalid(field, message) {
    setError(message)
    setInvalidField(field)
    ;(field === 'displayName' ? nameInput : businessInput).current?.focus()
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (submitting.current) return
    setError('')
    setInvalidField('')
    const name = displayName.trim()
    const business = businessName.trim()
    if (name.length < 1 || name.length > 80)
      return invalid('displayName', text('profileNameError'))
    if (
      accountType === 'business' &&
      (business.length < 2 || business.length > 120)
    ) {
      return invalid('businessName', text('profileBusinessError'))
    }

    setBusy(true)
    submitting.current = true
    try {
      const { data, error: err } = await supabase
        .from('profiles')
        .update({
          display_name: name,
          account_type: accountType,
          business_name: accountType === 'business' ? business : null,
        })
        .eq('id', user.id)
        .select('id')
        .single()
      if (err || !data) return setError(text('profileSaveError'))
      setDisplayName(name)
      setBusinessName(accountType === 'business' ? business : '')
      setBaseline({
        displayName: name,
        accountType,
        businessName: accountType === 'business' ? business : '',
      })
      toast(text('profileSaved'))
      onSaved()
    } catch {
      setError(text('profileUnknown'))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <form
      className="profile-form"
      onSubmit={handleSubmit}
      noValidate
      aria-busy={busy}
    >
      <UnsavedChangesGuard dirty={dirty && !busy} />
      <div className="profile-section-heading">
        <Icon name="user" />
        <div>
          <h2>{text('publicProfile')}</h2>
          <p>{text('profileIntro')}</p>
        </div>
      </div>
      <fieldset className="form-controls" disabled={busy}>
        <div className="field">
          <label htmlFor="displayName">{text('displayName')}</label>
          <input
            ref={nameInput}
            id="displayName"
            type="text"
            autoComplete="name"
            maxLength={80}
            value={displayName}
            aria-invalid={invalidField === 'displayName' || undefined}
            aria-describedby={`displayName-hint${invalidField === 'displayName' ? ' profile-error' : ''}`}
            onChange={event => setDisplayName(event.target.value)}
          />
          <span className="field__hint" id="displayName-hint">
            {text('profileNameHint')}
          </span>
        </div>
        <fieldset className="field--choices profile-account-choices">
          <legend>{text('accountType')}</legend>
          <div className="profile-account-options">
            <label
              className={`choice profile-account-choice${accountType === 'individual' ? ' is-selected' : ''}`}
            >
              <input
                type="radio"
                name="accountType"
                checked={accountType === 'individual'}
                onChange={() => setAccountType('individual')}
              />
              <span>
                <strong>{text('individual')}</strong>
                <span>{text('individualHint')}</span>
              </span>
            </label>
            <label
              className={`choice profile-account-choice${accountType === 'business' ? ' is-selected' : ''}`}
            >
              <input
                type="radio"
                name="accountType"
                checked={accountType === 'business'}
                onChange={() => setAccountType('business')}
              />
              <span>
                <strong>{text('business')}</strong>
                <span>{text('businessHint')}</span>
              </span>
            </label>
          </div>
        </fieldset>
        {accountType === 'business' && (
          <div className="field">
            <label htmlFor="businessName">{text('businessName')}</label>
            <input
              ref={businessInput}
              id="businessName"
              type="text"
              autoComplete="organization"
              maxLength={120}
              value={businessName}
              aria-invalid={invalidField === 'businessName' || undefined}
              aria-describedby={
                invalidField === 'businessName' ? 'profile-error' : undefined
              }
              onChange={event => setBusinessName(event.target.value)}
            />
          </div>
        )}
      </fieldset>
      <div className="profile-verification-note">
        <Icon name="shield" />
        <p>
          {text('profileVerification')}
        </p>
      </div>
      {error && (
        <p id="profile-error" className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="profile-save">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? text('profileSaving') : text('profileSave')}
        </button>
      </div>
    </form>
  )
}

export default function ProfilePage() {
  const { locale, t } = useLocale()
  const text = key => accountText(locale, key)
  const { user, profile, profileLoading, profileError, refreshProfile } =
    useAuth()
  const authoritativeProfile = !profileLoading && !profileError ? profile : null
  return (
    <section lang={locale} className="container page profile-page">
      <PageHeading title={t('profile')} />
      <div className="profile-layout">
        <aside className="profile-sidebar" aria-label={text('profileOverview')}>
          <div className="profile-identity">
            <span className="profile-avatar" aria-hidden="true">
              {profile?.display_name?.trim().slice(0, 1).toUpperCase() || (
                <Icon name="user" size={28} />
              )}
            </span>
            <div>
              <h2>{profile?.display_name || text('yourAccount')}</h2>
              {authoritativeProfile && (
                <p className="profile-kind">
                  {authoritativeProfile.account_type === 'business'
                    ? text('business')
                    : text('individualAccount')}
                </p>
              )}
              <VerifiedBadge profile={authoritativeProfile} />
            </div>
          </div>
          <nav className="profile-index" aria-label={text('profileSections')}>
            <a href="#public-profile">
              <Icon name="user" size={18} /> {text('publicProfile')}
            </a>
            <Link to="/verification">
              <Icon name="shield" size={18} /> {t('verification')}
            </Link>
            <a href="#account-settings">
              <Icon name="sliders" size={18} /> {t('accountSettings')}
            </a>
          </nav>
        </aside>
        <div className="profile-editor">
          <section id="public-profile" aria-label={text('editPublicProfile')}>
            {profileError && (
              <LoadError onRetry={refreshProfile}>{profileError}</LoadError>
            )}
            {profile ? (
              <ProfileForm
                key={user.id}
                user={user}
                profile={profile}
                onSaved={refreshProfile}
              />
            ) : profileLoading ? (
              <div className="profile-loading" role="status" aria-busy="true">
                <span className="skeleton skeleton--line" aria-hidden="true" />
                <p>{text('profileLoading')}</p>
              </div>
            ) : null}
          </section>
          <section
            id="account-settings"
            className="profile-settings"
            aria-labelledby="settings-heading"
          >
            <h2 id="settings-heading">{t('accountSettings')}</h2>
            <div className="profile-settings__row">
              <div>
                <h3>{text('signInEmail')}</h3>
                <p>{user.email}</p>
              </div>
              <Link to="/forgot-password" className="btn btn-small">
                {t('resetPassword')}
              </Link>
            </div>
            <AccountSessions key={user.id} />
            <div className="profile-settings__row">
              <div>
                <h3>{text('appearance')}</h3>
                <p>{text('appearanceHint')}</p>
              </div>
              <ThemeControl />
            </div>
            <div className="profile-settings__row">
              <div>
                <h3>{t('language')}</h3>
                <p>{text('languageHint')}</p>
              </div>
              <LanguageControl />
            </div>
            <div className="profile-settings__row">
              <div>
                <h3>{text('marketplaceInfo')}</h3>
                <p><Link to="/terms">{t('terms')}</Link> · <Link to="/privacy">{t('privacy')}</Link> · <Link to="/help">{supportText(locale, 'Help and safety')}</Link></p>
                <p><Link to="/support?category=privacy_access">{supportText(locale, 'Personal information requests')}</Link></p>
              </div>
            </div>
            <BlockedAccounts key={user.id} userId={user.id} />
          </section>
        </div>
      </div>
    </section>
  )
}
