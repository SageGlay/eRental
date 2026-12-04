// Native Auth/Edge/PostgREST test: only the dedicated local rehearsal stack.
// Synthetic rental records remain for inspection (immutable financial history).
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {randomUUID} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {spawn,spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const root=fileURLToPath(new URL('../',import.meta.url))
const origin='http://127.0.0.1:54321',browserOrigin='http://localhost:5173'
const endpoint=origin+'/functions/v1/sandbox-self-service'
let stage='preflight',failed=false
const clients=[]
const options=process.argv.slice(2)
const browserMode=options.includes('--browser')
const leaseMode=options.includes('--lease')
const automationMode=options.includes('--automation')
let project,automation
function docker(args,input){
 const r=spawnSync('docker',args,{cwd:root,input,encoding:'utf8',timeout:30000})
 if(r.error||r.status!==0)throw Error('Local Docker/SQL check failed')
 return r.stdout.trim()
}
const sqlArgs=()=>['exec','-i','supabase_db_'+project,'psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres']
function sql(input){return docker(sqlArgs(),input)}
function concurrentSql(input){
 return new Promise((resolve,reject)=>{
  const child=spawn('docker',sqlArgs(),{cwd:root,signal:AbortSignal.timeout(30000),stdio:['pipe','pipe','ignore']})
  let result=''
  child.stdout.setEncoding('utf8').on('data',data=>{result+=data})
  child.on('error',()=>reject(Error('Concurrent local Docker/SQL check failed')))
  child.stdin.on('error',()=>reject(Error('Concurrent local SQL input failed')))
  child.on('close',status=>status===0?resolve(result.trim()):reject(Error('Concurrent local SQL execution failed')))
  child.stdin.end(input)
 })
}
function ok(result,label){if(result.error)throw Error(label+' failed ('+(result.error.code||result.error.status||'unknown')+')');return result.data}
async function localFetch(input,init={}){
 const u=new URL(typeof input==='string'||input instanceof URL?input:input.url)
 if(u.origin!==origin)throw Error('Non-local HTTP request refused')
 const headers=new Headers(init.headers??(input instanceof Request?input.headers:undefined))
 headers.set('Connection','close')
 const signal=init.signal??(input instanceof Request?input.signal:undefined)
 return fetch(input,{...init,headers,redirect:'error',cache:'no-store',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(25000)]):AbortSignal.timeout(25000)})
}
const client=key=>createClient(origin,key,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:localFetch}})
const addDays=(day,count)=>new Date(Date.parse(day+'T00:00:00Z')+count*86400000).toISOString().slice(0,10)

function anniversary(start, months){
 const [year,month,day]=start.split('-').map(Number)
 const target=new Date(Date.UTC(year,month-1+months,1))
 const last=new Date(Date.UTC(target.getUTCFullYear(),target.getUTCMonth()+1,0)).getUTCDate()
 target.setUTCDate(Math.min(day,last))
 return target.toISOString().slice(0,10)
}

