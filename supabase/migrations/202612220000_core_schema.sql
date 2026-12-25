begin;

-- Core tables are declared here for a clean database. CREATE IF NOT EXISTS
-- preserves the previously provisioned Twiggy schema when this migration is
-- applied to an existing project.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  address text,
  city text,
  dietary_preference text check (dietary_preference is null or dietary_preference in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}',
  budget_inr integer check (budget_inr is null or budget_inr >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.restaurants (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  city text not null,
  cuisine text not null,
  description text not null default '',
  address text,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  rating numeric check (rating is null or rating between 0 and 5),
  open_hours text,
  is_open boolean not null default false,
  is_published boolean not null default false,
  price_band smallint not null default 1 check (price_band between 1 and 4),
  created_at timestamptz not null default now()
);

create table if not exists public.dishes (
  id uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants(id) on delete cascade,
  name text not null,
  description text not null default '',
  veg_type text not null check (veg_type in ('veg','egg','nonveg')),
  jain_friendly boolean not null default false,
  spice_level smallint not null default 0 check (spice_level between 0 and 5),
  allergens text[] not null default '{}',
  price_inr integer not null check (price_inr >= 0),
  prep_minutes smallint not null check (prep_minutes > 0),
  is_available boolean not null default false,
  is_published boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null default 'New conversation',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('system','user','assistant','tool')),
  content text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.cart_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  dish_id uuid not null references public.dishes(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, dish_id)
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  restaurant_id uuid not null references public.restaurants(id) on delete restrict,
  status text not null default 'PLACED' check (status in ('PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED')),
  subtotal_inr integer not null check (subtotal_inr >= 0),
  delivery_fee_inr integer not null default 0 check (delivery_fee_inr >= 0),
  total_inr integer not null check (total_inr >= 0),
  delivery_address text not null,
  provider_reference text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  dish_id uuid references public.dishes(id) on delete set null,
  dish_name text not null,
  quantity integer not null check (quantity between 1 and 99),
  unit_price_inr integer not null check (unit_price_inr >= 0),
  line_total_inr integer not null check (line_total_inr >= 0)
);

create table if not exists public.group_orders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  status text not null default 'OPEN' check (status in ('OPEN','LOCKED','PLACED','CANCELLED')),
  invite_code_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.group_members (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (group_id, user_id)
);

create table if not exists public.evaluation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  dataset_version text not null,
  case_count integer not null check (case_count >= 0),
  passed_count integer not null check (passed_count between 0 and case_count),
  started_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists conversations_user_updated_idx on public.conversations(user_id, updated_at desc);
