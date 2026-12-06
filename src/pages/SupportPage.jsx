import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { useToast } from '../context/ToastContext.jsx'
import { supabase } from '../lib/supabaseClient.js'
import { categoryLabels, PAGE_SIZE, statusLabels, SUPPORT_MESSAGE_LIMIT, supportError, supportText } from '../lib/support.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import LoadError from '../components/LoadError.jsx'
import PageHeading from '../components/PageHeading.jsx'
import '../styles/support.css'

const ticketFields = 'id,requester_id,subject,category,status,created_at,updated_at'
const isTicketId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)

function TicketForm({ action, ticket, admin, terminalOnly = false, defaultCategory = 'account', onSaved, tr }) {
  const draft = useRef(null)
  const active = useRef(null)
  const [subject, setSubject] = useState('')
  const [category, setCategory] = useState(defaultCategory)
  const [body, setBody] = useState('')
  const [status, setStatus] = useState('awaiting_customer')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  useEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  async function send(event) {
    event.preventDefault()
    if (active.current) return
    const disposition = terminalOnly ? 'closed' : status
    const payload = ticket
      ? { p_ticket: ticket.id, p_body: body.trim(), p_status: admin ? disposition : null }
      : { p_category: category, p_subject: subject.trim(), p_body: body.trim() }
    const signature = JSON.stringify(payload)
    if (draft.current && draft.current.signature !== signature) {
      setError('Could not confirm the request. Retry with the same details.')
      return
    }
    draft.current ??= { id: crypto.randomUUID(), signature }
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    const timer = setTimeout(() => controller.abort(), 15000)
    try {
      const id = draft.current.id
      const args = { ...payload, [ticket ? 'p_message' : 'p_id']: id }
      const { error: rpcError } = await supabase.rpc(action, args).abortSignal(controller.signal)
      if (rpcError) throw rpcError
      if (active.current !== controller) return
      draft.current = null
      setUncertain(false)
      setBody('')
      setSubject('')
      onSaved(ticket?.id || id, payload.p_status)
    } catch (failure) {
      if (active.current !== controller) return
      const replyRole = ticket && (admin ? 'administrator' : 'requester')
      const message = supportError(failure.code, replyRole)
      const knownRejection = ['22023', '42501', '23505', '54000'].includes(failure.code)
      if (knownRejection) draft.current = null
      setUncertain(!knownRejection)
      setError(message)
    } finally {
      clearTimeout(timer)
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }

  return <form onSubmit={send} aria-busy={busy}>
    <p>{tr('Include only information needed to review the request. Leave passwords, payment credentials and identity documents out of the message.')}</p>
    <fieldset disabled={busy}>
      {!ticket && <>
        <div className="field">
          <label htmlFor="support-category">{tr('Category')}</label>
          <select id="support-category" disabled={uncertain} value={category} onChange={event => setCategory(event.target.value)}>
            {Object.entries(categoryLabels).map(([value, label]) => <option key={value} value={value}>{tr(label)}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="support-subject">{tr('Subject')}</label>
          <input id="support-subject" required readOnly={uncertain} minLength={3} maxLength={120} value={subject} onChange={event => setSubject(event.target.value)} />
        </div>
      </>}
      <div className="field">
        <label htmlFor="support-message">{tr(terminalOnly ? 'Final reply' : 'Message')}</label>
        <textarea id="support-message" required readOnly={uncertain} maxLength={2000} value={body} onChange={event => setBody(event.target.value)} />
      </div>
      {admin && !terminalOnly && <div className="field">
        <label htmlFor="support-response-status">{tr('Response status')}</label>
        <select id="support-response-status" disabled={uncertain} value={status} onChange={event => setStatus(event.target.value)}>
          <option value="awaiting_customer">{tr('Reply and wait for customer')}</option>
          <option value="closed">{tr('Reply and close')}</option>
        </select>
      </div>}
      <button className="btn btn-primary" type="submit">{tr(busy ? 'Saving…' : terminalOnly ? 'Close ticket' : ticket ? 'Send reply' : 'Send ticket')}</button>
    </fieldset>
    {error && <p className="form-error" role="alert">{tr(error)}</p>}
  </form>
}

function SupportWorkspace({ admin, userId }) {
  const { locale } = useLocale()
  const toast = useToast()
  const tr = text => supportText(locale, text)
  const [params, setParams] = useSearchParams()
  const ticketId = params.get('ticket')
  const category = params.get('category')
  const [page, setPage] = useState(0)
  const [status, setStatus] = useState(admin ? 'awaiting_support' : '')
  const [revision, refresh] = useState(0)
  const [snapshot, setSnapshot] = useState(null)
  const requestKey = [ticketId, status, page, revision].join('|')
  const result = snapshot?.key === requestKey ? snapshot : null
  const ticketOpen = result?.ticket && result.ticket.status !== 'closed'
  const messageLimitReached = ticketOpen && result.messages.length >= SUPPORT_MESSAGE_LIMIT
  const canReply = ticketOpen && (admin ? result.ticket.requester_id !== userId : !messageLimitReached)
  const path = admin ? '/admin/support' : '/support'
  const stamp = new Intl.DateTimeFormat(locale === 'fil' ? 'fil-PH' : 'en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila',
  })
  const statusText = value => tr(admin && value === 'awaiting_customer' ? 'Awaiting customer' : statusLabels[value])

  useEffect(() => {
    if (ticketId && !isTicketId(ticketId)) {
      setSnapshot({ key: requestKey, unavailable: true })
      return
    }
    const controller = new AbortController()
    let current = true
    const timer = setTimeout(() => controller.abort(), 15000)
    async function read() {
      try {
        const tickets = supabase.from('support_tickets').select(ticketFields)
        if (!admin) tickets.eq('requester_id', userId)
        if (ticketId) {
          const { data: ticket, error } = await tickets.eq('id', ticketId).maybeSingle().abortSignal(controller.signal)
          if (error) throw error
          if (!ticket) {
            if (current) setSnapshot({ key: requestKey, unavailable: true })
            return
          }
          const { data: messages, error: messageError } = await supabase.from('support_ticket_messages')
            .select('id,author_role,body,resulting_status,created_at').eq('ticket_id', ticketId)
            .order('created_at').order('id').limit(SUPPORT_MESSAGE_LIMIT + 1).abortSignal(controller.signal)
          if (messageError) throw messageError
          if (current) setSnapshot({ key: requestKey, ticket, messages })
        } else {
          if (status) tickets.eq('status', status)
          const { data, error } = await tickets.order('updated_at', { ascending: false }).order('id')
            .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).abortSignal(controller.signal)
          if (error) throw error
          if (current) setSnapshot({ key: requestKey, tickets: data.slice(0, PAGE_SIZE), more: data.length > PAGE_SIZE })
        }
      } catch {
        if (current) setSnapshot({ key: requestKey, failed: true })
      } finally { clearTimeout(timer) }
    }
    read()
    return () => { current = false; clearTimeout(timer); controller.abort() }
  }, [admin, userId, page, requestKey, status, ticketId])

  function saved(id, disposition) {
    toast(tr(disposition === 'closed' ? 'Ticket closed.' : ticketId ? 'Reply saved.' : 'Ticket saved.'))
    if (!ticketId) setParams({ ticket: id })
    refresh(previous => previous + 1)
  }

  return <section className={'container page ' + (admin ? 'moderation-workspace' : 'support-workspace')} lang={locale}>
    {admin && <AdminNavigation />}
    <div className={admin ? 'moderation-workspace__body support-workspace' : undefined}>
      <PageHeading title={tr(admin ? 'Support queue' : 'Support tickets')} actions={
        <Link className="btn btn-ghost" to={ticketId ? path : '/help'}>{tr(ticketId ? 'Back to ticket list' : 'Help and safety')}</Link>
      } />
      {!admin && !ticketId && <section className="rental-section" aria-labelledby="support-new-heading">
        <h2 id="support-new-heading">{tr('New ticket')}</h2>
        <p>{tr('Track private questions about your account or the marketplace. Use rental disputes and reports for transaction or safety issues.')}</p>
        <TicketForm key={category || 'account'} tr={tr} action="open_support_ticket" onSaved={saved}
          defaultCategory={Object.hasOwn(categoryLabels, category) ? category : 'account'} />
      </section>}
      {admin && !ticketId && <div className="field">
        <label htmlFor="support-status">{tr('Response status')}</label>
        <select id="support-status" value={status} onChange={event => { setPage(0); setStatus(event.target.value) }}>
          <option value="">{tr('All statuses')}</option>
          {Object.keys(statusLabels).map(value => <option key={value} value={value}>{statusText(value)}</option>)}
        </select>
      </div>}
      {!result && <p role="status">{tr('Loading tickets…')}</p>}
      {result?.failed && <LoadError onRetry={() => refresh(previous => previous + 1)}>{tr('The tickets could not be loaded.')}</LoadError>}
      {result?.unavailable && <p role="status">{tr('This ticket is unavailable.')}</p>}
      {result?.tickets && <>
        {result.tickets.length === 0 ? <p>{tr('No tickets to show.')}</p> :
          <ul className="support-list">{result.tickets.map(ticket => <li className="rental-section" key={ticket.id}>
            <h2><Link to={path + '?ticket=' + ticket.id}>{ticket.subject}</Link></h2>
            <p>{tr(categoryLabels[ticket.category])} · {statusText(ticket.status)} · <time dateTime={ticket.updated_at}>{stamp.format(new Date(ticket.updated_at))}</time></p>
          </li>)}</ul>}
        {(page > 0 || result.more) && <div className="support-controls">
          <button className="btn btn-ghost" type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>{tr('Previous')}</button>
          <span aria-live="polite">{page + 1}</span>
          <button className="btn btn-ghost" type="button" disabled={!result.more} onClick={() => setPage(page + 1)}>{tr('Next')}</button>
        </div>}
      </>}
      {result?.ticket && <article className="rental-section">
        <h2>{result.ticket.subject}</h2>
        <p>{tr(categoryLabels[result.ticket.category])} · {statusText(result.ticket.status)}</p>
        <ol className="support-list">{result.messages.map(message => <li key={message.id} className="rental-agreement-version">
          <strong>{tr(message.author_role === 'administrator' ? 'Support' : 'Requester')}</strong>
          <p><time dateTime={message.created_at}>{stamp.format(new Date(message.created_at))}</time> · {statusText(message.resulting_status)}</p>
          <p className="support-message">{message.body}</p>
        </li>)}</ol>
        {messageLimitReached && <p role="status">{tr(canReply
          ? 'The message limit was reached. You can add a final reply and close this ticket.'
          : 'The message limit was reached. Support can still close this ticket.')}</p>}
        {canReply && <TicketForm key={result.ticket.id} ticket={result.ticket} tr={tr} admin={admin}
          terminalOnly={messageLimitReached} action="reply_to_support_ticket" onSaved={saved} />}
      </article>}
    </div>
  </section>
}

export default function SupportPage({ admin = false }) {
  const { user } = useAuth()
  return user && <SupportWorkspace key={user.id + ':' + admin} userId={user.id} admin={admin} />
}