// A generated 2×2 solid color JPEG for private local evidence upload.
const fixtureJpeg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAf/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFAEBAAAAAAAAAAAAAAAAAAAABP/EABQRAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AJgAWG//2Q==','base64')
let publicKey
async function call(token,attempt,outcome,expected,requestOrigin=browserOrigin,extra={},expectedError=null){
 const headers={'Content-Type':'application/json',apikey:publicKey,Origin:requestOrigin}
 if(token)headers.Authorization='Bearer '+token
 const res=await localFetch(endpoint,{method:'POST',headers,body:JSON.stringify({attempt_id:attempt,outcome,...extra})})
 await res.text().then(body=>{
  assert.equal(res.status,expected,'Unexpected Edge HTTP status: '+res.status+' (expected '+expected+')')
  if(expected===200)assert.deepEqual(JSON.parse(body),{status:outcome})
  if(expectedError!==null)assert.deepEqual(JSON.parse(body),{error:expectedError},'Response must originate from the expected function check')
 })
 // Local Kong may replace the exact function origin with a single wildcard.
 // Bearer-token requests omit cookies; either single value is browser-valid.
 // Missing, duplicated or comma-separated origin values remain failures.
 if(requestOrigin===browserOrigin){
  const cors=res.headers.get('access-control-allow-origin')
  assert.ok([browserOrigin,'*'].includes(cors),'Invalid POST CORS origin: '+JSON.stringify(cors))
 }
}
try{
 if(options.some(option=>!['--browser','--lease','--automation'].includes(option))||new Set(options).size!==options.length||(automationMode&&(!leaseMode||!browserMode)))throw Error('Usage: node scripts/verify-local-self-service.mjs [--browser] [--lease] [--automation (requires both)]')
 project=readFileSync(join(root,'supabase/config.toml'),'utf8').match(/^project_id\s*=\s*"(erental(?:-m10)?-rehearsal)"\s*$/m)?.[1]
 if(!project||existsSync(join(root,'supabase/.temp/project-ref')))throw Error('Use only the dedicated unlinked rehearsal clone')
 if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT||!/^(unix|npipe):\/\//.test(docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])))throw Error('Non-local Docker context refused')
 const ports=JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Ports}}','supabase_kong_'+project]))
 if(!Object.values(ports).flat().some(p=>p?.HostPort==='54321'))throw Error('Unexpected local gateway')
 if(sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version='20261201200623';")!=='1')throw Error('Required migration missing')
 if(leaseMode&&sql("SELECT count(*) FROM supabase_migrations.schema_migrations WHERE version='20261203075416';")!=='1')throw Error('Lease billing migration missing')
 const status=JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
 if(![origin,'http://localhost:54321'].includes(status.API_URL))throw Error('Unexpected local API URL')
 publicKey=status.PUBLISHABLE_KEY||status.ANON_KEY
 const adminKey=status.SECRET_KEY||status.SERVICE_ROLE_KEY
 if(!publicKey||!adminKey||publicKey===adminKey)throw Error('Distinct local API keys required')
 const admin=client(adminKey)
 stage='CORS and unauthenticated requests'
 const preflight=await localFetch(endpoint,{method:'OPTIONS',headers:{Origin:browserOrigin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,apikey,content-type'}})
 // Kong may handle OPTIONS itself with HTTP 200 and wildcard origin.
 // This client uses bearer headers, not cross-origin cookies. The actual
 // POST must still enforce the function's exact origin and auth checks.
 assert.ok([200,204].includes(preflight.status),'Unexpected preflight status: '+preflight.status)
 const corsOrigin=preflight.headers.get('access-control-allow-origin')
 assert.ok([browserOrigin,'*'].includes(corsOrigin),'Preflight origin not allowed')
 const methods=(preflight.headers.get('access-control-allow-methods')||'').toUpperCase().split(',').map(x=>x.trim())
 const allowedHeaders=(preflight.headers.get('access-control-allow-headers')||'').toLowerCase().split(',').map(x=>x.trim())
 assert.ok(methods.includes('POST')||methods.includes('*'),'Preflight does not allow POST')
 assert.ok(allowedHeaders.includes('authorization'),'Preflight must explicitly allow Authorization')
 for(const header of ['apikey','content-type'])assert.ok(allowedHeaders.includes(header)||allowedHeaders.includes('*'),'Preflight does not allow '+header)
 await preflight.text()
 console.log('PASS gateway preflight (HTTP '+preflight.status+')')
 await call(null,randomUUID(),'succeeded',401,browserOrigin,{},'Sign in required')
 await call(null,randomUUID(),'succeeded',403,'https://example.invalid',{},'Checkout unavailable')
 console.log('PASS CORS and missing session denial')
 stage='real Auth fixture'
 const run=randomUUID(),accounts=[]
 console.log('Synthetic fixture run: '+run)
 for(const role of leaseMode&&browserMode?['owner','renter','other','reviewer']:['owner','renter','other']){
  const email='erental-checkout-'+role+'-'+run+(automationMode?'@example.test':'@example.com'),password=randomUUID()+'aA1!'
  const user=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:'Checkout test '+role}}),'Create synthetic account').user
  assert.match(user.id,/^[0-9a-f-]{36}$/i)
  const c=client(publicKey);clients.push(c)
  const session=ok(await c.auth.signInWithPassword({email,password}),'Sign in').session
  accounts.push({id:user.id,c,token:session.access_token,email,password})
 }
 const [owner,renter,other,reviewer]=accounts
 sql("UPDATE public.profiles SET verified_kind='identity',verified_at=now() WHERE id IN ('"+owner.id+"','"+renter.id+"');")
 if(reviewer)sql("INSERT INTO public.admin_users(user_id) VALUES ('"+reviewer.id+"');")
 if(automationMode){
  stage='automation and notification authorization setup'
  const {prepareAutomationRehearsal}=await import('./verify-local-rental-automation.mjs')
  automation=await prepareAutomationRehearsal({owner,renter,other,reviewer,admin,anonymous:client(publicKey),publicKey,adminToken:status.SERVICE_ROLE_KEY||adminKey,sql,concurrentSql,ok,localFetch,origin,addDays,onStage:value=>{stage=value}})
 }
 stage='actual listing, booking and agreement APIs'
 let categories=owner.c.from('categories').select('id').eq('active',true)
 if(leaseMode)categories=categories.eq('slug','residential-properties')
 const category=ok(await categories.limit(1).single(),'Category')
 const listing=randomUUID(),agreement=randomUUID()
 const scenario=leaseMode
  ? {price:5000,price_period:'month',deposit:5000,rental_arrangement:'fixed_term',lease_min_months:1,lease_max_months:12,lease_advance_months:1}
  : {price:200,price_period:'day',deposit:100}
 ok(await owner.c.from('listings').insert({id:listing,owner_id:owner.id,category_id:category.id,title:'Checkout rehearsal '+run,description:leaseMode?'Synthetic local-only lease listing':'Synthetic local-only camera rental',...scenario,location_text:'Iligan City'}),'Listing')
 const today=sql("SELECT (now() AT TIME ZONE 'Asia/Manila')::date;")
 const date=days=>addDays(today,days)
 let booking,quote
 if(leaseMode){
  const start=today,end=addDays(anniversary(start,6),-1)
  quote=ok(await renter.c.rpc('fixed_term_lease_quote',{p_listing:listing,p_start:start,p_end:end}),'Lease quote')
  assert.deepEqual([quote.rental_centavos,quote.deposit_centavos,quote.total_centavos,quote.initial_centavos],[3000000,500000,3500000,1000000])
  assert.equal(quote.schedule.length,6)
  for(const [index,period] of quote.schedule.entries()){
   const due=anniversary(start,index)
   const through=addDays(anniversary(start,index+1),-1)
   assert.deepEqual([period.start_date,period.end_date,period.due_date,period.amount_centavos,period.prorated],[due,through,due,500000,false])
  }
  booking=ok(await renter.c.rpc('request_fixed_term_lease',{p_listing:listing,p_start:start,p_end:end,p_quote:quote,p_message:'Synthetic local lease',p_answers:{}}),'Lease application')
 }else{
  booking=ok(await renter.c.from('bookings').insert({listing_id:listing,renter_id:renter.id,start_date:date(3),end_date:date(4),message:'Synthetic local test'}).select('id').single(),'Booking').id
 }
 console.log('Synthetic rental ID: '+booking)
 await automation?.application(booking,listing)
 ok(await owner.c.from('bookings').update({status:'accepted'}).eq('id',booking),'Accept booking')
 await automation?.accepted()
 assert.equal(ok(await owner.c.rpc('publish_secure_contract',{p_booking:booking,p_contract:agreement,p_count:quote?.schedule.length??1,p_terms:'Synthetic rental; no real money.'}),'Publish agreement'),agreement)
 await automation?.published()
 for(const {c} of [owner,renter])ok(await c.rpc('accept_rental_agreement',{p_booking:booking,p_version_id:agreement}),'Accept agreement')
 const obligation=ok(await renter.c.from('secure_payment_obligations').select('id,amount_centavos').eq('booking_id',booking).eq('kind','rental').eq('installment_no',1).single(),'Rental obligation')
 await automation?.mutuallyAccepted(obligation.id)
 const initialRent=leaseMode ? 500000 : 40000
 assert.equal(Number(obligation.amount_centavos),initialRent)
 const readAgreement=async()=>ok(await renter.c.from('rental_agreements').select('*').eq('booking_id',booking).single(),'Lease agreement')
 let originalAgreement
 if(leaseMode){
  originalAgreement=await readAgreement()
  assert.deepEqual(originalAgreement.secure_contract.lease_billing,quote)
  console.log('PASS six immutable calendar periods, exact ₱30,000 rent, and a separate ₱5,000 deposit')
 }
 const begin=async()=>ok(await renter.c.rpc('begin_sandbox_checkout',{p_obligation:obligation.id,p_request:randomUUID()}),'Begin checkout')
 stage='authorization and failure/retry'
 const first=await begin()
 await call(renter.token,first,'succeeded',403,'https://example.invalid',{},'Checkout unavailable')
 await call(owner.token,first,'succeeded',409)
 await call(other.token,first,'succeeded',409)
 await call(renter.token,first,'succeeded',400,browserOrigin,{amount_centavos:1})
 await call(renter.token,first,'failed',200)
 await call(renter.token,first,'failed',200)
 await call(renter.token,first,'succeeded',409)
 const next=await begin();assert.notEqual(next,first)
 console.log('PASS owner/outsider denial, forged amount denial, failed payment and retry')
 stage='concurrent confirmation and reconciliation'
 await Promise.all([call(renter.token,next,'succeeded',200),call(renter.token,next,'succeeded',200)])
 await call(renter.token,next,'succeeded',200)
 await call(renter.token,next,'failed',409)
 const ledger=ok(await renter.c.rpc('secure_transaction_reconciliation',{p_booking:booking}),'Ledger')
 assert.equal(ledger.balanced,true);assert.equal(Number(ledger.funded_centavos),initialRent);assert.equal(Number(ledger.held_centavos),initialRent);assert.equal(Number(ledger.released_centavos),0)
 const events=ok(await renter.c.from('secure_funding_events').select('obligation_id,amount_centavos').eq('obligation_id',obligation.id),'Funding events')
 assert.equal(events.length,1);assert.equal(Number(events[0].amount_centavos),initialRent)
 console.log('PASS concurrent and repeated success, exact single funding record')
 stage='revoked session denial'
 ok(await renter.c.auth.signOut({scope:'local'}),'Sign out renter')
 // The Auth API may reject immediately (401) or the database session gate
 // may reject after token validation (409). Neither can record a new outcome.
 const revoked=await localFetch(endpoint,{method:'POST',headers:{apikey:publicKey,Authorization:'Bearer '+renter.token,Origin:browserOrigin,'Content-Type':'application/json'},body:JSON.stringify({attempt_id:next,outcome:'succeeded'})})
 assert.ok([401,409].includes(revoked.status),'Revoked session accepted or unconfirmed transport error')
 await revoked.text()
 console.log('PASS revoked session denial')
 if(browserMode){
  stage='real browser checkout and receipt'
  const {verifyBrowserCheckout}=await import('./verify-local-checkout-browser.mjs')
  await verifyBrowserCheckout({booking,email:renter.email,password:renter.password,publicKey,leaseMode,depositAmount:scenario.deposit})
  const login=ok(await renter.c.auth.signInWithPassword({email:renter.email,password:renter.password}),'Recheck browser ledger')
  assert.equal(login.user.id,renter.id)
  const final=ok(await renter.c.rpc('secure_transaction_reconciliation',{p_booking:booking}),'Final browser ledger')
  const initialTotal=initialRent+scenario.deposit*100
  assert.equal(final.balanced,true);assert.equal(Number(final.funded_centavos),initialTotal);assert.equal(Number(final.held_centavos),initialTotal);assert.equal(Number(final.released_centavos),0)
  await automation?.initialFundingComplete()
  if(leaseMode){
   const scope={p_role:'owner',p_from:quote.start_date,p_to:quote.end_date,p_view:'schedule',p_page:0,p_export:false,p_listing:listing}
   const report=ok(await owner.c.rpc('secure_finance_records',scope),'Listing payments')
   assert.equal(report.listing_id,listing)
   assert.equal(report.balanced,true)
   assert.equal(report.rows.length,7)
   assert.equal(report.rows.filter(row=>row.state==='held').reduce((sum,row)=>sum+Number(row.amount_centavos),0),1000000)
   assert.ok((await other.c.rpc('secure_finance_records',scope)).error,'An outsider cannot read this listing payment report')
   console.log('PASS owner-scoped lease schedule and exact ₱10,000 held after browser payment')

   stage='private evidence and independent lease handover'
   const evidence=randomUUID()
   const handover={p_booking:booking,p_evidence:evidence}
   const photo=`${booking}/${evidence}.jpg`
   ok(await owner.c.storage.from('secure-handover-photos').upload(photo,fixtureJpeg,{contentType:'image/jpeg'}),'Private handover upload')
   const privatePhoto=await other.c.storage.from('secure-handover-photos').download(photo)
   assert.ok(privatePhoto.error,'An outsider cannot download lease handover evidence')
   assert.equal(ok(await owner.c.rpc('submit_secure_handover',{...handover,p_condition:'good',p_notes:'Synthetic local condition evidence'}),'Submit evidence'),evidence)
   await automation?.handoverSubmitted()
   const handoverCode=ok(await renter.c.rpc('issue_secure_handover_code',handover),'Acknowledge handover')
   await automation?.handoverAcknowledged()
   ok(await owner.c.rpc('confirm_secure_handover',{...handover,p_code:handoverCode}),'Confirm physical handover')
   ok(await reviewer.c.rpc('review_secure_handover',{...handover,p_decision:'approved',p_reason:'Synthetic local evidence review'}),'Independent handover review')
   const handoverLedger=ok(await renter.c.rpc('secure_transaction_reconciliation',{p_booking:booking}),'Handover ledger')
   assert.deepEqual([handoverLedger.balanced,Number(handoverLedger.held_centavos),Number(handoverLedger.released_centavos)],[true,500000,500000])
   for(const [party,role] of [[owner,'owner'],[renter,'renter']]){
    const dashboard=ok(await party.c.rpc('secure_user_dashboard',{p_role:role,p_filter:'active'}),'Active lease dashboard')
    assert.ok(dashboard.recent.some(record=>record.id===booking&&record.handover_status==='approved'))
   }
   const publicRanges=ok(await client(publicKey).rpc('listing_booked_ranges',{p_listing_id:listing}),'Public reserved ranges')
   assert.deepEqual(publicRanges,[{start_date:quote.start_date,end_date:quote.end_date}])
   console.log('PASS private evidence, both acknowledgments, independent review and exact first rent release')
   console.log('PASS both participants see the active lease; public calendar exposes only reserved dates')
   await automation?.handoverComplete()

   stage='subsequent lease installment and owner finance'
   const second=ok(await renter.c.from('secure_payment_obligations').select('id,due_date').eq('booking_id',booking).eq('kind','rental').eq('installment_no',2).single(),'Second month')
   assert.equal(second.due_date,quote.schedule[1].due_date)
   await automation?.paymentApproaching(second)
   const secondAttempt=ok(await renter.c.rpc('begin_sandbox_checkout',{p_obligation:second.id,p_request:randomUUID()}),'Next lease payment')
   await call(login.session.access_token,secondAttempt,'succeeded',200)
   await automation?.paymentComplete(second)
   const paidSchedule=ok(await owner.c.rpc('secure_finance_records',scope),'Updated schedule')
   assert.equal(paidSchedule.rows.find(row=>row.reference===second.id).state,'held')
   const beforeRenewal=ok(await renter.c.rpc('secure_transaction_reconciliation',{p_booking:booking}),'Before renewal ledger')
   assert.deepEqual([Number(beforeRenewal.funded_centavos),Number(beforeRenewal.held_centavos),Number(beforeRenewal.released_centavos)],[1500000,1000000,500000])
   const summaryArgs={p_listing:listing,p_bookings:[booking]}
   const paymentSummary=ok(await owner.c.rpc('listing_payment_summary',summaryArgs),'Owner listing payment summary')
   assert.equal(paymentSummary.listing_id,listing)
   assert.equal(paymentSummary.balanced,true)
   assert.deepEqual(paymentSummary.summary,{contracted_centavos:3000000,outstanding_centavos:2000000,overdue_centavos:0,upcoming_centavos:2000000,held_centavos:1000000,released_centavos:500000,refunded_centavos:0,deposit_held_centavos:500000})
   assert.deepEqual(paymentSummary.rentals,[{booking_id:booking,outstanding_centavos:2000000,next_due_date:quote.schedule[2].due_date,next_due_centavos:500000}])
   assert.ok((await renter.c.rpc('listing_payment_summary',summaryArgs)).error,'A renter cannot read listing-wide finances')
   console.log('PASS subsequent calendar installment funding, held status and owner visibility')
   await automation?.leaseExpiring(quote.end_date)

   stage='linked renewal and unchanged predecessor'
   const eligibility=ok(await renter.c.rpc('lease_renewal_details',{p_booking:booking}),'Renewal details')
   assert.equal(eligibility.can_request,true)
   assert.equal(eligibility.start_date,addDays(quote.end_date,1))
   const renewalEnd=addDays(anniversary(eligibility.start_date,1),-1)
   const renewalQuote=ok(await renter.c.rpc('fixed_term_lease_quote',{p_listing:listing,p_start:eligibility.start_date,p_end:renewalEnd}),'Renewal quote')
   const renewalArgs={p_booking:booking,p_request:randomUUID(),p_end:renewalEnd,p_quote:renewalQuote,p_message:'Synthetic adjoining term',p_answers:{}}
   const successor=ok(await renter.c.rpc('request_lease_renewal',renewalArgs),'Request renewal')
   assert.equal(ok(await renter.c.rpc('request_lease_renewal',renewalArgs),'Replay renewal'),successor)
   await automation?.renewalRequested(successor)
   ok(await owner.c.from('bookings').update({status:'accepted'}).eq('id',successor),'Accept successor')
   await automation?.renewalApproved(successor)
   const successorAgreement=randomUUID()
   assert.equal(ok(await owner.c.rpc('publish_secure_contract',{p_booking:successor,p_contract:successorAgreement,p_count:1,p_terms:'Separate synthetic renewal terms'}),'Publish successor agreement'),successorAgreement)
   for(const {c} of [owner,renter])ok(await c.rpc('accept_rental_agreement',{p_booking:successor,p_version_id:successorAgreement}),'Accept successor agreement')
   const successorFunds=ok(await renter.c.rpc('secure_transaction_reconciliation',{p_booking:successor}),'Successor ledger')
   assert.deepEqual([successorFunds.balanced,Number(successorFunds.funded_centavos),Number(successorFunds.released_centavos)],[true,0,0])
   assert.deepEqual(await readAgreement(),originalAgreement,'The predecessor agreement must remain intact')
   assert.deepEqual(ok(await renter.c.rpc('secure_transaction_reconciliation',{p_booking:booking}),'After renewal ledger'),beforeRenewal)
   console.log('PASS authorized adjoining successor, separate mutual agreement and unchanged original ledger')
  }
  console.log('PASS actual browser deposit checkout and reconciled initial funding')
 }
}catch(e){failed=true;console.error('LOCAL EDGE SMOKE FAILED at '+stage+': '+e.message)}
finally{
 try{await automation?.close()}catch(e){failed=true;console.error('LOCAL AUTOMATION CLEANUP FAILED: '+e.message)}
 for(const c of clients){try{await c.auth.signOut({scope:'local'})}catch{}}
 console.log('Synthetic fixture accounts/rental history are retained in the disposable local database only.')
}
if(failed)process.exitCode=1
else if(automationMode)console.log('LOCAL NOTIFICATIONS, AUTOMATION AND LEASE LIFECYCLE PASSED')
else console.log(browserMode?'LOCAL SELF-SERVICE EDGE AND BROWSER SMOKE PASSED':'LOCAL SELF-SERVICE EDGE SMOKE PASSED')
