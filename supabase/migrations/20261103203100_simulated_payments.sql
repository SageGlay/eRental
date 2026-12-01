-- Simulated payments only: records that a renter "paid" in the prototype. No real money, no card data.

-- Remember the deposit as it was when the request was made.
alter table public.bookings add column deposit numeric(12,2) not null default 0;

create or replace function public.snapshot_booking_deposit()
returns trigger language plpgsql set search_path = '' as $$
begin
  select coalesce(l.deposit, 0) into new.deposit from public.listings l where l.id = new.listing_id;
  return new;
end;
$$;
create trigger bookings_snapshot_deposit before insert on public.bookings
  for each row execute function public.snapshot_booking_deposit();

create table public.simulated_payments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id),
  payer_id uuid not null references public.profiles (id),
  kind text not null check (kind in ('rental', 'deposit')),
  amount numeric(12,2) not null check (amount >= 0),
  status text not null default 'simulated_paid' check (status in ('simulated_paid', 'simulated_refunded')),
  created_at timestamptz not null default now(),
  refunded_at timestamptz,
  unique (booking_id, kind)
);
create index simulated_payments_payer_idx on public.simulated_payments (payer_id);

alter table public.simulated_payments enable row level security;
revoke all on public.simulated_payments from anon, authenticated;
grant select on public.simulated_payments to authenticated;
create policy "renter and owner can read their booking payments" on public.simulated_payments
  for select to authenticated
  using (exists (select 1 from public.bookings b
    where b.id = booking_id and (b.renter_id = (select auth.uid()) or b.owner_id = (select auth.uid()))));

-- The only way to create a payment. The database works out the amounts, the app cannot choose them.
create or replace function public.simulate_payment(p_booking_id uuid)
returns setof public.simulated_payments
language plpgsql security definer set search_path = '' as $$
declare b record; days int; units numeric; rental numeric;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found or b.renter_id is distinct from (select auth.uid()) then
    raise exception 'Booking not found.';
  end if;
  if b.status <> 'accepted' then raise exception 'Only confirmed bookings can be paid.'; end if;
  if exists (select 1 from public.simulated_payments where booking_id = b.id and kind = 'rental') then
    raise exception 'This booking is already paid (simulated).';
  end if;
  days := b.end_date - b.start_date + 1;
  units := case b.price_period
    when 'hour' then days * 24
    when 'day' then days
    when 'week' then ceil(days / 7.0)
    when 'month' then ceil(days / 30.0)
    else ceil(days / 365.0) end;
  rental := b.price * units;
  return query insert into public.simulated_payments (booking_id, payer_id, kind, amount)
    values (b.id, b.renter_id, 'rental', rental) returning *;
  if b.deposit > 0 then
    return query insert into public.simulated_payments (booking_id, payer_id, kind, amount)
      values (b.id, b.renter_id, 'deposit', b.deposit) returning *;
  end if;
end;
$$;

-- If a paid booking is cancelled, its simulated payments are marked refunded.
create or replace function public.refund_cancelled_booking()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    update public.simulated_payments set status = 'simulated_refunded', refunded_at = now()
    where booking_id = new.id and status = 'simulated_paid';
  end if;
  return null;
end;
$$;
create trigger bookings_refund_on_cancel after update on public.bookings
  for each row execute function public.refund_cancelled_booking();

revoke execute on function public.snapshot_booking_deposit() from public, anon, authenticated;
revoke execute on function public.refund_cancelled_booking() from public, anon, authenticated;
revoke execute on function public.simulate_payment(uuid) from public, anon;
grant execute on function public.simulate_payment(uuid) to authenticated;
