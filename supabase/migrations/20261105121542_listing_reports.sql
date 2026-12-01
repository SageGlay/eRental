-- Reporting suspicious or inappropriate listings, reviewed by admins.
create table public.listing_reports (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id),
  reporter_id uuid not null references public.profiles (id),
  reason text not null check (reason in ('misleading', 'scam', 'inappropriate', 'prohibited', 'other')),
  details text check (char_length(btrim(details)) between 1 and 1000),
  status text not null default 'open' check (status in ('open', 'dismissed', 'actioned')),
  admin_note text check (char_length(btrim(admin_note)) between 1 and 500),
  resolved_by uuid references public.profiles (id),
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  check (reason <> 'other' or details is not null)
);
-- One open report per person per listing.
create unique index listing_reports_one_open_per_reporter on public.listing_reports (listing_id, reporter_id) where status = 'open';
create index listing_reports_status_idx on public.listing_reports (status, created_at desc);
create index listing_reports_listing_idx on public.listing_reports (listing_id);
create index listing_reports_reporter_idx on public.listing_reports (reporter_id, created_at desc);

create or replace function public.prepare_report()
returns trigger language plpgsql set search_path = '' as $$
declare l record;
begin
  select owner_id, status into l from public.listings where id = new.listing_id;
  if not found or l.status = 'removed' then raise exception 'This listing is not available.'; end if;
  if l.owner_id = new.reporter_id then raise exception 'You can''t report your own listing.'; end if;
  if (select count(*) from public.listing_reports where reporter_id = new.reporter_id and created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have sent many reports today. Please try again tomorrow.';
  end if;
  new.status := 'open';
  new.admin_note := null;
  new.resolved_by := null;
  new.resolved_at := null;
  return new;
end;
$$;
create trigger listing_reports_prepare before insert on public.listing_reports for each row execute function public.prepare_report();

-- Admins resolve a report in one step: dismiss it, or remove the listing (which also closes other open reports on it).
create or replace function public.resolve_report(p_report_id uuid, p_action text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); r record; note text := nullif(btrim(p_note), '');
begin
  if not (select public.is_admin()) then raise exception 'Admins only.'; end if;
  select * into r from public.listing_reports where id = p_report_id;
  if not found then raise exception 'Report not found.'; end if;
  if r.status <> 'open' then raise exception 'This report has already been resolved.'; end if;
  if p_action = 'dismiss' then
    update public.listing_reports set status = 'dismissed', admin_note = note, resolved_by = uid, resolved_at = now() where id = r.id;
  elsif p_action = 'remove_listing' then
    update public.listings set status = 'removed', removed_by_admin = true where id = r.listing_id;
    update public.listing_reports set status = 'actioned', admin_note = note, resolved_by = uid, resolved_at = now()
      where listing_id = r.listing_id and status = 'open';
  else
    raise exception 'Unknown action.';
  end if;
end;
$$;

revoke execute on function public.prepare_report() from public, anon, authenticated;
revoke execute on function public.resolve_report(uuid, text, text) from public, anon;
grant execute on function public.resolve_report(uuid, text, text) to authenticated;

alter table public.listing_reports enable row level security;
revoke all on public.listing_reports from anon, authenticated;
grant select on public.listing_reports to authenticated;
grant insert (listing_id, reporter_id, reason, details) on public.listing_reports to authenticated;

create policy "reporters and admins read reports" on public.listing_reports
  for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_admin()));
create policy "people report as themselves" on public.listing_reports
  for insert to authenticated
  with check (reporter_id = (select auth.uid()));
