import { createClient } from 'npm:@supabase/supabase-js@2.118.0'
import { createEmailHandler } from './worker.mjs'

const url = Deno.env.get('SUPABASE_URL')
const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
const client = url && key ? createClient(url, key, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
}) : null

Deno.serve(createEmailHandler({
  mode: Deno.env.get('ERENTAL_EMAIL_DELIVERY_MODE'),
  token: Deno.env.get('ERENTAL_EMAIL_WORKER_TOKEN'),
  apiKey: Deno.env.get('RESEND_API_KEY'),
  fromAddress: Deno.env.get('ERENTAL_EMAIL_FROM_ADDRESS'),
  siteOrigin: Deno.env.get('ERENTAL_EMAIL_SITE_ORIGIN'),
  providerTestApproved: Deno.env.get('ERENTAL_EMAIL_PROVIDER_TEST_APPROVED'),
  realApproved: Deno.env.get('ERENTAL_EMAIL_REAL_APPROVED'),
  rpc: client ? async (name: string, args: Record<string, unknown>) => {
    const { data, error } = await client.rpc(name, args)
    if (error) throw Error('Email worker operation unavailable')
    return data
  } : undefined,
}))
