-- Metadata-only review for an isolated staging clone. No application rows read.
-- This is evidence for review, NOT a pass/fail security certification.
begin transaction read only;
set local statement_timeout = '30s';
set local lock_timeout = '2s';

-- Exposed public relations and effective RLS flags.
select n.nspname as schema_name, c.relname as relation_name, c.relkind,
       c.relrowsecurity as rls_enabled, c.relforcerowsecurity as rls_forced,
       c.reloptions as relation_options
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public','storage') and c.relkind in ('r','p','v','m')
order by 1,2;

-- Table privileges are independent of row policies.
select table_schema, table_name, grantee, privilege_type
from information_schema.table_privileges
where table_schema in ('public','storage')
  and grantee in ('PUBLIC','anon','authenticated')
order by 1,2,3,4;

select schemaname, tablename, policyname, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public','storage')
order by 1,2,3;

-- Definer routines need explicit authorization, fixed search_path and narrow grants.
-- These columns describe effective EXECUTE privileges, including inherited grants.
select n.nspname as schema_name, p.proname as routine_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer, p.proconfig as routine_settings,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.prosecdef
order by 1,2,3;

-- Existing index shapes and validity; no automatic index recommendations.
select schemaname, tablename, indexname, indexdef
from pg_indexes
where schemaname in ('public','storage')
order by 1,2,3;

select n.nspname as schema_name, c.relname as table_name,
       idx.relname as index_name, i.indisvalid, i.indisready
from pg_index i join pg_class c on c.oid=i.indrelid
join pg_class idx on idx.oid=i.indexrelid
join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and (not i.indisvalid or not i.indisready)
order by 1,2,3;

-- Foreign keys are review candidates; check actual query plans before adding indexes.
select n.nspname as schema_name, c.relname as table_name, k.conname,
       pg_get_constraintdef(k.oid) as constraint_definition
from pg_constraint k join pg_class c on c.oid=k.conrelid
join pg_namespace n on n.oid=c.relnamespace
where n.nspname='public' and k.contype='f'
order by 1,2,3;

rollback;
