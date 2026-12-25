begin;

-- Taste Memory consent/clear state. Learning itself is derived at read time
-- from completed (DELIVERED) orders; this table stores only the person's
-- enable/disable choice and the point from which memory was cleared.
create table if not exists public.taste_memory_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default true,
  cleared_before timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.taste_memory_settings enable row level security;
revoke all on public.taste_memory_settings from public, anon, authenticated;
grant select, insert, update on public.taste_memory_settings to authenticated;
grant all on public.taste_memory_settings to service_role;

drop policy if exists taste_memory_settings_owner_all on public.taste_memory_settings;
create policy taste_memory_settings_owner_all on public.taste_memory_settings
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Favourites are a real private per-user list of catalog dishes.
create table if not exists public.favorites (
  user_id uuid not null references auth.users(id) on delete cascade,
  dish_id uuid not null references public.dishes(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, dish_id)
);

create index if not exists favorites_user_created_idx on public.favorites(user_id, created_at desc);

alter table public.favorites enable row level security;
revoke all on public.favorites from public, anon, authenticated;
grant select, insert, delete on public.favorites to authenticated;
grant all on public.favorites to service_role;

drop policy if exists favorites_owner_select on public.favorites;
create policy favorites_owner_select on public.favorites for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists favorites_owner_insert on public.favorites;
create policy favorites_owner_insert on public.favorites for insert to authenticated
  with check (
    auth.uid() = user_id
    and exists (select 1 from public.dishes d where d.id = dish_id and d.is_published = true)
  );
drop policy if exists favorites_owner_delete on public.favorites;
create policy favorites_owner_delete on public.favorites for delete to authenticated
  using (auth.uid() = user_id);

-- Taste memory reads completed orders per user; this covering index keeps the
-- per-request aggregation bounded.
create index if not exists orders_user_status_created_idx on public.orders(user_id, status, created_at desc);

commit;
