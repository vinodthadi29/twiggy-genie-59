begin;

create table if not exists public.carts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','CHECKED_OUT','ABANDONED')),
  currency text not null default 'INR' check (currency = 'INR'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id)
);

alter table public.cart_items add column if not exists cart_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cart_items_cart_user_fk' AND conrelid = 'public.cart_items'::regclass) THEN
    ALTER TABLE public.cart_items ADD CONSTRAINT cart_items_cart_user_fk
      FOREIGN KEY (cart_id, user_id) REFERENCES public.carts(id, user_id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'cart_items_quantity_positive_check' AND conrelid = 'public.cart_items'::regclass) THEN
    ALTER TABLE public.cart_items ADD CONSTRAINT cart_items_quantity_positive_check CHECK (quantity BETWEEN 1 AND 99) NOT VALID;
  END IF;
END $$;
create index if not exists cart_items_cart_id_idx on public.cart_items(cart_id);

create table if not exists public.order_confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  cart_id uuid references public.carts(id) on delete set null,
  order_id uuid references public.orders(id) on delete set null,
  token_hash text not null unique,
  cart_snapshot jsonb not null,
  total_paise bigint not null check (total_paise >= 0),
  requires_large_order_confirmation boolean not null default false,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now(),
  check (expires_at > created_at)
);

create table if not exists public.order_status_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  status text not null check (status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  actor_id uuid references auth.users(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('system','user','assistant','tool')),
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (id, conversation_id, user_id)
);

create table if not exists public.tool_call_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  tool_name text not null check (length(tool_name) between 1 and 128),
  arguments jsonb not null default '{}'::jsonb,
  result jsonb,
  error_code text,
  succeeded boolean not null default false,
  duration_ms integer check (duration_ms is null or duration_ms >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  diet text check (diet is null or diet in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}',
  city text,
  budget_inr integer check (budget_inr is null or budget_inr >= 0),
  budget_paise bigint generated always as (budget_inr::bigint * 100) stored,
  updated_at timestamptz not null default now()
);

create table if not exists public.evaluation_results (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.evaluation_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  case_id text not null,
  passed boolean not null,
  checks jsonb not null default '{}'::jsonb,
  execution_ms integer check (execution_ms is null or execution_ms >= 0),
  created_at timestamptz not null default now(),
  unique (run_id, case_id)
);

create index if not exists order_confirmations_owner_expiry_idx on public.order_confirmations(user_id, expires_at);
create index if not exists order_status_events_order_time_idx on public.order_status_events(order_id, created_at);
create index if not exists messages_conversation_time_idx on public.messages(conversation_id, created_at);
create index if not exists messages_user_time_idx on public.messages(user_id, created_at);
create index if not exists tool_call_logs_user_time_idx on public.tool_call_logs(user_id, created_at desc);
create index if not exists tool_call_logs_conversation_idx on public.tool_call_logs(conversation_id, created_at);
create index if not exists evaluation_results_owner_idx on public.evaluation_results(user_id, created_at desc);

alter table public.carts enable row level security;
alter table public.order_confirmations enable row level security;
alter table public.order_status_events enable row level security;
alter table public.messages enable row level security;
alter table public.tool_call_logs enable row level security;
alter table public.user_preferences enable row level security;
alter table public.evaluation_results enable row level security;

revoke all on public.carts, public.order_confirmations, public.order_status_events, public.messages, public.tool_call_logs, public.user_preferences, public.evaluation_results from public, anon, authenticated;
grant select, insert, update, delete on public.carts, public.messages, public.user_preferences, public.evaluation_results to authenticated;
grant select on public.order_confirmations, public.order_status_events, public.tool_call_logs to authenticated;
grant all on public.carts, public.order_confirmations, public.order_status_events, public.messages, public.tool_call_logs, public.user_preferences, public.evaluation_results to service_role;

create policy carts_owner_all on public.carts for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy order_confirmations_owner_read on public.order_confirmations for select to authenticated using (auth.uid() = user_id);
create policy order_status_events_order_owner_read on public.order_status_events for select to authenticated using (
  exists (select 1 from public.orders o where o.id = order_id and o.user_id = auth.uid())
);
create policy messages_owner_read on public.messages for select to authenticated using (
  auth.uid() = user_id and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
);
create policy messages_owner_insert on public.messages for insert to authenticated with check (
  auth.uid() = user_id and role = 'user' and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
);
create policy messages_owner_update on public.messages for update to authenticated using (auth.uid() = user_id) with check (
  auth.uid() = user_id and role = 'user' and exists (select 1 from public.conversations c where c.id = conversation_id and c.user_id = auth.uid())
);
create policy messages_owner_delete on public.messages for delete to authenticated using (auth.uid() = user_id);
create policy tool_call_logs_owner_read on public.tool_call_logs for select to authenticated using (auth.uid() = user_id);
create policy user_preferences_owner_all on public.user_preferences for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy evaluation_results_owner_read on public.evaluation_results for select to authenticated using (
  auth.uid() = user_id and exists (select 1 from public.evaluation_runs r where r.id = run_id and r.user_id = auth.uid())
);
create policy evaluation_results_owner_insert on public.evaluation_results for insert to authenticated with check (
  auth.uid() = user_id and exists (select 1 from public.evaluation_runs r where r.id = run_id and r.user_id = auth.uid())
);
create policy evaluation_results_owner_update on public.evaluation_results for update to authenticated using (auth.uid() = user_id) with check (
  auth.uid() = user_id and exists (select 1 from public.evaluation_runs r where r.id = run_id and r.user_id = auth.uid())
);
create policy evaluation_results_owner_delete on public.evaluation_results for delete to authenticated using (auth.uid() = user_id);

-- A group is visible to its creator or a user with a persisted membership row.
create policy group_orders_verified_member_read on public.group_orders for select to authenticated using (
  exists (select 1 from public.group_members gm where gm.group_id = id and gm.user_id = auth.uid())
);
create policy group_members_self_read on public.group_members for select to authenticated using (user_id = auth.uid());

comment on table public.order_confirmations is 'Only a hash of the one-time confirmation capability is stored; never persist the raw token.';
comment on table public.tool_call_logs is 'Private per-user audit data. Do not store bearer tokens, credentials, or secrets in arguments or results.';
comment on table public.evaluation_results is 'Owner-scoped, check-only output; do not persist conversation transcripts or credentials.';

commit;
