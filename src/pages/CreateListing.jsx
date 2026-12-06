import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { supabase } from '../lib/supabaseClient.js'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { useCategories } from '../hooks/useCategories.js'
import { fieldsFor } from '../data/categoryFields.js'
import {
  ACCEPTED_TYPES,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS,
  photoUrl,
  sortedPhotos,
} from '../lib/photos.js'
import { formatPrice, formatRate } from '../lib/format.js'
import { saveListingRecord, savePhotoChanges } from '../lib/listingSave.js'
import { LEASE_LISTING_FIELDS, MAX_RENTAL_CENTAVOS, isPropertyCategory, leasePriceInCentavos, listingPricingErrors } from '../lib/listingLease.js'
import { ownerBusinessText } from '../lib/ownerBusiness.js'
import { UUID_PATTERN } from '../lib/reviewTrust.js'
import { propertyCopy } from '../lib/propertyCopy.js'
import { clearOwnerDraftPhotos, deleteOwnerDraftPhoto, loadOwnerDraftPhotos, saveOwnerDraftPhoto } from '../lib/ownerDraftPhotos.js'
import LoadError from '../components/LoadError.jsx'
import {CatalogFields} from '../components/MarketplaceCatalogFields.jsx'
import Icon from '../components/Icon.jsx'
import PageHeading from '../components/PageHeading.jsx'
import UnsavedChangesGuard from '../components/UnsavedChangesGuard.jsx'
import '../styles/owner-create.css'

const EMPTY = {
  availability: 'available',
  categoryId: '',
  title: '',
  description: '',
  price: '',
  period: 'day',
  deposit: '',
  location: '',
  terms: '',
  arrangement: 'standard',
  leaseMinimum: '1',
  leaseMaximum: '12',
  leaseAdvance: '1',
  viewing: 'optional',
}

// Used for both creating a listing and (when `listing` is passed) editing one.
export default function CreateListing(props) {
  const { user } = useAuth()
  const { search } = useLocation()
  const requested = !props.listing && new URLSearchParams(search).get('draft')
  if (requested && user) return <RecoveredDraft key={user.id + requested} draftId={requested} ownerId={user.id} />
  return <ListingEditor key={`${user?.id ?? 'guest'}:${props.listing?.id ?? 'new'}`} {...props} />
}

function RecoveredDraft({ draftId, ownerId }) {
  const { locale } = useLocale()
  const copy = value => ownerBusinessText(locale, value)
  const [result, setResult] = useState(null)
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!UUID_PATTERN.test(draftId)) { setResult({ draft: null }); return }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15000)
    let active = true
    setResult(null)
    ;(async () => {
      try {
        const { data, error } = await supabase.from('owner_listing_drafts')
          .select('id,source_listing_id,form,details,revision,published_id')
          .eq('id', draftId).eq('owner_id', ownerId).maybeSingle().abortSignal(controller.signal)
        if (error) throw error
        if (active) setResult({ draft: data })
      } catch {
        if (active) setResult({ error: true })
      } finally { clearTimeout(timer) }
    })()
    return () => { active = false; controller.abort(); clearTimeout(timer) }
  }, [draftId, ownerId, revision])

  if (result?.draft && !result.draft.published_id) return <ListingEditor draft={result.draft} />
  return <section className="container page owner-editor" lang={locale}>
    <PageHeading title={copy('Private drafts')} />
    {!result && <p role="status">{copy('Loading draft…')}</p>}
    {result?.error && <LoadError onRetry={() => setRevision(n => n + 1)}>{copy('Couldn’t load this draft.')}</LoadError>}
    {result && !result.error && !result.draft && <p>{copy('This draft is unavailable.')}</p>}
    {result?.draft?.published_id && <>
      <p>{copy('This draft was published.')}</p>
      <Link className="btn" to={'/listings/' + result.draft.published_id + '/edit'}>{copy('Open listing editor')}</Link>
    </>}
    <Link className="btn btn-ghost" to="/my-listings?workspace=drafts">{copy('My listings')}</Link>
  </section>
}

async function draftRequest(name, args) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const { data, error } = await supabase.rpc(name, args).abortSignal(controller.signal)
    if (error) throw error
    return data
  } finally { clearTimeout(timer) }
}

