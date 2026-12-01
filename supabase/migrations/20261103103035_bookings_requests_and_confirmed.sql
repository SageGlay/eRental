-- Rental requests and confirmed bookings live in ONE table: a request is a booking whose status is 'pending'.
create extension if not exists btree_gist with schema extensions;

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id),
  renter_id uuid not null references public.profiles (id),
  owner_id uuid not null references public.profiles (id),
  start_date date not null,
  end_date date not null,
  stay daterange generated always as (daterange(start_date, end_date, '[]')) stored,
  message text check (char_length(message) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'cancelled', 'completed')),
  owner_response text check (char_length(owner_response) <= 500),
  price numeric(12,2) not null,
  price_period text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date),
  check (renter_id <> owner_id),
  -- Two accepted bookings for the same listing can never overlap. This is the final safety net.
  constraint bookings_no_overlap exclude using gist (listing_id with =, stay with &&) where (status = 'accepted')
);

create unique index bookings_one_pending_per_renter on public.bookings (listing_id, renter_id) where status = 'pending';
create index bookings_renter_idx on public.bookings (renter_id, created_at desc);
create index bookings_owner_idx on public.bookings (owner_id, status, created_at desc);
create index bookings_listing_idx on public.bookings (listing_id);

-- Fill in and check a new request. The renter cannot choose the owner, price or status.
create or replace function public.prepare_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
declare l record;
begin
  select owner_id, status, removed_by_admin, price, price_period into l from public.listings where id = new.listing_id;
  if not found or l.status <> 'available' or l.removed_by_admin then
    raise exception 'This listing is not available for rent.';
  end if;
  if l.owner_id = new.renter_id then raise exception 'You can''t request your own listing.'; end if;
  if new.start_date < current_date then raise exception 'The start date can''t be in the past.'; end if;
  if new.end_date < new.start_date then raise exception 'The end date can''t be before the start date.'; end if;
  if new.end_date - new.start_date > 365 then raise exception 'A rental can''t be longer than 365 days.'; end if;
  if exists (select 1 from public.bookings b where b.listing_id = new.listing_id and b.status = 'accepted'
             and b.stay && daterange(new.start_date, new.end_date, '[]')) then
    raise exception 'Those dates are already booked.';
  end if;
  new.owner_id := l.owner_id;
  new.price := l.price;
  new.price_period := l.price_period;
  new.status := 'pending';
  new.owner_response := null;
  return new;
end;
$$;
create trigger bookings_prepare before insert on public.bookings for each row execute function public.prepare_booking();

-- Only the status can change, and only along allowed paths, by the right person.
create or replace function public.guard_booking_update()
returns trigger language plpgsql set search_path = '' as $$
declare
  uid uuid := (select auth.uid());
  is_renter boolean := (select auth.uid()) = old.renter_id;
  is_owner boolean := (select auth.uid()) = old.owner_id;
begin
  if current_user not in ('anon', 'authenticated') then return new; end if;  -- server-side maintenance only
  if (new.listing_id, new.renter_id, new.owner_id, new.start_date, new.end_date, new.message, new.price, new.price_period, new.created_at)
     is distinct from
     (old.listing_id, old.renter_id, old.owner_id, old.start_date, old.end_date, old.message, old.price, old.price_period, old.created_at) then
    raise exception 'Only the status can be changed.';
  end if;
  if new.status = old.status then
    if new.owner_response is distinct from old.owner_response then raise exception 'Only the status can be changed.'; end if;
    return new;
  end if;
  if new.owner_response is distinct from old.owner_response and not is_owner then
    raise exception 'Only the owner can add a response.';
  end if;
  if not (
    (old.status = 'pending'  and new.status = 'cancelled' and is_renter) or
    (old.status = 'pending'  and new.status in ('accepted', 'rejected') and is_owner) or
    (old.status = 'accepted' and new.status = 'cancelled' and (is_renter or is_owner) and old.start_date > current_date) or
    (old.status = 'accepted' and new.status = 'completed' and is_owner and old.end_date <= current_date)
  ) then
    raise exception 'That change isn''t allowed.';
  end if;
  return new;
end;
$$;
create trigger bookings_guard_update before update on public.bookings for each row execute function public.guard_booking_update();
create trigger bookings_updated_at before update on public.bookings for each row execute function public.set_updated_at();

-- When a request is accepted, other pending requests for overlapping dates are declined automatically.
create or replace function public.decline_overlapping_requests()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'accepted' and old.status <> 'accepted' then
    update public.bookings set status = 'rejected', owner_response = 'Dates no longer available'
    where listing_id = new.listing_id and status = 'pending' and id <> new.id and stay && new.stay;
  end if;
  return null;
end;
$$;
create trigger bookings_decline_overlaps after update on public.bookings for each row execute function public.decline_overlapping_requests();

-- Booked dates of a listing, without revealing who booked them.
create or replace function public.listing_booked_ranges(p_listing_id uuid)
returns table (start_date date, end_date date)
language sql stable security definer set search_path = '' as $$
  select b.start_date, b.end_date from public.bookings b
  where b.listing_id = p_listing_id and b.status = 'accepted' and b.end_date >= current_date
  order by b.start_date
$$;

revoke execute on function public.prepare_booking() from public, anon, authenticated;
revoke execute on function public.guard_booking_update() from public, anon, authenticated;
revoke execute on function public.decline_overlapping_requests() from public, anon, authenticated;
revoke execute on function public.listing_booked_ranges(uuid) from public;
grant execute on function public.listing_booked_ranges(uuid) to anon, authenticated;

alter table public.bookings enable row level security;
revoke all on public.bookings from anon, authenticated;
grant select on public.bookings to authenticated;
grant insert (listing_id, renter_id, start_date, end_date, message) on public.bookings to authenticated;
grant update (status, owner_response) on public.bookings to authenticated;

create policy "renter and owner can read their bookings" on public.bookings
  for select to authenticated
  using (renter_id = (select auth.uid()) or owner_id = (select auth.uid()));
create policy "renters create their own requests" on public.bookings
  for insert to authenticated
  with check (renter_id = (select auth.uid()));
create policy "renter and owner can update their bookings" on public.bookings
  for update to authenticated
  using (renter_id = (select auth.uid()) or owner_id = (select auth.uid()))
  with check (renter_id = (select auth.uid()) or owner_id = (select auth.uid()));
