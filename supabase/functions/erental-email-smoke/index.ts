import {makeHandler} from './transport.mjs'
// Service-role only; keep gateway JWT verification enabled. No database access.
Deno.serve(makeHandler({serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),apiKey:Deno.env.get('RESEND_API_KEY')}))