function ListingEditor({ listing: existing = null, leaseSetupAvailable = false, draft = null }) {
  const { user } = useAuth()
  const { locale } = useLocale()
  const tr = message => propertyCopy(locale, message)
  const copy = value => ownerBusinessText(locale, value)
  const navigate = useNavigate()
  const { search } = useLocation()
  const {
    categories,
    loading: catsLoading,
    error: catsError,
    retry: retryCategories,
  } = useCategories()
  const [form, setForm] = useState(
    existing
      ? {
          availability: existing.status,
          categoryId: String(existing.category_id),
          title: existing.title,
          description: existing.description,
          price: String(existing.price),
          period: existing.price_period,
          deposit: existing.deposit == null ? '' : String(existing.deposit),
          location: existing.location_text,
          terms: existing.terms ?? '',
          arrangement: existing.rental_arrangement ?? 'standard',
          leaseMinimum: String(existing.lease_min_months ?? 1),
          leaseMaximum: String(existing.lease_max_months ?? 12),
          leaseAdvance: String(existing.lease_advance_months ?? 1),
          viewing: existing.viewing_preference ?? 'optional',
        }
      : { ...EMPTY, ...draft?.form },
  )
  const [details, setDetails] = useState(existing?.details ?? draft?.details ?? {})
  const [files, setFiles] = useState([])
  const [restoringPhotos, setRestoringPhotos] = useState(Boolean(existing || draft))
  const [photoPersistenceNotice, setPhotoPersistenceNotice] = useState('')
  const [photoPersistenceError, setPhotoPersistenceError] = useState('')
  const [keptPhotos, setKeptPhotos] = useState(
    sortedPhotos(existing?.listing_photos),
  )
  const [removedPhotos, setRemovedPhotos] = useState([])
  const [error, setError] = useState('')
  const [invalidField, setInvalidField] = useState('')
  const [photoFeedback, setPhotoFeedback] = useState(null)
  const photoFeedbackRef = useRef(null)
  useEffect(() => {
    if (photoFeedback) photoFeedbackRef.current?.focus()
  }, [photoFeedback])
  const [savedId, setSavedId] = useState(null)
  const [attemptedSave, setAttemptedSave] = useState(false)
  const [busy, setBusy] = useState(false)
  const [leaseSchemaReady, setLeaseSchemaReady] = useState(leaseSetupAvailable)
  useEffect(() => {
    if (existing || !supabase) return
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    async function checkLeaseSetup() {
      try {
        const { error } = await supabase.from('listings').select(LEASE_LISTING_FIELDS).limit(0).abortSignal(controller.signal)
        if (!error && !controller.signal.aborted) setLeaseSchemaReady(true)
      } finally { clearTimeout(timeout) }
    }
    checkLeaseSetup().catch(() => {})
    return () => { clearTimeout(timeout); controller.abort() }
  }, [existing])
  const draftId = useRef(existing?.id ?? draft?.id ?? crypto.randomUUID())
  const draftRevision = useRef(draft?.revision ?? 0)
  useEffect(() => {
    if (!user?.id || (!existing && !draft)) {
      setRestoringPhotos(false)
      return
    }
    let active = true
    setRestoringPhotos(true)
    loadOwnerDraftPhotos(user.id, draftId.current)
      .then(tasks => {
        if (!active) return
        const existingIds = new Set((existing?.listing_photos ?? []).map(photo => photo.id))
        const pending = tasks.filter(task => !task.removed && !existingIds.has(task.id))
        const removed = tasks.filter(task => task.removed).map(task => ({ ...task, canRestore: false }))
        setFiles(pending)
        setKeptPhotos(current => current.filter(photo => !removed.some(task => task.id === photo.id)))
        setRemovedPhotos(removed)
        const restoredCount = pending.length + removed.length
        if (restoredCount) setPhotoPersistenceNotice(
          `Restored ${restoredCount} saved photo${restoredCount === 1 ? '' : 's'} from this browser.`,
        )
      })
      .catch(() => {
        if (active) setPhotoPersistenceError('Couldn’t restore saved photos from this browser. You can select them again.')
      })
      .finally(() => { if (active) setRestoringPhotos(false) })
    return () => { active = false }
  }, [user?.id, existing?.id, draft?.id])
  const [hasDraft, setHasDraft] = useState(Boolean(draft))
  const [draftNotice, setDraftNotice] = useState('')
  const [draftProblem, setDraftProblem] = useState('')
  const saved = useRef(Boolean(existing))
  const submitting = useRef(false)
  const initialDraft = useRef(JSON.stringify({ form, details }))
  const hasChanges =
    files.length > 0 ||
    removedPhotos.length > 0 ||
    JSON.stringify({ form, details }) !== initialDraft.current

  const category = categories.find((c) => String(c.id) === form.categoryId)
  const extraFields = fieldsFor(category?.slug)
  const detailsHeading = tr(isPropertyCategory(category?.slug) ? 'Property information' : 'Category details')
  const fixedTerm = form.arrangement === 'fixed_term'
  const effectivePeriod = fixedTerm ? 'month' : form.period
  const advanceLimit = category?.slug === 'residential-properties' ? 1 : 2
  const previews = useMemo(
    () => files.map((task) => URL.createObjectURL(task.file)),
    [files],
  )
  useEffect(
    () => () => previews.forEach((url) => URL.revokeObjectURL(url)),
    [previews],
  )

  const set = (field) => (e) => {
    setForm({ ...form, [field]: e.target.value })
    if (invalidField === field) {
      setInvalidField('')
      setError('')
    }
  }
  const fieldError = (field, hint) => ({
    'aria-invalid': invalidField === field || undefined,
    'aria-describedby':
      [hint, invalidField === field ? 'listing-error' : null]
        .filter(Boolean)
        .join(' ') || undefined,
  })

  function showFieldError(field, message) {
    setError(message)
    setInvalidField(field)
    document.getElementById(field)?.focus()
  }

  function validationMessage(field) {
    if (invalidField !== field) return null
    return (
      <p id="listing-error" className="form-error" role="alert">
        {tr(error)}
      </p>
    )
  }

  function confirmPhotoChange(message) {
    setPhotoFeedback({ message })
  }

  async function onFiles(e) {
    const picked = [...e.target.files]
    setPhotoFeedback(null)
    e.target.value = ''
    const bad = picked.find(
      (f) => !ACCEPTED_TYPES[f.type] || !f.size || f.size > MAX_PHOTO_BYTES,
    )
    if (bad)
      return showFieldError(
        'photos',
        `“${bad.name}” isn’t allowed. Use JPEG, PNG or WebP files up to 5 MB.`,
      )
    if (keptPhotos.length + files.length + picked.length > MAX_PHOTOS)
      return showFieldError('photos', `You can add up to ${MAX_PHOTOS} photos.`)
    setError('')
    setInvalidField('')
    setPhotoPersistenceError('')
    const previousPhotos = [...keptPhotos, ...files, ...removedPhotos]
    const nextOrder =
      Math.max(-1, ...previousPhotos.map((photo) => photo.sort_order)) + 1
    const added = picked.map((file, i) => {
      const id = crypto.randomUUID()
      return {
        id,
        file,
        sort_order: nextOrder + i,
        storage_path: `${user.id}/${draftId.current}/${id}.${ACCEPTED_TYPES[file.type]}`,
      }
    })
    setFiles([...files, ...added])
    if (existing || hasDraft) {
      try {
        await Promise.all(added.map(task => saveOwnerDraftPhoto(user.id, draftId.current, task)))
        setPhotoPersistenceNotice('Selected photos are saved on this device.')
      } catch {
        setPhotoPersistenceError('Couldn’t save selected photos on this device. Keep this editor open or select them again before leaving.')
      }
    }
  }

  const basicsReady =
    form.categoryId &&
    form.title.trim().length >= 3 &&
    form.description.trim().length >= 10
  const rent = leasePriceInCentavos(form.price)
  const deposit = form.deposit === '' ? 0 : leasePriceInCentavos(form.deposit)
  const minimumUnits = fixedTerm ? Number(form.leaseMinimum) : form.period === 'hour' ? 24 : 1
  const minimumTooHigh = rent * minimumUnits > MAX_RENTAL_CENTAVOS
  const rateReady = rent > 0 && !minimumTooHigh
  const depositReady = deposit !== null
  const handoverReady =
    rateReady && depositReady && form.location.trim().length >= 2
  const photos = sortedPhotos([
    ...keptPhotos.map((photo, index) => ({
      ...photo,
      src: photoUrl(photo.storage_path),
      index,
    })),
    ...files.map((task, index) => ({ ...task, src: previews[index], index })),
  ])
  const chapters = [
    [
      'listing-basics',
      tr('Basic information'),
      basicsReady ? 'Complete' : 'Category and description',
    ],
    ...(extraFields.length ? [['listing-property', detailsHeading]] : []),
    ...(leaseSchemaReady ? [['listing-arrangement', tr('Rental arrangement')]] : []),
    [
      'listing-price',
      tr('Pricing and deposit'),
      handoverReady ? 'Complete' : 'Rate, location and terms',
    ],
    ['listing-availability', tr('Availability and viewings')],
    ['listing-conditions', tr('Rental conditions')],
    [
      'listing-photos',
      'Photos',
      photos.length ? `${photos.length} selected` : 'Optional',
    ],
    [
      'listing-review',
      'Review listing',
      existing || savedId ? 'Check your changes' : 'Check before publishing',
    ],
  ]

  async function removePhoto(photo) {
    if (photo.file) {
      confirmPhotoChange(`${photo.file.name} removed from the draft.`)
      const task = files[photo.index]
      // An attempted upload may have left an object or metadata row even when
      // the response was lost. Keep its stable ID so removal can reconcile it.
      if (task?.attempted) {
        const removal = { ...task, removed: true, canRestore: false }
        setRemovedPhotos([...removedPhotos, removal])
        if (existing || hasDraft) {
          try { await saveOwnerDraftPhoto(user.id, draftId.current, removal) }
          catch { setPhotoPersistenceError('Couldn’t save this photo removal on this device. Keep this editor open until it is saved.') }
        }
      } else if (existing || hasDraft) {
        try { await deleteOwnerDraftPhoto(user.id, draftId.current, photo.id) }
        catch { setPhotoPersistenceError('Couldn’t update saved photos on this device. Keep this editor open until it is saved.') }
      }
      setFiles(files.filter((task) => task.id !== photo.id))
    } else {
      confirmPhotoChange(
        'Photo marked for removal. Save your changes to remove it from the listing.',
      )
      setKeptPhotos(keptPhotos.filter((kept) => kept.id !== photo.id))
      setRemovedPhotos([
        ...removedPhotos,
        { ...keptPhotos[photo.index], canRestore: true },
      ])
    }
  }

  function chooseCover(photo) {
    const reordered = [
      files[photo.index],
      ...files.filter((task) => task.id !== photo.id),
    ]
    const ordered = reordered.map((task, sort_order) => ({ ...task, sort_order }))
    setFiles(ordered)
    if (existing || hasDraft) {
      Promise.all(ordered.map(task => saveOwnerDraftPhoto(user.id, draftId.current, task)))
        .then(() => setPhotoPersistenceError(''))
        .catch(() => setPhotoPersistenceError('Couldn’t save the photo order on this device. Keep this editor open until it is saved.'))
    }
    confirmPhotoChange(`${photo.file.name} is now the cover photo.`)
  }

  function validate() {
    if (!form.categoryId) return ['category', 'Please choose a category.']
    if (form.title.trim().length < 3 || form.title.trim().length > 120)
      return ['title', 'Title must be 3 to 120 characters.']
    if (form.description.trim().length < 10)
      return [
        'description',
        'Please write a description of at least 10 characters.',
      ]
    if (form.description.trim().length > 5000)
      return ['description', 'Description must be 5,000 characters or fewer.']
    if (!(rent > 0)) return ['price', fixedTerm ? 'Enter a positive monthly rent with up to two decimal places.' : listingPricingErrors[0]]
    if (!depositReady) return ['deposit', listingPricingErrors[1]]
    if (fixedTerm) {
      const min = Number(form.leaseMinimum)
      const max = Number(form.leaseMaximum)
      const advance = Number(form.leaseAdvance)
      if (!Number.isInteger(min) || min < 1 || min > 12) return ['leaseMinimum', 'Choose 1 to 12 months.']
      if (!Number.isInteger(max) || max < 1 || max > 12) return ['leaseMaximum', 'Choose 1 to 12 months.']
      if (max < min) return ['leaseMaximum', 'Enter a maximum at least as long as the minimum.']
      if (!Number.isInteger(advance) || advance < 1 || advance > Math.min(min, advanceLimit)) return ['leaseAdvance', 'Enter the allowed advance count within the minimum term.']
      if (category?.slug === 'residential-properties' && deposit > rent * 2) return ['deposit', 'For residential leases, enter a deposit of up to two months’ rent.']
    }
    if (minimumTooHigh) return ['price', listingPricingErrors[2]]
    if (form.location.trim().length < 2 || form.location.trim().length > 160)
      return [
        'location',
        'Enter a location, for example a barangay in Iligan City.',
      ]
    if (form.terms.trim().length > 3000)
      return ['terms', 'Terms must be 3,000 characters or fewer.']
    return null
  }

  async function persistDraft() {
    const record = await draftRequest('save_owner_listing_draft', {
      p_id: draftId.current, p_revision: draftRevision.current, p_form: form, p_details: details,
    })
    if (record?.id !== draftId.current || !Number.isInteger(record.revision)) throw Error('Unconfirmed')
    draftRevision.current = record.revision
    initialDraft.current = JSON.stringify({ form, details })
    setHasDraft(true)
    return record
  }

  function draftError(problem) {
    if (problem?.code === '40001') return 'The draft changed in another session. Reopen it from My listings before saving again.'
    if (['22023', '22P02', '22003', '23514', '23502'].includes(problem?.code)) return 'Review the draft’s amounts and category before publishing.'
    return 'Couldn’t confirm that the draft was saved. Retry here to keep the same draft.'
  }

  async function handleDraftSave() {
    if (submitting.current || restoringPhotos || existing || saved.current) return
    submitting.current = true
    setBusy(true)
    setDraftProblem('')
    setDraftNotice('')
    // A lost first response must make publish take the draft path too.
    setHasDraft(true)
    try {
      await persistDraft()
      try {
        await Promise.all([...files, ...removedPhotos.filter(task => task.file)]
          .map(task => saveOwnerDraftPhoto(user.id, draftId.current, task)))
        setPhotoPersistenceError('')
        if (files.length || removedPhotos.some(task => task.file)) {
          setPhotoPersistenceNotice('Photos are saved on this device and will be restored when you reopen this draft in this browser.')
        }
      } catch {
        setPhotoPersistenceError('The draft was saved, but its photos could not be saved on this device. Keep this editor open or select them again before leaving.')
      }
      setDraftNotice('Draft saved. Find it under Private drafts in My listings.')
    } catch (problem) {
      setDraftProblem(draftError(problem))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    if (submitting.current || restoringPhotos) return
    const problem = validate()
    if (problem) return showFieldError(...problem)
    setError('')
    setInvalidField('')
    submitting.current = true
    setBusy(true)
    setAttemptedSave(true)
    setDraftNotice('')
    setDraftProblem('')
    setPhotoFeedback(null)

    const cleanDetails = Object.fromEntries(
      Object.entries(details).filter(([, v]) => String(v).trim() !== ''),
    )
    const fields = {
      category_id: Number(form.categoryId),
      title: form.title.trim(),
      description: form.description.trim(),
      price: Number(form.price),
      price_period: effectivePeriod,
      deposit: form.deposit === '' ? null : Number(form.deposit),
      location_text: form.location.trim(),
      terms: form.terms.trim() || null,
      details: cleanDetails,
      ...(fixedTerm ? {
        rental_arrangement: 'fixed_term',
        lease_min_months: Number(form.leaseMinimum),
        lease_max_months: Number(form.leaseMaximum),
        lease_advance_months: Number(form.leaseAdvance),
      } : existing?.rental_arrangement === 'fixed_term' ? {
        rental_arrangement: 'standard', lease_min_months: 1, lease_max_months: 12, lease_advance_months: 1,
      } : {}),
      ...(leaseSchemaReady && form.viewing !== (existing?.viewing_preference ?? 'optional') ? { viewing_preference: form.viewing } : {}),
    }
    try {
      let listing
      if (hasDraft && !saved.current) {
        const record = await persistDraft()
        const published = await draftRequest('publish_owner_listing_draft', {
          p_id: record.id, p_revision: record.revision,
        })
        if (published !== record.id) throw Error('Unconfirmed')
        listing = { id: published }
      } else {
        const { data, error: saveError } = await saveListingRecord(supabase, {
          id: draftId.current, ownerId: user.id, fields, saved: saved.current, openingStatus: form.availability,
        })
        if (saveError) throw saveError
        listing = data
      }
      saved.current = true
      setSavedId(listing.id)

      const uploads = [...files]
      const removals = removedPhotos.map((photo) => ({
        ...photo,
        canRestore: false,
      }))
      const syncProgress = () => {
        setKeptPhotos((photos) =>
          sortedPhotos([
            ...photos.filter(
              (photo) => !removals.some((r) => r.id === photo.id),
            ),
            ...uploads
              .filter(
                (task) =>
                  task.done && !photos.some((photo) => photo.id === task.id),
              )
              .map(({ id, storage_path, sort_order }) => ({
                id,
                storage_path,
                sort_order,
              })),
          ]),
        )
        setFiles(uploads.filter((task) => !task.done))
        setRemovedPhotos(removals.filter((task) => !task.done))
      }
      if (existing || hasDraft) {
        try {
          await Promise.all([...uploads, ...removals.filter(task => task.file)]
            .map(task => saveOwnerDraftPhoto(user.id, draftId.current, task)))
        } catch {
          setPhotoPersistenceError('Some photos could not be saved on this device. Keep this editor open while the upload finishes.')
        }
      }
      await savePhotoChanges(supabase, {
        listingId: listing.id,
        uploads,
        removals,
        onChange: syncProgress,
        persistTask: async task => {
          if (!existing && !hasDraft) return
          try {
            if (task.done) await deleteOwnerDraftPhoto(user.id, draftId.current, task.id)
            else if (task.file) await saveOwnerDraftPhoto(user.id, draftId.current, task)
          } catch {
            setPhotoPersistenceError('A photo change could not be saved on this device. Keep this editor open until the upload is confirmed.')
          }
        },
      })
      const failed =
        uploads.filter((task) => !task.done).length +
        removals.filter((task) => !task.done).length
      if (failed)
        return setError(
          `Your listing was saved, but ${failed} photo change${failed > 1 ? 's' : ''} didn’t go through. Save again to retry the remaining changes.`,
        )
      if (existing || hasDraft) {
        try { await clearOwnerDraftPhotos(user.id, draftId.current) }
        catch { setPhotoPersistenceNotice('All photos were uploaded, but local copies could not be cleared from this browser.') }
      }
      navigate(`/listings/${listing.id}`)
    } catch (problem) {
      if (listingPricingErrors.includes(problem?.message)) showFieldError(problem.message === listingPricingErrors[1] ? 'deposit' : 'price', problem.message)
      else if (hasDraft && !saved.current) setDraftProblem(draftError(problem))
      else setError('We couldn’t confirm your changes were saved. Try saving again here to keep the same listing.')
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <section lang={locale} className="container page owner-editor">
      <UnsavedChangesGuard dirty={hasChanges} />
      <Link className="owner-editor__back" to="/my-listings">
        <Icon name="arrowLeft" size={16} /> My listings
      </Link>
      <PageHeading title={existing ? 'Edit listing' : draft ? copy('Edit listing draft') : 'List an item'}>
        <p>
          {existing
            ? existing.title
            : 'Set your rate and tell renters what they can borrow.'}
        </p>
      </PageHeading>
      <div className="owner-editor__layout">
        <nav className="owner-editor__index" aria-label="Listing sections">
          <ol>
            {chapters.map(([id, label, progress]) => (
              <li key={id}>
                <Link to={{ search, hash: `#${id}` }}>
                  <span>
                    <strong>{label}</strong>
                    {progress && <small>{tr(progress)}</small>}
                  </span>
                  {progress === 'Complete' && <Icon name="check" size={16} />}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <div className="owner-editor__main">
          {catsError && (
            <LoadError onRetry={retryCategories}>{catsError}</LoadError>
          )}
          <form
            className="listing-form"
            onSubmit={handleSubmit}
            noValidate
            aria-busy={busy}
          >
            {!existing && !savedId && (
              <section className="owner-editor__section" aria-label={copy('Private drafts')}>
                {draft?.source_listing_id && <p>{copy('Review the copied details before publishing. Add only photos you have permission to use.')}</p>}
                <p className="detail__meta">{copy('Your draft is private. Selected photos are stored locally in this browser and uploaded when you publish.')}</p>
                <button type="button" className="btn" disabled={busy || restoringPhotos} onClick={handleDraftSave}>{copy('Save private draft')}</button>
                {draftNotice && <p role="status">{copy(draftNotice)}</p>}
                {draftProblem && <p role="alert" className="form-error">{copy(draftProblem)}</p>}
              </section>
            )}
            <fieldset className="form-controls" disabled={busy || restoringPhotos}>
              <legend className="sr-only">Listing details and photos</legend>
              <section
                className="owner-editor__section"
                aria-labelledby="listing-basics"
              >
                <h2 id="listing-basics" tabIndex={-1}>
                  {tr('Basic information')}
                </h2>
                <div className="field">
                  <label htmlFor="category">Category</label>
                  <select
                    id="category"
                    required
                    value={form.categoryId}
                    disabled={catsLoading}
                    {...fieldError('category')}
                    onChange={(e) => {
                      setForm({ ...form, categoryId: e.target.value })
                      if (invalidField === 'category') {
                        setInvalidField('')
                        setError('')
                      }
                    }}
                  >
                    <option value="">
                      {catsLoading ? 'Loading…' : 'Choose a category'}
                    </option>
                    {categories.filter(c=>c.active||String(c.id)===String(existing?.category_id)).map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}{!c.active?' (archived)':''}
                      </option>
                    ))}
                  </select>
                  {validationMessage('category')}
                </div>
                <div className="field">
                  <label htmlFor="title">Title</label>
                  <input
                    id="title"
                    required
                    type="text"
                    maxLength={120}
                    placeholder="Give your rental a clear, specific name"
                    value={form.title}
                    onChange={set('title')}
                    {...fieldError('title')}
                  />
                  {validationMessage('title')}
                </div>
                <div className="field">
                  <label htmlFor="description">Description</label>
                  <textarea
                    id="description"
                    required
                    className="resize-none"
                    maxLength={5000}
                    rows={5}
                    placeholder="Describe its condition, useful features and what’s included."
                    value={form.description}
                    onChange={set('description')}
                    {...fieldError('description', 'description-hint')}
                  />
                  {validationMessage('description')}
                  <span id="description-hint" className="field__hint">
                    At least 10 characters. Be specific so renters know what to
                    expect.
                  </span>
                </div>
              </section>

              {extraFields.length > 0 && (
                <section className="owner-editor__section" aria-labelledby="listing-property">
                  <h2 id="listing-property" tabIndex={-1}>{detailsHeading}</h2>
                  <div className="owner-editor__specifics">
                    {extraFields.map((field) => (
                      <div className="field" key={field.key}>
                        <label htmlFor={`d-${field.key}`}>
                          {tr(field.label)} ({tr('Optional').toLowerCase()})
                        </label>
                        {field.options ? (
                          <select
                            id={`d-${field.key}`}
                            value={details[field.key] ?? ''}
                            onChange={(e) =>
                              setDetails({
                                ...details,
                                [field.key]: e.target.value,
                              })
                            }
                          >
                            <option value="">{tr('Not specified')}</option>
                            {field.options.map((option) => (
                              <option key={option} value={option}>
                                {tr(option)}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id={`d-${field.key}`}
                            type={field.type === 'number' ? 'number' : 'text'}
                            min={field.type === 'number' ? '0' : undefined}
                            step={field.step}
                            value={details[field.key] ?? ''}
                            onChange={(e) =>
                              setDetails({
                                ...details,
                                [field.key]: e.target.value,
                              })
                            }
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {leaseSchemaReady && (
                <section className="owner-editor__section" aria-labelledby="listing-arrangement">
                  <h2 id="listing-arrangement" tabIndex={-1}>{tr('Rental arrangement')}</h2>
                  <div className="field">
                    <label htmlFor="arrangement">{tr('Rental arrangement')}</label>
                    <select id="arrangement" value={form.arrangement} onChange={set('arrangement')}>
                      <option value="standard">{tr('Standard rental')}</option>
                      <option value="fixed_term">{tr('Fixed-term lease')}</option>
                    </select>
                  </div>
                  {fixedTerm && (
                    <>
                      <p className="field__hint">{tr('Each listing covers one property or unit.')}</p>
                      <fieldset className="property-lease-fields" aria-describedby="lease-advance-note">
                        <legend>{tr('Duration and advance rent')}</legend>
                        <div className="field-row field-row--even">
                          <div className="field">
                            <label htmlFor="leaseMinimum">{tr('Minimum months')}</label>
                            <input id="leaseMinimum" type="number" inputMode="numeric" required min="1" max="12" value={form.leaseMinimum} onChange={set('leaseMinimum')} {...fieldError('leaseMinimum')} />
                            {validationMessage('leaseMinimum')}
                          </div>
                          <div className="field">
                            <label htmlFor="leaseMaximum">{tr('Maximum months')}</label>
                            <input id="leaseMaximum" type="number" inputMode="numeric" required min="1" max="12" value={form.leaseMaximum} onChange={set('leaseMaximum')} {...fieldError('leaseMaximum')} />
                            {validationMessage('leaseMaximum')}
                          </div>
                        </div>
                        <div className="field">
                          <label htmlFor="leaseAdvance">{tr('Advance rental periods')}</label>
                          <input id="leaseAdvance" type="number" inputMode="numeric" required min="1" max={advanceLimit} value={form.leaseAdvance} onChange={set('leaseAdvance')} {...fieldError('leaseAdvance', 'lease-advance-note')} />
                          {validationMessage('leaseAdvance')}
                        </div>
                        <p id="lease-advance-note" className="field__hint">{tr('An advance pays the first rental period or periods. The security deposit is separate.')}</p>
                      </fieldset>
                    </>
                  )}
                </section>
                )}

              <section
                className="owner-editor__section"
                aria-labelledby="listing-price"
              >
                <h2 id="listing-price" tabIndex={-1}>
                  {tr('Pricing and deposit')}
                </h2>
                <div className="field-row">
                  <div className="field">
                    <label htmlFor="price">{tr(fixedTerm ? 'Monthly rent' : 'Rental price')} (₱)</label>
                    <input
                      id="price"
                      required
                      type="number"
                      min="0.01"
                      max={MAX_RENTAL_CENTAVOS / 100}
                      step="0.01"
                      inputMode="decimal"
                      placeholder="0.00"
                      value={form.price}
                      onChange={set('price')}
                      {...fieldError('price')}
                    />
                    {validationMessage('price')}
                  </div>
                  {!fixedTerm && <div className="field">
                    <label htmlFor="period">Per</label>
                    <select
                      id="period"
                      value={form.period}
                      onChange={set('period')}
                    >
                      {['hour', 'day', 'week', 'month', 'year'].map(
                        (period) => (
                          <option key={period} value={period}>
                            {period}
                          </option>
                        ),
                      )}
                    </select>
                  </div>}
                </div>
                <div className="field">
                  <label htmlFor="deposit">{tr(fixedTerm ? 'Security deposit' : 'Deposit')} (₱, {tr('Optional').toLowerCase()})</label>
                  <input
                    id="deposit"
                    type="number"
                    min="0"
                    max={MAX_RENTAL_CENTAVOS / 100}
                    step="0.01"
                    inputMode="decimal"
                    placeholder="Leave empty if no deposit is needed"
                    value={form.deposit}
                    onChange={set('deposit')}
                    {...fieldError('deposit')}
                  />
                  {validationMessage('deposit')}
                </div>
              </section>

              <section className="owner-editor__section" aria-labelledby="listing-availability">
                <h2 id="listing-availability" tabIndex={-1}>{tr('Location, availability and viewings')}</h2>
                <div className="field">
                  <label htmlFor="location">Where is it?</label>
                  <input
                    id="location"
                    required
                    type="text"
                    maxLength={160}
                    placeholder="e.g. Tibanga, Iligan City"
                    value={form.location}
                    onChange={set('location')}
                    {...fieldError('location', 'location-hint')}
                  />
                  {validationMessage('location')}
                  <span id="location-hint" className="field__hint">
                    Use a barangay or area. Arrange the exact handover location
                    privately.
                  </span>
                </div>
                <CatalogFields details={details} onChange={(key,value)=>setDetails(d=>({...d,[key]:value}))}/>
                {leaseSchemaReady && (
                  <div className="field">
                    <label htmlFor="viewing">{tr('Viewing preference')}</label>
                    <select id="viewing" value={form.viewing} onChange={set('viewing')}>
                      <option value="optional">{tr('Optional viewings')}</option>
                      <option value="encouraged">{tr('Encourage viewings')}</option>
                      <option value="off">{tr('Viewings off')}</option>
                    </select>
                  </div>
                )}
                {!existing && (
                  <div className="field">
                    <label htmlFor="opening-status">
                      Availability at publication
                    </label>
                    <select
                      id="opening-status"
                      value={form.availability}
                      onChange={set('availability')}
                      disabled={attemptedSave}
                      aria-describedby="opening-status-hint"
                    >
                      <option value="available">Available for requests</option>
                      <option value="unavailable">
                        Unavailable for requests
                      </option>
                    </select>
                    <span id="opening-status-hint" className="field__hint">
                      {attemptedSave
                        ? 'After the first save attempt, change availability in My listings.'
                        : 'Both options publish the listing. Unavailable listings cannot receive booking requests.'}
                    </span>
                  </div>
                )}
              </section>

              <section className="owner-editor__section" aria-labelledby="listing-conditions">
                <h2 id="listing-conditions" tabIndex={-1}>{tr('Rental conditions')}</h2>
                <div className="field">
                  <label htmlFor="terms">Terms, rules and requirements (optional)</label>
                  <textarea
                    id="terms"
                    className="resize-none"
                    maxLength={3000}
                    rows={4}
                    placeholder="For example, pickup arrangements, care instructions or return requirements."
                    value={form.terms}
                    onChange={set('terms')}
                    {...fieldError('terms')}
                  />
                  {validationMessage('terms')}
                </div>
              </section>

              <section
                className="owner-editor__section"
                aria-labelledby="listing-photos"
              >
                <div className="owner-editor__section-heading">
                  <h2 id="listing-photos" tabIndex={-1}>
                    Photos
                  </h2>
                  <span className="owner-editor__photo-count">
                    {photos.length} / {MAX_PHOTOS}
                  </span>
                </div>
                <div className="field owner-editor__upload">
                  <Icon name="upload" size={28} />
                  <label htmlFor="photos">
                    Add photos (up to {MAX_PHOTOS})
                  </label>
                  <input
                    id="photos"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={onFiles}
                    {...fieldError('photos', 'photos-hint')}
                  />
                  {validationMessage('photos')}
                  <span id="photos-hint" className="field__hint">
                    JPEG, PNG or WebP, up to 5 MB each. The first photo is the
                    cover. Photos are public.
                  </span>
                  {restoringPhotos && <p className="field__hint" role="status">{copy('Restoring saved photos…')}</p>}
                  {(existing || draft || hasDraft) && <p className="field__hint">{copy('Selected photos are kept in this browser for this editor and uploaded when you save. Clearing browser data removes these local copies.')}</p>}
                  {photoPersistenceNotice && <p className="field__hint" role="status">{copy(photoPersistenceNotice)}</p>}
                  {photoPersistenceError && <p className="form-error" role="alert">{copy(photoPersistenceError)}</p>}
                </div>
                {photoFeedback && (
                  <p
                    className="field__hint"
                    ref={photoFeedbackRef}
                    tabIndex={-1}
                    role="status"
                  >
                    {photoFeedback.message}
                  </p>
                )}
                {photos.length > 0 && (
                  <ol
                    className="owner-photo-strip"
                    aria-label="Listing photos in display order"
                  >
                    {photos.map((photo, position) => (
                      <li key={photo.id}>
                        <div className="owner-photo__image">
                          <img
                            src={photo.src}
                            alt={`${photo.file ? 'Selected' : 'Current'} photo ${photo.index + 1}`}
                          />
                          <button
                            type="button"
                            aria-label={`Remove ${photo.file ? '' : 'current '}photo ${photo.index + 1}`}
                            onClick={() => removePhoto(photo)}
                          >
                            <Icon name="x" size={16} />
                          </button>
                        </div>
                        <strong>
                          {position === 0
                            ? 'Cover photo'
                            : `Photo ${position + 1}`}
                        </strong>
                        {photo.file && (
                          <span className="field__hint">{photo.file.name}</span>
                        )}
                        {photo.error && (
                          <span className="photo-error">{photo.error}</span>
                        )}
                        {position > 0 &&
                          keptPhotos.length === 0 &&
                          removedPhotos.length === 0 &&
                          files.every((task) => !task.attempted) && (
                            <button
                              type="button"
                              className="owner-editor__text-action"
                              onClick={() => chooseCover(photo)}
                            >
                              Make cover
                              <span className="sr-only">
                                {' '}
                                for {photo.file.name}
                              </span>
                            </button>
                          )}
                      </li>
                    ))}
                  </ol>
                )}
                {removedPhotos
                  .filter((task) => task.canRestore)
                  .map((photo) => (
                    <div className="owner-photo__removal" key={photo.id}>
                      <img src={photoUrl(photo.storage_path)} alt="" />
                      <span>
                        {photos.length >= MAX_PHOTOS
                          ? `Remove another photo to restore this one (maximum ${MAX_PHOTOS}).`
                          : 'Photo marked for removal'}
                      </span>
                      <button
                        type="button"
                        className="owner-editor__text-action"
                        disabled={photos.length >= MAX_PHOTOS}
                        onClick={() => {
                          confirmPhotoChange('Photo restored to the draft.')
                          setKeptPhotos(sortedPhotos([...keptPhotos, photo]))
                          setRemovedPhotos(
                            removedPhotos.filter(
                              (task) => task.id !== photo.id,
                            ),
                          )
                        }}
                      >
                        Undo removal
                      </button>
                    </div>
                  ))}
                {removedPhotos.some((task) => task.error) && (
                  <p className="field__hint">
                    Some removed photos still need cleanup. Save again to retry.
                  </p>
                )}
              </section>
            </fieldset>
            <section
              className="owner-editor__submit"
              aria-labelledby="listing-review"
            >
              <h2 id="listing-review" tabIndex={-1}>
                Review listing
              </h2>
              <div className="owner-review">
                <div className="owner-review__summary">
                  {photos[0] && (
                    <img src={photos[0].src} alt="Listing cover preview" />
                  )}
                  <div>
                    <small>{category?.name || 'Category pending'}</small>
                    <h3>{form.title.trim() || 'Listing title pending'}</h3>
                    <p>{form.location.trim() || 'Location pending'}</p>
                  </div>
                </div>
                <dl>
                  <div>
                    <dt>Rental rate</dt>
                    <dd>
                      {rateReady
                        ? formatRate(form.price, effectivePeriod)
                        : 'Rate pending'}
                    </dd>
                  </div>
                  {fixedTerm && (
                    <div>
                      <dt>{tr('Rental arrangement')}</dt>
                      <dd>{tr('Fixed-term lease')} · {form.leaseMinimum}–{form.leaseMaximum} {tr('months')}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Deposit</dt>
                    <dd>
                      {!depositReady
                        ? 'Check amount'
                        : Number(form.deposit) > 0
                          ? formatPrice(form.deposit)
                          : 'No deposit'}
                    </dd>
                  </div>
                  <div>
                    <dt>Availability</dt>
                    <dd>
                      {form.availability === 'unavailable'
                        ? 'Unavailable'
                        : 'Available'}
                    </dd>
                  </div>
                  <div>
                    <dt>Rental terms</dt>
                    <dd className="prewrap">
                      {form.terms.trim() || 'No additional terms'}
                    </dd>
                  </div>
                </dl>
              </div>
              <p className="field__hint">
                Manage availability in My listings. Renters see your listing
                details and photos.
              </p>
              {error && !invalidField && (
                <p className="form-error" role="alert">
                  {error}{' '}
                  {savedId && (
                    <Link to={`/listings/${savedId}`}>View your listing</Link>
                  )}
                </p>
              )}
              {draftProblem && attemptedSave && <p className="form-error">{copy(draftProblem)}</p>}
              <button
                type="submit"
                className="btn btn-primary btn-block"
                disabled={busy || restoringPhotos || catsLoading || Boolean(catsError)}
              >
                {busy
                  ? 'Saving…'
                  : existing || savedId
                    ? 'Save changes'
                    : 'Publish listing'}
                {!busy && <Icon name="arrowRight" size={18} />}
              </button>
            </section>
          </form>
        </div>
      </div>
    </section>
  )
}
