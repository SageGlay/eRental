import { useToast } from '../context/ToastContext.jsx'
import { useLocale } from '../context/LocaleContext.jsx'
import { adminText } from '../lib/adminLocalization.js'
import {useEffect,useRef,useState} from 'react'
import {Link,useSearchParams} from 'react-router-dom'
import {useAuth} from '../context/AuthContext.jsx'
import {supabase} from '../lib/supabaseClient.js'
import {formatPrice,formatDate} from '../lib/format.js'
import {SECTIONS,AMOUNTS,overviewData,reviewBalance,allowedActions,reasonText,catalogInput} from '../lib/platformAdmin.js'
import AdminNavigation from '../components/AdminNavigation.jsx'
import PageHeading from '../components/PageHeading.jsx'
import Dialog from '../components/Dialog.jsx'
import { AdminFinancialNote, AdminQueuePagination, AdminQueuePlaceholder } from '../components/AdminQueueParts.jsx'
import SecureTransactionAudit from '../components/SecureTransactionAudit.jsx'
import AdminAutomationPanel from '../components/AdminAutomationPanel.jsx'
import '../styles/admin-reports.css'
import '../styles/user-dashboard.css'
const names={overview:'Overview',accounts:'Accounts',listings:'Listings',reports:'User reports',catalog:'Catalog',transactions:'Transaction oversight',audit:'Activity log'}
const captions={accounts:'Accounts',suspended:'Restricted accounts',verified:'Verified accounts',visible_listings:'Visible listings',listing_reports:'Open listing reports',user_reports:'Open user reports',verification_pending:'Pending verification',applications_pending:'Pending applications',secure_bookings:'Secure bookings',disputes:'Open transaction disputes',handover_pending:'Handover reviews',return_pending:'Return reviews'}
const money=n=>n==null?'Withheld':formatPrice(n/100)
const amounts={funded:'Confirmed funding',released:'Rental releases',held:'Funds held',refunded:'Refunded',deducted:'Deposit compensation'}
const actions={suspend:'Restrict new marketplace activity',reinstate:'Reinstate marketplace activity',quality_passed:'Record passing quality review',quality_needs_changes:'Request quality improvements',unpublish:'Unpublish listing',restore:'Restore listing',promote:'Promote listing',unpromote:'End promotion',dismissed:'Dismiss report',substantiated:'Substantiate report',catalog:'Save directory entry'}
export default function AdminWorkspacePage(){const {user}=useAuth();return user&&<Workspace key={user.id} actor={user.id}/>}
function Workspace({actor}){
 const toast = useToast()
 const heading = useRef(null)
 const {locale}=useLocale()
 const tr=value=>adminText(locale,value)
 const [params,setParams]=useSearchParams(),section=SECTIONS.includes(params.get('section'))?params.get('section'):'overview'
 const [search,setSearch]=useState(''),[query,setQuery]=useState(''),[page,setPage]=useState(0),[revision,setRevision]=useState(0),[state,setState]=useState(null)
 const [decision,setDecision]=useState(null),[reason,setReason]=useState(''),[name,setName]=useState(''),[kind,setKind]=useState('category'),[enabled,setEnabled]=useState(true),[days,setDays]=useState('7'),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const active=useRef(null),write=useRef(null)
 useEffect(()=>{
  const c=new AbortController();active.current=c;setState(null)
  const timer=setTimeout(()=>c.abort(),20000)
  ;(async()=>{try{
   const {data,error}=await (section==='overview'?supabase.rpc('admin_marketplace_overview'):supabase.rpc('admin_marketplace_rows',{p_section:section,p_search:query,p_page:page})).abortSignal(c.signal)
   if(error)throw error
   const value=section==='overview'?overviewData(data):data
   if(section!=='overview'&&(!Array.isArray(value)||value.length>26))throw Error('Invalid directory.')
   if(active.current===c)setState({section,query,page,value})
  }catch{if(active.current===c)setState({section,query,page,failed:true})}finally{clearTimeout(timer)}})()
  return()=>{if(active.current===c)active.current=null;c.abort();clearTimeout(timer)}
 },[section,query,page,revision])
 useEffect(()=>()=>{write.current?.abort();write.current=null},[])
 function choose(next){if(next===section)return;setSearch('');setQuery('');setPage(0);setState(null);setError('');setParams(next==='overview'?{}:{section:next})}
 function refresh(){setState(null);setRevision(n=>n+1)}
 function begin(action,row=null){setReason('');setError('');setName(row?.name||'');setKind(row?.kind||'category');setEnabled(row?.active??true);setDays('7');setDecision({action,row})}
 async function confirm(){
  if(!decision||write.current)return
  const {action,row}=decision
  let rpc,args
  try{
   const note=reasonText(reason)
   if(action==='catalog'){rpc='admin_catalog_action';args={...catalogInput(kind,name,enabled),p_id:row?.id||null,p_reason:note}}
   else if(section==='accounts'){rpc='admin_account_action';args={p_user:row.id,p_action:action,p_reason:note}}
   else if(section==='listings'&&action.startsWith('quality_')){rpc='admin_review_listing_quality';args={p_listing:row.id,p_decision:action.slice(8),p_reason:note}}
   else if(section==='listings'){const n=Number(days);if(action==='promote'&&(!Number.isInteger(n)||n<1||n>30))throw Error('Choose 1–30 days.');rpc='admin_listing_action';args={p_listing:row.id,p_action:action,p_reason:note,p_days:action==='promote'?n:null}}
   else if(section==='reports'){rpc='admin_resolve_user_report';args={p_id:row.id,p_decision:action,p_note:note}}
   else throw Error('Action unavailable.')
  }catch(e){setError(e.message);return}
  const c=new AbortController();write.current=c;setBusy(true);setError('')
  const timer=setTimeout(()=>c.abort(),15000)
  try{const {error}=await supabase.rpc(rpc,args).abortSignal(c.signal);if(error)throw error
   if(write.current===c){setDecision(null);toast(tr('Administrative decision recorded.'));refresh()}
  }catch{if(write.current===c){setDecision(null);setError('Decision not confirmed. Review refreshed records before retrying.');refresh()}}
  finally{clearTimeout(timer);if(write.current===c){write.current=null;setBusy(false)}}
 }
  const current = state?.section === section && state.query === query && state.page === page ? state : null
  const data = current?.value
  const isOverview = section === 'overview'

  return (
    <section lang={locale} className="container page moderation-workspace">
      <AdminNavigation />
      <div className="moderation-workspace__body">
        <PageHeading title={tr('Platform administration')} titleRef={heading} actions={
          <button className="btn btn-small" type="button" disabled={busy} onClick={refresh}>
            {tr('Refresh records')}
          </button>
        }>
          <p>{tr('Inspect accounts, review marketplace activity and work through moderation queues.')}</p>
        </PageHeading>

        <nav className="admin-workspace-tabs" aria-label={tr('Administration workspace')}>
          {SECTIONS.map(item => (
            <button
              key={item} type="button" className="btn btn-ghost"
              aria-pressed={item === section} disabled={busy} onClick={() => choose(item)}
            >
              {tr(names[item])}
            </button>
          ))}
        </nav>

        {!isOverview && (
          <form
            role="search"
            className="admin-filter"
            onSubmit={event => {
              event.preventDefault()
              setPage(0)
              setQuery(search.trim())
              refresh()
            }}
          >
            <div className="field">
              <label htmlFor="admin-search">{tr('Search')} {tr(names[section])}</label>
              <input id="admin-search" type="search" maxLength={120} value={search} onChange={event => setSearch(event.target.value)} />
            </div>
            <button type="submit" className="btn btn-primary btn-small" disabled={busy}>{tr('Search')}</button>
            {section === 'catalog' && (
              <button type="button" className="btn btn-small" disabled={busy} onClick={() => begin('catalog')}>
                {tr('Add directory entry')}
              </button>
            )}
          </form>
        )}

        {error && !decision && <p className="form-error" role="alert">{tr(error)}</p>}

        <AdminQueuePlaceholder
          loading={!current && 'Loading administration records…'}
          error={current?.failed && 'Records could not be checked.'}
          reload={refresh}
        />

        {data && isOverview && <AdministrationOverview data={data} revision={revision} tr={tr} />}
        {data && !isOverview && (
          <section aria-labelledby="admin-workspace-records">
            <div className="moderation-queue-head">
              <h2 id="admin-workspace-records">{tr(names[section])}</h2>
              <span className="moderation-count">{tr('25 records per page')}</span>
            </div>
            {data.length === 0
              ? <AdminQueuePlaceholder empty="No matching records" />
              : (
                <ul className="moderation-queue">
                  {data.slice(0, 25).map(row => (
                    <li key={section === 'catalog' ? row.kind + ':' + row.id : row.id} className="moderation-card">
                      <div className="moderation-card__content">
                        <WorkspaceRecord
                          section={section} row={row} canAct={!busy}
                          actionsForRow={allowedActions(section, row, actor)} begin={begin} tr={tr}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            <AdminQueuePagination
              page={page} canNext={data.length >= 26 && page < 10000} busy={busy}
              onPageChange={setPage} titleRef={heading}
            />
          </section>
        )}

        {(isOverview || section === 'transactions') && <AdminFinancialNote />}

        {decision && (
          <Dialog title={tr(actions[decision.action])} busy={busy} onClose={() => setDecision(null)}>
            {(decision.row?.title || decision.row?.display_name || decision.row?.name) && (
              <p><strong>{decision.row.title || decision.row.display_name || decision.row.name}</strong></p>
            )}
            {decision.action === 'suspend' && (
              <p>{tr('Blocks new listings, rental applications/acceptance and new conversations. Existing rental records, messages and recovery remain accessible. This does not ban authentication.')}</p>
            )}
            {decision.action === 'unpublish' && (
              <p>{tr('Remove this listing from public inventory without deleting rental records. Existing secure transactions remain intact.')}</p>
            )}
            {decision.action === 'promote' && (
              <div className="field">
                <label htmlFor="promotion-days">{tr('Free promotion duration (days)')}</label>
                <input id="promotion-days" type="number" min="1" max="30" value={days} disabled={busy} onChange={event => setDays(event.target.value)} />
              </div>
            )}
            {decision.action === 'catalog' && (
              <>
                <div className="field">
                  <label htmlFor="directory-kind">{tr('Directory')}</label>
                  <select id="directory-kind" value={kind} disabled={busy || Boolean(decision.row)} onChange={event => setKind(event.target.value)}>
                    {['category', 'barangay', 'landmark', 'amenity'].map(item => (
                      <option key={item} value={item}>{tr(item)}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="directory-name">{tr('Name')}</label>
                  <input id="directory-name" maxLength={100} value={name} disabled={busy} onChange={event => setName(event.target.value)} />
                </div>
                <label className="admin-control-row">
                  <input type="checkbox" checked={enabled} disabled={busy} onChange={event => setEnabled(event.target.checked)} />
                  {tr('Available for new selection')}
                </label>
                <p>{tr('Archiving retains historical references.')}</p>
              </>
            )}
            <div className="field">
              <label htmlFor="admin-reason">{tr('Reason (required)')}</label>
              <textarea id="admin-reason" maxLength={1000} value={reason} disabled={busy} onChange={event => setReason(event.target.value)} />
            </div>
            {error && <p role="alert" className="form-error">{tr(error)}</p>}
            <div className="dialog-actions">
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDecision(null)}>{tr('Cancel')}</button>
              <button
                type="button" className={['suspend', 'unpublish'].includes(decision.action) ? 'btn btn-danger' : 'btn btn-primary'}
                disabled={busy} onClick={confirm}
              >{tr('Record decision')}</button>
            </div>
          </Dialog>
        )}
      </div>
    </section>
  )
}

const marketplaceCounts = ['accounts', 'suspended', 'verified', 'visible_listings', 'applications_pending', 'secure_bookings']
const queueLinks = [
  ['listing_reports', '/admin'],
  ['user_reports', '/admin/workspace?section=reports'],
  ['verification_pending', '/admin/verification'],
  ['disputes', '/admin/transactions/disputes'],
  ['handover_pending', '/admin/handovers'],
  ['return_pending', '/admin/settlements'],
]

function AdministrationOverview({ data, revision, tr }) {
  return (
    <>
      <p className="admin-record-meta">
        {tr('As of')} {formatDate(data.as_of)} · {tr('Philippine dates · Transaction totals exclude your own bookings.')}
      </p>

      <section className="admin-overview-section" aria-labelledby="admin-marketplace-activity">
        <h2 id="admin-marketplace-activity">{tr('Marketplace activity')}</h2>
        <dl className="admin-metric-grid">
          {marketplaceCounts.map(key => (
            <div className="admin-metric" key={key}>
              <dt>{tr(captions[key])}</dt>
              <dd>{data[key]}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="admin-overview-section" aria-labelledby="admin-review-queues">
        <h2 id="admin-review-queues">{tr('Review queues')}</h2>
        <ul className="admin-review-links">
          {queueLinks.map(([key, to]) => (
            <li key={key}>
              <Link className="btn btn-small" to={to}>
                {tr(captions[key])}<strong>{data[key]}</strong>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <AdminAutomationPanel revision={revision} />

      <section className="admin-overview-section" aria-labelledby="admin-rental-finance">
        <h2 id="admin-rental-finance">{tr('Rental funding and settlement')}</h2>
        {!data.balanced && <p role="alert" className="form-error">{tr('Ledger reconciliation required; all monetary totals withheld.')}</p>}
        <dl className="admin-metric-grid">
          {AMOUNTS.map(key => (
            <div className="admin-metric" key={key}>
              <dt>{tr(amounts[key])}</dt>
              <dd>{tr(money(data[key]))}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="admin-overview-section" aria-labelledby="admin-monthly-activity">
        <h2 id="admin-monthly-activity">{tr('Six-month marketplace activity')}</h2>
        <div className="dashboard-table-wrap" role="region" aria-label={tr('Monthly platform activity')} tabIndex={0}>
          <table className="dashboard-table">
            <thead>
              <tr>
                {['Month', 'New accounts', 'Applications submitted', 'New listings', 'Inquiry threads',
                  'Signed-in daily views', 'Rent funded', 'Rent released'].map(label => (
                  <th key={label} scope="col">{tr(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.months.map(month => (
                <tr key={month.month}>
                  <th scope="row">{formatDate(month.month)}</th>
                  <td>{month.registrations}</td>
                  <td>{month.applications}</td>
                  <td>{month.listings}</td>
                  <td>{month.inquiries}</td>
                  <td>{month.views ?? tr('Unavailable')}</td>
                  <td>{tr(money(month.rent_funded))}</td>
                  <td>{tr(money(month.rent_released))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="admin-record-meta">
          {tr('The current month is partial. Rent uses event dates and excludes deposits. Inquiry and booking trends exclude your own transactions.')}
        </p>
        <p className="admin-record-meta">
          {tr('Views count one signed-in nonowner per day. Earlier periods are unavailable.')}
          {data.view_coverage_start && <> {tr('View coverage begins')} {formatDate(data.view_coverage_start)}.</>}
        </p>
      </section>
    </>
  )
}

function WorkspaceRecord({ section, row, canAct, actionsForRow, begin, tr }) {
  return (
    <>
      {section === 'accounts' && (
        <>
          <div className="admin-record-head">
            <h3>{row.display_name || tr('Unnamed account')}</h3>
            <span className={'admin-record-status admin-record-status--' + (row.suspended ? 'attention' : 'neutral')}>
              {tr(row.administrator ? 'Administrator' : row.suspended ? 'Restricted' : 'Active')}
            </span>
          </div>
          <p className="admin-record-meta">{tr(row.account_type)} · {tr(row.verified_at ? 'Verified' : 'Unverified')}</p>
          <p className="admin-data-reference">{row.id} · {tr('Created')} {formatDate(row.created_at)}</p>
        </>
      )}
      {section === 'listings' && (
        <>
          <div className="admin-record-head">
            <h3>{row.title}</h3>
            <span className="admin-record-status admin-record-status--neutral">{tr(row.status)}</span>
          </div>
          <p className="admin-record-meta">
            {row.photos} {tr('photos')} · {row.open_reports} {tr('open reports')} · {tr('Quality')} {tr(row.quality_state || 'unreviewed')}
            {row.owner_suspended && <> · {tr('Owner restricted')}</>}
          </p>
          {row.promotion_until && <p className="admin-record-meta">{tr('Promotion expiry')} {formatDate(row.promotion_until)}</p>}
          <Link to={'/listings/' + row.id}>{tr('Inspect listing')}</Link>
        </>
      )}
      {section === 'reports' && (
        <>
          <div className="admin-record-head">
            <h3>{tr(row.reason)}</h3>
            <span className={'admin-record-status admin-record-status--' + (row.status === 'open' ? 'pending' : 'neutral')}>{tr(row.status)}</span>
          </div>
          <p className="prewrap">{row.details}</p>
          <p className="admin-data-reference">{tr('Reporter')} {row.reporter_id} · {tr('Subject')} {row.subject_id}</p>
          {row.decision_note && <p>{tr('Decision')} · {row.decision_note}</p>}
        </>
      )}
      {section === 'catalog' && (
        <>
          <div className="admin-record-head">
            <h3>{row.name}</h3>
            <span className="admin-record-status admin-record-status--neutral">{tr(row.active ? 'Active' : 'Archived')}</span>
          </div>
          <p className="admin-record-meta">{tr(row.kind)}</p>
          <button type="button" className="btn btn-small" disabled={!canAct} onClick={() => begin('catalog', row)}>{tr('Edit entry')}</button>
        </>
      )}
      {section === 'transactions' && <Transaction row={row} tr={tr} />}
      {section === 'audit' && (
        <>
          <h3>{tr(row.action)} · {tr(row.subject_type)}</h3>
          <p className="prewrap">{row.reason}</p>
          <p className="admin-data-reference">{tr('Subject')} {row.subject_id} · {tr('Administrator')} {row.actor_id}</p>
          <p className="admin-record-meta">{new Date(row.recorded_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}</p>
        </>
      )}
      {actionsForRow.length > 0 && (
        <div className="admin-record-actions">
          {actionsForRow.map(action => (
            <button
              key={action} type="button"
              className={['suspend', 'unpublish'].includes(action) ? 'btn btn-ghost btn-small moderation-remove' : 'btn btn-small'}
              disabled={!canAct} onClick={() => begin(action, row)}
            >
              {tr(actions[action])}
            </button>
          ))}
        </div>
      )}
    </>
  )
}

function Transaction({ row, tr }) {
  let balance = null
  try { balance = reviewBalance(row.reconciliation) } catch { /* Suppress unverified balances. */ }
  return (
    <>
      <div className="admin-record-head">
        <h3>{row.title || tr('Rental listing')}</h3>
        <span className="admin-record-status admin-record-status--neutral">{tr(row.status)}</span>
      </div>
      <p className="admin-record-meta">
        {formatDate(row.start_date)} – {formatDate(row.end_date)}
        {row.frozen && <> · {tr('Release hold')}</>}
        {row.disputed && <> · {tr('Open dispute')}</>}
      </p>
      <p className="admin-data-reference">{row.id}</p>
      {balance ? (
        <dl className="admin-record-facts">
          {AMOUNTS.map(key => (
            <div key={key}><dt>{tr(amounts[key])}</dt><dd>{tr(money(balance[key]))}</dd></div>
          ))}
        </dl>
      ) : <p className="form-error" role="alert">{tr('Financial records require reconciliation. No balances shown.')}</p>}
      <p className="admin-record-meta">{tr('No direct balance editing or payout override. Use the appropriate review queue.')}</p>
      <details className="admin-record-details">
        <summary>{tr('Transaction audit')}</summary>
        <SecureTransactionAudit bookingId={row.id} />
      </details>
    </>
  )
}
