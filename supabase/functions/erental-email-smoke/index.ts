import {makeHandler} from './transport.mjs'
// Dedicated smoke token plus gateway JWT verification. No database access.
Deno.serve(makeHandler({testToken:Deno.env.get('ERENTAL_EMAIL_TEST_TOKEN'),apiKey:Deno.env.get('RESEND_API_KEY')}))
