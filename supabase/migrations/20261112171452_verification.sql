-- Optional manual verification: a user submits a document, an administrator reviews it by hand.
-- A "reviewed" badge is NOT a guarantee of the person, their listings, or any item or property.

alter table public.profiles
  add column verified_kind text check (verified_kind in ('identity', 'business')),
  add column verified_at timestamptz,
  add constraint profiles_verification_consistent check ((verified_kind is null) = (verified_at is null));

-- Changing the name, business name or account type removes a verified badge until it is reviewed again.
create or replace function public.clear_verification_on_change()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.verified_kind is not null and (
       new.display_name is distinct from old.display_name
    or new.business_name is distinct from old.business_name
    or new.account_type is distinct from old.account_type) then
    new.verified_kind := null;
    new.verified_at := null;
  end if;
  return new;
end;
$$;
create trigger profiles_clear_verification before update on public.profiles
  for each row execute function public.clear_verification_on_change();
revoke execute on function public.clear_verification_on_change() from public, anon, authenticated;

create table public.verification_submissions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('identity', 'business')),
  document_type text not null check (document_type in ('government_id', 'school_id', 'business_registration', 'other')),
  document_path text not null unique,
  details text check (char_length(btrim(details)) between 1 and 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text check (char_length(btrim(admin_note)) between 1 and 500),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'identity' and document_type in ('government_id', 'school_id', 'other'))
      or (kind = 'business' and document_type in ('business_registration', 'other'))),
  check (status = 'pending' or reviewed_at is not null)
);
create unique index verification_one_pending_per_user on public.verification_submissions (user_id) where status = 'pending';
create index verification_status_idx on public.verification_submissions (status, created_at desc);
create index verification_user_idx on public.verification_submissions (user_id, created_at desc);
create index verification_reviewer_idx on public.verification_submissions (reviewed_by);

create or replace function public.prepare_verification()
returns trigger language plpgsql set search_path = '' as $$
declare p record;
begin
  select account_type, business_name, verified_kind into p from public.profiles where id = new.user_id;
  if not found then raise exception 'Profile not found.'; end if;
  if p.verified_kind is not null then raise exception 'Your account is already verified.'; end if;
  if (new.kind = 'business') <> (p.account_type = 'business') then
    raise exception 'The submission type must match your account type (individual or rental business).';
  end if;
  if new.kind = 'business' and p.business_name is null then
    raise exception 'Add your business name to your profile first.';
  end if;
  if split_part(new.document_path, '/', 1) <> new.user_id::text then
    raise exception 'The document must be uploaded to your own folder.';
  end if;
  if (select count(*) from public.verification_submissions where user_id = new.user_id and created_at > now() - interval '1 day') >= 5 then
    raise exception 'You have sent several submissions today. Please try again tomorrow.';
  end if;
  new.status := 'pending';
  new.admin_note := null;
  new.reviewed_by := null;
  new.reviewed_at := null;
  return new;
end;
$$;
create trigger verification_prepare before insert on public.verification_submissions
  for each row execute function public.prepare_verification();

-- Admins approve or reject in one step. Rejecting needs a reason that the user will see.
create or replace function public.review_verification(p_submission_id uuid, p_action text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare uid uuid := (select auth.uid()); s record; note text := nullif(btrim(p_note), '');
begin
  if not (select public.is_admin()) then raise exception 'Admins only.'; end if;
  select * into s from public.verification_submissions where id = p_submission_id;
  if not found then raise exception 'Submission not found.'; end if;
  if s.status <> 'pending' then raise exception 'This submission has already been reviewed.'; end if;
  if p_action = 'approve' then
    update public.verification_submissions set status = 'approved', admin_note = note, reviewed_by = uid, reviewed_at = now() where id = s.id;
    update public.profiles set verified_kind = s.kind, verified_at = now() where id = s.user_id;
  elsif p_action = 'reject' then
    if note is null then raise exception 'Please give a reason for rejecting.'; end if;
    update public.verification_submissions set status = 'rejected', admin_note = note, reviewed_by = uid, reviewed_at = now() where id = s.id;
  else
    raise exception 'Unknown action.';
  end if;
end;
$$;

revoke execute on function public.prepare_verification() from public, anon, authenticated;
revoke execute on function public.review_verification(uuid, text, text) from public, anon;
grant execute on function public.review_verification(uuid, text, text) to authenticated;

alter table public.verification_submissions enable row level security;
revoke all on public.verification_submissions from anon, authenticated;
grant select on public.verification_submissions to authenticated;
grant insert (user_id, kind, document_type, document_path, details) on public.verification_submissions to authenticated;

create policy "people and admins read verification submissions" on public.verification_submissions
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "people submit for themselves" on public.verification_submissions
  for insert to authenticated
  with check (user_id = (select auth.uid()));

-- Private document storage: not public; upload only into your own folder; only you and admins can read.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('verification-documents', 'verification-documents', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy "verification documents: upload to own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'verification-documents' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "verification documents: owner or admin can read" on storage.objects
  for select to authenticated
  using (bucket_id = 'verification-documents'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())));
