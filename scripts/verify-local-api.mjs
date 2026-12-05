// Native API smoke: local disposable Supabase only. Read CLI status JSON on stdin.
// No credentials are printed or persisted. Never run against hosted Supabase.
import { createClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { readFileSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../', import.meta.url))
const origin = 'http://127.0.0.1:54321'
const bucket = 'verification-documents'
const users = [], clients = [], files = []
let admin, stage = 'local preflight', failed = false
const fail = message => { throw new Error(message) }
function docker(args) {
  const r = spawnSync('docker',args,{cwd:root,encoding:'utf8'})
  if (r.error || r.status !== 0) fail('Docker preflight failed')
  return r.stdout.trim()
}
function ok(result,label) {
  if (result.error) fail(label + ' failed (' + (result.error.code || result.error.statusCode || result.error.status || result.error.name || 'unknown') + ')')
  return result.data
}
function denied(result,label) {
  if (!result.error) fail(label + ' unexpectedly succeeded')
  const status = Number(result.error.statusCode ?? result.error.status)
  if (![400,401,403,404].includes(status) && !['42501','PGRST202'].includes(result.error.code)) {
    fail(label + ' failed for an unconfirmed reason (' + (result.error.code || result.error.name || 'unknown') + ')')
  }
}
// Local-only probe: avoid reusing a potentially stale HTTP connection after
// Docker Desktop networking changes. Never retry a mutating request here.
async function localFetch(input,init={}) {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url)
  if (url.origin !== origin) fail('Non-local API request refused')
  const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined))
  headers.set('Connection','close')
  const timeout = AbortSignal.timeout(20000)
  const caller = init.signal ?? (input instanceof Request ? input.signal : undefined)
  try {
    return await fetch(input,{...init,headers,redirect:'error',cache:'no-store',signal:caller ? AbortSignal.any([caller,timeout]) : timeout})
  } catch (error) {
    const detail = String(error.cause?.code ?? error.name ?? 'UNKNOWN')
    // Do not print URLs, headers, request bodies, credentials or raw SDK errors.
    console.error('Local HTTP transport failed: '+(init.method || 'GET')+' /'+url.pathname.split('/')[1]+' ('+(/^[A-Za-z0-9_]+$/.test(detail) ? detail : 'UNKNOWN')+')')
    throw error
  }
}
function client(key) {
  return createClient(origin,key,{
    auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},
    global:{fetch:localFetch}
  })
}
try {
  const config = readFileSync(join(root,'supabase/config.toml'),'utf8')
  const project = config.match(/^project_id\s*=\s*"(erental(?:-m10)?-rehearsal)"\s*$/m)?.[1]
  if (!project ||
      existsSync(join(root,'supabase/.temp/project-ref'))) fail('Use the unlinked dedicated rehearsal clone')
  if (process.env.DOCKER_HOST || process.env.DOCKER_CONTEXT) fail('Unset Docker host/context overrides')
  if (!/^(unix|npipe):\/\//.test(docker(['context','inspect','--format','{{.Endpoints.docker.Host}}']))) fail('Non-local Docker context refused')
  const kong = JSON.parse(docker(['inspect','--format','{{json .NetworkSettings.Ports}}','supabase_kong_'+project]))
  if (!Object.values(kong).flat().some(p=>p?.HostPort==='54321')) fail('Expected local rehearsal gateway on port 54321')
  const status = JSON.parse(readFileSync(0,'utf8').replace(/^\uFEFF/,''))
  if (status.API_URL !== origin && status.API_URL !== 'http://localhost:54321') fail('Unexpected API URL; refusing credentials')
  const publicKey = status.PUBLISHABLE_KEY || status.ANON_KEY
  const secretKey = status.SECRET_KEY || status.SERVICE_ROLE_KEY
  if (!publicKey || !secretKey || publicKey === secretKey) fail('Local CLI status lacks distinct public and admin keys')
  admin = client(secretKey)
  stage = 'Node HTTP health probe'
  for (let i=0;i<3;i++) {
    const health = await localFetch(origin+'/auth/v1/health')
    if (!health.ok) fail('Auth health probe returned HTTP '+health.status)
    await health.arrayBuffer()
  }
  console.log('PASS Node HTTP health probes')
  if (process.argv.length > 2) {
    const [, , flag, id, email] = process.argv
    if (process.argv.length !== 5 || flag !== '--cleanup-orphan' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '') ||
        !/^erental-(owner|other)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}@example\.com$/i.test(email || '')) fail('Invalid synthetic orphan cleanup request')
    stage = 'explicit synthetic orphan cleanup'
    const result = await admin.auth.admin.getUserById(id)
    if (Number(result.error?.status) === 404) {
      console.log('Synthetic account already absent')
      process.exit(0)
    }
    const user = ok(result,'Read synthetic account').user
    if (user.id !== id || user.email !== email ||
        user.user_metadata?.full_name !== 'Local '+email.split('-')[1]) fail('Account identity differs; refusing cleanup')
    ok(await admin.auth.admin.deleteUser(id),'Delete synthetic account')
    console.log('SYNTHETIC ORPHAN CLEANUP PASSED')
    process.exit(0)
  }
  const anon = client(publicKey)
  const run = randomUUID()
  console.log('Synthetic test run: '+run)
  stage = 'create confirmed synthetic users and sign in'
  for (const role of ['owner','other']) {
    const email = 'erental-' + role + '-' + run + '@example.com'
    const password = randomUUID() + 'aA1!'
    const created = ok(await admin.auth.admin.createUser({email,password,email_confirm:true,user_metadata:{full_name:'Local '+role}}),'Create test user')
    const id = created.user.id
    users.push(id)
    const c = client(publicKey)
    clients.push(c)
    const login = ok(await c.auth.signInWithPassword({email,password}),'Password sign-in')
    assert.equal(login.user.id,id)
    assert.ok(login.session?.access_token)
    const profile = ok(await c.from('profiles').select('id,display_name').eq('id',id).single(),'Profile trigger and API read')
    assert.equal(profile.id,id)
    assert.equal(ok(await c.rpc('is_admin'),'Admin membership check'),false)
    assert.equal(ok(await c.rpc('my_marketplace_restriction'),'Restriction check'),false)
  }
  const [owner,other] = clients
  const [ownerId,otherId] = users
  console.log('PASS native password Auth, profile creation and ordinary role scope')
  stage = 'notification preference RLS and RPC'
  const pref = ok(await owner.rpc('save_notification_preferences',{p_email:1,p_revision:0}),'Save own preferences')
  assert.equal(pref.email_mask,1); assert.equal(pref.revision,1)
  const mine = ok(await owner.from('notification_preferences').select('user_id,email_mask,revision').eq('user_id',ownerId).single(),'Own preference read')
  assert.equal(mine.email_mask,1)
  const foreign = ok(await other.from('notification_preferences').select('user_id').eq('user_id',ownerId),'Foreign preference query')
  assert.equal(foreign.length,0)
  denied(await anon.from('notification_preferences').select('user_id').eq('user_id',ownerId),'Anonymous preference read')
  const stale = await owner.rpc('save_notification_preferences',{p_email:2,p_revision:0})
  assert.equal(stale.error?.code,'40001','Stale preference revision must be rejected')
  console.log('PASS real PostgREST account isolation and preference revision check')
  stage = 'private Storage access'
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=','base64')
  const path = ownerId + '/rehearsal-' + run + '.png'
  const foreignPath = otherId + '/foreign-' + run + '.png'
  // Register cleanup candidates before any upload; uncertain responses are reconciled by deletion.
  files.push(path,foreignPath)
  ok(await owner.storage.from(bucket).upload(path,image,{contentType:'image/png',upsert:false}),'Own private upload')
  const blob = ok(await owner.storage.from(bucket).download(path),'Own private read')
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),image)
  denied(await other.storage.from(bucket).download(path),'Foreign private download')
  denied(await other.storage.from(bucket).createSignedUrl(path,60),'Foreign signed URL')
  denied(await anon.storage.from(bucket).download(path),'Anonymous private download')
  denied(await owner.storage.from(bucket).upload(foreignPath,image,{contentType:'image/png',upsert:false}),'Cross-account folder upload')
  // Deny access through the public-object route as well.
  const publicResponse = await localFetch(origin+'/storage/v1/object/public/'+bucket+'/'+path)
  assert.ok([400,401,403,404].includes(publicResponse.status),'Private object reachable through public URL or service unavailable')
  console.log('PASS native private Storage owner access and foreign/anonymous denial')
} catch (error) {
  // Error messages emitted by remote SDKs may contain input data; avoid logging raw objects.
  console.error('LOCAL API SMOKE FAILED at: '+stage+'; '+(error instanceof SyntaxError ? 'Invalid CLI JSON output' : error.message))
  failed = true
} finally {
  if (admin) {
    if (files.length) {
      try { ok(await admin.storage.from(bucket).remove(files),'Synthetic file cleanup') }
      catch { failed=true; console.error('Synthetic file cleanup failed; preserve local state for investigation') }
    }
    for (const c of clients) {
      try { ok(await c.auth.signOut({scope:'local'}),'Test session sign-out') }
      catch { failed=true; console.error('Synthetic session cleanup failed') }
    }
    for (const id of users) {
      try { ok(await admin.auth.admin.deleteUser(id),'Synthetic user cleanup') }
      catch { failed=true; console.error('Synthetic account cleanup failed') }
    }
  }
}
if (failed) process.exitCode=1
else console.log('LOCAL NATIVE AUTH / POSTGREST / STORAGE SMOKE PASSED (synthetic fixtures cleaned)')
