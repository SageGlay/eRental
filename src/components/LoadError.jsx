import { useLocale } from '../context/LocaleContext.jsx'
export default function LoadError({ children, onRetry, retrying = false }) {
  const { locale, t } = useLocale()
  return (
    <div className="load-error">
      <p className="form-error" role="alert">
        {children}
      </p>
      <button
        lang={locale}
        type="button"
        className="btn btn-ghost"
        onClick={onRetry}
        disabled={retrying}
      >
        {retrying ? t('tryingAgain') : t('tryAgain')}
      </button>
    </div>
  )
}
