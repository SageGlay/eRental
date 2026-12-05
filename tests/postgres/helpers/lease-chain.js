import { readdirSync } from 'node:fs'
import { read } from './disposable-database.js'

// Local PostgreSQL adapters for Supabase-provided schemas. Application
// functions, RLS, triggers and financial tables come from tracked migrations.
const bootstrap = `
  CREATE ROLE anon NOLOGIN;
  CREATE ROLE authenticated NOLOGIN;
  CREATE ROLE service_role NOLOGIN BYPASSRLS;
  ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO service_role;
  CREATE SCHEMA auth;
  CREATE SCHEMA storage;
  CREATE SCHEMA extensions;
  CREATE EXTENSION pgcrypto WITH SCHEMA extensions;
  CREATE TABLE auth.users (id uuid PRIMARY KEY, raw_user_meta_data jsonb, email text, email_confirmed_at timestamptz);
  CREATE TABLE auth.sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users (id), not_after timestamptz);
  CREATE TABLE storage.buckets (id text PRIMARY KEY, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text NOT NULL, name text NOT NULL, metadata jsonb, owner_id text, created_at timestamptz NOT NULL DEFAULT now());
  ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
  ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
  CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
    $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS
    $$ SELECT (string_to_array(name, '/'))[1:cardinality(string_to_array(name, '/')) - 1] $$;
  GRANT USAGE ON SCHEMA auth, storage, extensions TO anon, authenticated, service_role;
  CREATE PUBLICATION supabase_realtime;
`

export async function applyLeaseChain(query, through) {
  await query(bootstrap)
  const migrations = readdirSync(new URL('../../../supabase/migrations', import.meta.url))
    .filter(name => /^\d{14}_.+\.sql$/.test(name) && (through === undefined || name <= through)).sort()
  for (const name of migrations) {
    const sql = read(`supabase/migrations/${name}`)
    await query('SET search_path = public, extensions;\n' + sql)
  }
}
