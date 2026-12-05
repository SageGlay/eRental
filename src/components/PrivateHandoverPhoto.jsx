import { useEffect, useRef, useState } from 'react'
import { useLocale } from '../context/LocaleContext.jsx'
import { rentalText } from '../lib/rentalRecordCopy.js'
import { HANDOVER_BUCKET, isEvidencePhotoPath, validateHandoverPhoto } from '../lib/secureHandover.js'
import { supabase } from '../lib/supabaseClient.js'

export default function PrivateHandoverPhoto({
  path, bucket = HANDOVER_BUCKET, alt = 'Submitted item condition at handover',
}) {
  const { locale } = useLocale()
  return <PhotoPreview key={bucket + '/' + path} path={path} bucket={bucket} alt={alt} locale={locale} />
}

function PhotoPreview({ path, bucket, alt, locale }) {
  const tr = (message) => rentalText(locale, message)
  const [url, setUrl] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const request = useRef(null)
  const object = useRef(null)
  const openButton = useRef(null)
  const closeButton = useRef(null)
  const restoreFocus = useRef(false)

  useEffect(() => () => {
    request.current?.abort()
    request.current = null
    if (object.current) URL.revokeObjectURL(object.current)
  }, [])

  useEffect(() => {
    if (url) closeButton.current?.focus()
    else if (restoreFocus.current) {
      restoreFocus.current = false
      openButton.current?.focus()
    }
  }, [url])

  async function open() {
    if (request.current) return
    setError(false)
    if (!isEvidencePhotoPath(path)) {
      setError(true)
      return
    }

    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const { data, error: downloadError } = await supabase.storage.from(bucket)
        .download(path, {}, { signal: controller.signal, cache: 'no-store' })
      if (downloadError || !data || controller.signal.aborted) throw Error('Unavailable')
      await validateHandoverPhoto(data)
      if (request.current === controller) {
        object.current = URL.createObjectURL(data)
        setUrl(object.current)
      }
    } catch {
      if (request.current === controller) setError(true)
    } finally {
      clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        setBusy(false)
      }
    }
  }

  function close() {
    if (object.current) URL.revokeObjectURL(object.current)
    object.current = null
    restoreFocus.current = true
    setUrl(null)
  }

  return <div>
    {url ? <>
      <img src={url} alt={tr(alt)} style={{ maxWidth: '100%', maxHeight: '480px', objectFit: 'contain' }} />
      <button ref={closeButton} type="button" className="btn btn-ghost" onClick={close}>{tr('Close photograph')}</button>
    </> : <button ref={openButton} type="button" className="btn btn-ghost" disabled={busy} onClick={open}>
      {tr(busy ? 'Opening…' : 'View private photograph')}
    </button>}
    {error && <p role="alert" className="form-error">{tr('Private photograph could not be opened.')}</p>}
  </div>
}
