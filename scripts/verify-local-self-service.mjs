// Native Auth/Edge/PostgREST test: only the dedicated local rehearsal stack.
// Synthetic rental records remain for inspection (immutable financial history).
import assert from 'node:assert/strict'
import {createClient} from '@supabase/supabase-js'
import {randomUUID} from 'node:crypto'
import {existsSync,readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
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
function docker(args,input){
 const r=spawnSync('docker',args,{cwd:root,input,encoding:'utf8',timeout:30000})
 if(r.error||r.status!==0)throw Error('Local Docker/SQL check failed')
 return r.stdout.trim()
}
function sql(input){return docker(['exec','-i','supabase_db_erental-rehearsal','psql','-X','-qAt','-v','ON_ERROR_STOP=1','-U','postgres','-d','postgres'],input)}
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
 if(options.some(option=>!['--browser','--lease'].includes(option))||new Set(options).size!==options.length)throw Error('Usage: node scripts/verify-local-self-service.mjs [--browser] [--lease]')
 if(!/^project_id\s*=\s*"erental-rehearsal"\s*$/m.test(readFileSync(join(root,'supabase/config.toml'),'utf8'))||existsSync(join(root,'supabase/.temp/project-ref')))throw Error('Use only the dedicated unlinked rehearsal clone')
 if(process.env.DOCKER_HOST||process.env.DOCKER_CONTEXT||!/^(unix|npipe):\/\//.test(docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])))throw Error('Non-local Docker context refused')
 const ports=JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Ports}}','supabase_kong_erental-rehearsal']))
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
 for(const role of ['owner','renter','other']){
  const email='erental-checkout-'+role+'-'+run+'@example.com',password=randomUUID()+'aA1!'
  const user=ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:'Checkout test '+role}}),'Create synthetic account').user
  assert.match(user.id,/^[0-9a-f-]{36}$/i)
  const c=client(publicKey);clients.push(c)
  const session=ok(await c.auth.signInWithPassword({email,password}),'Sign in').session
  accounts.push({id:user.id,c,token:session.access_token,email,password})
 }
 const [owner,renter,other]=accounts
 sql("UPDATE public.profiles SET verified_kind='identity',verified_at=now() WHERE id IN ('"+owner.id+"','"+renter.id+"');")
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
 const date=days=>new Date(Date.parse(today+'T00:00:00Z')+days*86400000).toISOString().slice(0,10)
 let booking,quote
 if(leaseMode){
  const [start,end]=sql("SELECT (date_trunc('month',now() AT TIME ZONE 'Asia/Manila')+interval '1 month')::date,(date_trunc('month',now() AT TIME ZONE 'Asia/Manila')+interval '7 months')::date-1;").split('|')
  quote=ok(await renter.c.rpc('fixed_term_lease_quote',{p_listing:listing,p_start:start,p_end:end}),'Lease quote')
  assert.deepEqual([quote.rental_centavos,quote.deposit_centavos,quote.total_centavos,quote.initial_centavos],[3000000,500000,3500000,1000000])
  assert.equal(quote.schedule.length,6)
  const [year,month]=start.split('-').map(Number)
  for(const [index,period] of quote.schedule.entries()){
   const due=new Date(Date.UTC(year,month-1+index,1)).toISOString().slice(0,10)
   const through=new Date(Date.UTC(year,month+index,0)).toISOString().slice(0,10)
   assert.deepEqual([period.start_date,period.end_date,period.due_date,period.amount_centavos,period.prorated],[due,through,due,500000,false])
  }
  booking=ok(await renter.c.rpc('request_fixed_term_lease',{p_listing:listing,p_start:start,p_end:end,p_quote:quote,p_message:'Synthetic local lease',p_answers:{}}),'Lease application')
 }else{
  booking=ok(await renter.c.from('bookings').insert({listing_id:listing,renter_id:renter.id,start_date:date(3),end_date:date(4),message:'Synthetic local test'}).select('id').single(),'Booking').id
 }
 console.log('Synthetic rental ID: '+booking)
 ok(await owner.c.from('bookings').update({status:'accepted'}).eq('id',booking),'Accept booking')
 assert.equal(ok(await owner.c.rpc('publish_secure_contract',{p_booking:booking,p_contract:agreement,p_count:quote?.schedule.length??1,p_terms:'Synthetic rental; no real money.'}),'Publish agreement'),agreement)
 for(const {c} of [owner,renter])ok(await c.rpc('accept_rental_agreement',{p_booking:booking,p_version_id:agreement}),'Accept agreement')
 const obligation=ok(await renter.c.from('secure_payment_obligations').select('id,amount_centavos').eq('booking_id',booking).eq('kind','rental').eq('installment_no',1).single(),'Rental obligation')
 const initialRent=leaseMode ? 500000 : 40000
 assert.equal(Number(obligation.amount_centavos),initialRent)
 if(leaseMode){
  const persisted=ok(await renter.c.from('rental_agreements').select('secure_contract').eq('booking_id',booking).single(),'Lease agreement')
  assert.deepEqual(persisted.secure_contract.lease_billing,quote)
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
  if(leaseMode){
   const scope={p_role:'owner',p_from:quote.start_date,p_to:quote.end_date,p_view:'schedule',p_page:0,p_export:false,p_listing:listing}
   const report=ok(await owner.c.rpc('secure_finance_records',scope),'Listing payments')
   assert.equal(report.listing_id,listing)
   assert.equal(report.balanced,true)
   assert.equal(report.rows.length,7)
   assert.equal(report.rows.filter(row=>row.state==='held').reduce((sum,row)=>sum+Number(row.amount_centavos),0),1000000)
   assert.ok((await other.c.rpc('secure_finance_records',scope)).error,'An outsider cannot read this listing payment report')
   console.log('PASS owner-scoped lease schedule and exact ₱10,000 held after browser payment')
  }
  console.log('PASS actual browser deposit checkout and reconciled initial funding')
 }
}catch(e){failed=true;console.error('LOCAL EDGE SMOKE FAILED at '+stage+': '+e.message)}
finally{
 for(const c of clients){try{await c.auth.signOut({scope:'local'})}catch{}}
 console.log('Synthetic fixture accounts/rental history are retained in the disposable local database only.')
}
if(failed)process.exitCode=1
else console.log(browserMode?'LOCAL SELF-SERVICE EDGE AND BROWSER SMOKE PASSED':'LOCAL SELF-SERVICE EDGE SMOKE PASSED')
