-- Ratings and reviews: a renter can review a rental once, after the owner has marked the booking completed.
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references public.bookings (id),
  listing_id uuid not null references public.listings (id),
  reviewer_id uuid not null references public.profiles (id),
  owner_id uuid not null references public.profiles (id),
  rating smallint not null check (rating between 1 and 5),
  comment text check (char_length(btrim(comment)) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index reviews_listing_idx on public.reviews (listing_id, created_at desc);
create index reviews_owner_idx on public.reviews (owner_id);
create index reviews_reviewer_idx on public.reviews (reviewer_id);

-- The listing and the owner come from the booking, never from the app.
create or replace function public.prepare_review()
returns trigger language plpgsql security definer set search_path = '' as $$
declare b record;
begin
  select renter_id, owner_id, listing_id, status into b from public.bookings where id = new.booking_id;
  if not found or b.renter_id is distinct from new.reviewer_id then
    raise exception 'You can only review your own rentals.';
  end if;
  if b.status <> 'completed' then
    raise exception 'You can review a rental once the owner has marked it as completed.';
  end if;
  new.listing_id := b.listing_id;
  new.owner_id := b.owner_id;
  return new;
end;
$$;
create trigger reviews_prepare before insert on public.reviews for each row execute function public.prepare_review();
revoke execute on function public.prepare_review() from public, anon, authenticated;

alter table public.reviews enable row level security;
revoke all on public.reviews from anon, authenticated;
grant select on public.reviews to anon, authenticated;
grant insert (booking_id, reviewer_id, rating, comment) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;

create policy "reviews are public" on public.reviews for select to anon, authenticated using (true);
create policy "renters review their own rentals" on public.reviews
  for insert to authenticated with check (reviewer_id = (select auth.uid()));
create policy "admins remove reviews" on public.reviews
  for delete to authenticated using ((select public.is_admin()));