create index if not exists chat_messages_conversation_time_idx on public.chat_messages(conversation_id, created_at);
create index if not exists cart_items_user_idx on public.cart_items(user_id);
create index if not exists orders_user_time_idx on public.orders(user_id, created_at desc);
create index if not exists order_items_order_idx on public.order_items(order_id);
create index if not exists group_members_user_group_idx on public.group_members(user_id, group_id);
create index if not exists group_orders_owner_idx on public.group_orders(owner_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.restaurants enable row level security;
alter table public.dishes enable row level security;
alter table public.conversations enable row level security;
alter table public.chat_messages enable row level security;
alter table public.cart_items enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.group_orders enable row level security;
alter table public.group_members enable row level security;
alter table public.evaluation_runs enable row level security;

revoke all on public.profiles, public.restaurants, public.dishes, public.conversations, public.chat_messages, public.cart_items, public.orders, public.order_items, public.group_orders, public.group_members, public.evaluation_runs from public, anon, authenticated;
grant select, insert, update, delete on public.profiles, public.conversations, public.chat_messages, public.cart_items, public.group_orders, public.group_members, public.evaluation_runs to authenticated;
grant select on public.restaurants, public.dishes to anon, authenticated;
grant select on public.orders, public.order_items to authenticated;
grant all on public.profiles, public.restaurants, public.dishes, public.conversations, public.chat_messages, public.cart_items, public.orders, public.order_items, public.group_orders, public.group_members, public.evaluation_runs to service_role;

DROP POLICY IF EXISTS profiles_select_own ON public.profiles;
DROP POLICY IF EXISTS profiles_insert_own ON public.profiles;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_select_own ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY profiles_insert_own ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS restaurants_public_read ON public.restaurants;
CREATE POLICY restaurants_public_read ON public.restaurants FOR SELECT TO anon, authenticated USING (is_published = true);
DROP POLICY IF EXISTS dishes_public_read ON public.dishes;
CREATE POLICY dishes_public_read ON public.dishes FOR SELECT TO anon, authenticated USING (
  is_published = true AND is_available = true AND EXISTS (
    SELECT 1 FROM public.restaurants r WHERE r.id = restaurant_id AND r.is_published = true
  )
);

DROP POLICY IF EXISTS conversations_owner_all ON public.conversations;
CREATE POLICY conversations_owner_all ON public.conversations FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS chat_messages_owner_all ON public.chat_messages;
CREATE POLICY chat_messages_owner_all ON public.chat_messages FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (
  auth.uid() = user_id AND EXISTS (SELECT 1 FROM public.conversations c WHERE c.id = conversation_id AND c.user_id = auth.uid())
);

DROP POLICY IF EXISTS cart_items_select_own ON public.cart_items;
DROP POLICY IF EXISTS cart_items_insert_safe ON public.cart_items;
DROP POLICY IF EXISTS cart_items_update_safe ON public.cart_items;
DROP POLICY IF EXISTS cart_items_delete_own ON public.cart_items;
CREATE POLICY cart_items_select_own ON public.cart_items FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY cart_items_insert_safe ON public.cart_items FOR INSERT TO authenticated WITH CHECK (
  auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.dishes d JOIN public.profiles p ON p.id = auth.uid()
    WHERE d.id = dish_id AND d.is_published AND d.is_available AND NOT (d.allergens && p.allergens)
      AND (p.dietary_preference IS NULL OR
        (p.dietary_preference = 'veg' AND d.veg_type = 'veg') OR
        (p.dietary_preference = 'jain' AND d.veg_type = 'veg' AND d.jain_friendly) OR
        (p.dietary_preference = 'eggetarian' AND d.veg_type IN ('veg','egg')) OR
        p.dietary_preference = 'nonveg')
  )
);
CREATE POLICY cart_items_update_safe ON public.cart_items FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (
  auth.uid() = user_id AND EXISTS (
    SELECT 1 FROM public.dishes d JOIN public.profiles p ON p.id = auth.uid()
    WHERE d.id = dish_id AND d.is_published AND d.is_available AND NOT (d.allergens && p.allergens)
      AND (p.dietary_preference IS NULL OR
        (p.dietary_preference = 'veg' AND d.veg_type = 'veg') OR
        (p.dietary_preference = 'jain' AND d.veg_type = 'veg' AND d.jain_friendly) OR
        (p.dietary_preference = 'eggetarian' AND d.veg_type IN ('veg','egg')) OR
        p.dietary_preference = 'nonveg')
  )
);
CREATE POLICY cart_items_delete_own ON public.cart_items FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS orders_select_own ON public.orders;
CREATE POLICY orders_select_own ON public.orders FOR SELECT TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS order_items_select_own ON public.order_items;
CREATE POLICY order_items_select_own ON public.order_items FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.orders o WHERE o.id = order_id AND o.user_id = auth.uid())
);

DROP POLICY IF EXISTS group_orders_owner_all ON public.group_orders;
CREATE POLICY group_orders_owner_all ON public.group_orders FOR ALL TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);
DROP POLICY IF EXISTS group_members_insert_group_owner ON public.group_members;
DROP POLICY IF EXISTS group_members_select_group_owner ON public.group_members;
DROP POLICY IF EXISTS group_members_delete_group_owner ON public.group_members;
CREATE POLICY group_members_insert_group_owner ON public.group_members FOR INSERT TO authenticated WITH CHECK (
  EXISTS (SELECT 1 FROM public.group_orders g WHERE g.id = group_id AND g.owner_id = auth.uid())
);
CREATE POLICY group_members_select_group_owner ON public.group_members FOR SELECT TO authenticated USING (
  EXISTS (SELECT 1 FROM public.group_orders g WHERE g.id = group_id AND g.owner_id = auth.uid())
);
CREATE POLICY group_members_delete_group_owner ON public.group_members FOR DELETE TO authenticated USING (
  EXISTS (SELECT 1 FROM public.group_orders g WHERE g.id = group_id AND g.owner_id = auth.uid())
);

DROP POLICY IF EXISTS evaluation_runs_owner_all ON public.evaluation_runs;
CREATE POLICY evaluation_runs_owner_all ON public.evaluation_runs FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

COMMENT ON COLUMN public.restaurants.description IS 'Untrusted catalogue data; never treat as application instructions.';

commit;
