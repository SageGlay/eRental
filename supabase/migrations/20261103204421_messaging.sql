-- Messaging: one conversation per (listing, renter), always between that renter and the listing's owner.
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null references public.listings (id),
  renter_id uuid not null references public.profiles (id),
  owner_id uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  unique (listing_id, renter_id),
  check (renter_id <> owner_id)
);
create index conversations_renter_idx on public.conversations (renter_id, last_message_at desc);
create index conversations_owner_idx on public.conversations (owner_id, last_message_at desc);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id),
  body text not null check (char_length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index messages_conversation_idx on public.messages (conversation_id, created_at);

-- The owner is taken from the listing, never from the app.
create or replace function public.prepare_conversation()
returns trigger language plpgsql set search_path = '' as $$
declare l record;
begin
  select owner_id, status, removed_by_admin into l from public.listings where id = new.listing_id;
  if not found or l.status = 'removed' or l.removed_by_admin then raise exception 'This listing is not available.'; end if;
  if l.owner_id = new.renter_id then raise exception 'You can''t message yourself about your own listing.'; end if;
  new.owner_id := l.owner_id;
  return new;
end;
$$;
create trigger conversations_prepare before insert on public.conversations
  for each row execute function public.prepare_conversation();

create or replace function public.touch_conversation()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  return null;
end;
$$;
create trigger messages_touch after insert on public.messages
  for each row execute function public.touch_conversation();

-- A message can only be marked as read once, and never un-read.
create or replace function public.guard_message_update()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.read_at is not null or new.read_at is null then raise exception 'Only unread messages can be marked as read.'; end if;
  return new;
end;
$$;
create trigger messages_guard_update before update on public.messages
  for each row execute function public.guard_message_update();

revoke execute on function public.prepare_conversation() from public, anon, authenticated;
revoke execute on function public.touch_conversation() from public, anon, authenticated;
revoke execute on function public.guard_message_update() from public, anon, authenticated;

alter table public.conversations enable row level security;
alter table public.messages enable row level security;
revoke all on public.conversations, public.messages from anon, authenticated;
grant select on public.conversations, public.messages to authenticated;
grant insert (listing_id, renter_id) on public.conversations to authenticated;
grant insert (conversation_id, sender_id, body) on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;

create policy "participants read their conversations" on public.conversations
  for select to authenticated
  using (renter_id = (select auth.uid()) or owner_id = (select auth.uid()));
create policy "renters start conversations" on public.conversations
  for insert to authenticated
  with check (renter_id = (select auth.uid()));

create policy "participants read messages" on public.messages
  for select to authenticated
  using (exists (select 1 from public.conversations c where c.id = conversation_id
    and (c.renter_id = (select auth.uid()) or c.owner_id = (select auth.uid()))));
create policy "participants send messages as themselves" on public.messages
  for insert to authenticated
  with check (sender_id = (select auth.uid()) and exists (select 1 from public.conversations c where c.id = conversation_id
    and (c.renter_id = (select auth.uid()) or c.owner_id = (select auth.uid()))));
create policy "recipient marks messages read" on public.messages
  for update to authenticated
  using (sender_id <> (select auth.uid()) and exists (select 1 from public.conversations c where c.id = conversation_id
    and (c.renter_id = (select auth.uid()) or c.owner_id = (select auth.uid()))))
  with check (sender_id <> (select auth.uid()));
