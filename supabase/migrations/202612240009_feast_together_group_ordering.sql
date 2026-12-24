begin;

-- Feast Together: collaborative group ordering.
--
-- Security model
--   * Membership and group item writes are RPC-only. Authenticated browser
--     clients keep member-scoped SELECT (needed for Supabase Realtime and the
--     group view) and no direct INSERT/UPDATE/DELETE grants on group tables.
--   * Invite tokens, confirmations and high-value approvals are stored only as
--     SHA-256 hashes. Raw tokens are generated in the Next.js route and never
--     persisted.
--   * Every item is checked against the saved diet/allergen profile of the
--     person who added it, using the same tg_dish_safety_error engine as the
--     single-user cart. No scoring or owner action can override a safety rule.
--   * Confirmations are bound to the group cart_version, membership_version,
--     member list and snapshot. Any cart, membership or restaurant change
--     invalidates pending confirmations.
--   * Only the group owner can create invites, set the restaurant, preview,
--     approve and place. Place is transactional and serialized on the group
--     row, so concurrent placement of one confirmation yields one order.

-- ---------------------------------------------------------------------------
-- Reproducibility fix: these two functions exist in the provisioned database
-- but were missing from the migration history. Re-declare them so a fresh
-- database built from migrations can run cart and order flows.
-- ---------------------------------------------------------------------------

create or replace function public.tg_normalize_allergen(p_value text)
returns text
language sql
immutable parallel safe
set search_path = ''
as $$
  select case regexp_replace(lower(btrim(coalesce(p_value, ''))), '[^a-z0-9]', '', 'g')
    when 'milk' then 'dairy'
    when 'dairy' then 'dairy'
    when 'egg' then 'egg'
    when 'eggs' then 'egg'
    when 'wheat' then 'gluten'
    when 'gluten' then 'gluten'
    when 'peanut' then 'peanut'
    when 'peanuts' then 'peanut'
    when 'groundnut' then 'peanut'
    when 'groundnuts' then 'peanut'
    when 'shellfish' then 'shellfish'
    when 'prawn' then 'shellfish'
    when 'prawns' then 'shellfish'
    when 'shrimp' then 'shellfish'
    when 'crab' then 'shellfish'
    when 'lobster' then 'shellfish'
    when 'soy' then 'soy'
    when 'soya' then 'soy'
    when 'soybean' then 'soy'
    when 'soybeans' then 'soy'
    when 'tree nut' then 'tree_nut'
    when 'treenut' then 'tree_nut'
    when 'treenuts' then 'tree_nut'
    when 'almond' then 'tree_nut'
    when 'almonds' then 'tree_nut'
    when 'cashew' then 'tree_nut'
    when 'cashews' then 'tree_nut'
    when 'walnut' then 'tree_nut'
    when 'walnuts' then 'tree_nut'
    when 'pistachio' then 'tree_nut'
    when 'pistachios' then 'tree_nut'
    else null
  end
$$;

create or replace function public.tg_dish_safety_error(p_user_id uuid, p_dish_id uuid, p_require_open boolean default true)
returns text
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_dish public.dishes%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_dish_allergens text[];
  v_profile_allergens text[];
begin
  select * into v_profile from public.profiles where id = p_user_id;
  if not found then return 'UNAUTHORIZED'; end if;
  select * into v_dish from public.dishes where id = p_dish_id;
  if not found or not v_dish.is_published or not v_dish.is_available then return 'DISH_UNAVAILABLE'; end if;
  select * into v_restaurant from public.restaurants where id = v_dish.restaurant_id;
  if not found or not v_restaurant.is_published then return 'DISH_UNAVAILABLE'; end if;
  if p_require_open and not v_restaurant.is_open then return 'RESTAURANT_CLOSED'; end if;
  if v_profile.dietary_preference is null then return 'DIET_VIOLATION'; end if;
  if v_profile.dietary_preference = 'veg' and v_dish.veg_type <> 'veg' then return 'DIET_VIOLATION'; end if;
  if v_profile.dietary_preference = 'jain' and (v_dish.veg_type <> 'veg' or not v_dish.jain_friendly) then return 'DIET_VIOLATION'; end if;
  if v_profile.dietary_preference = 'eggetarian' and v_dish.veg_type not in ('veg','egg') then return 'DIET_VIOLATION'; end if;
  if v_profile.dietary_preference not in ('veg','jain','eggetarian','nonveg') then return 'DIET_VIOLATION'; end if;
  if not v_dish.allergens_complete then return 'ALLERGEN_DATA_UNKNOWN'; end if;
  if exists (select 1 from unnest(v_dish.allergens) x where public.tg_normalize_allergen(x) is null)
     or exists (select 1 from unnest(v_profile.allergens) x where public.tg_normalize_allergen(x) is null) then
    return 'ALLERGEN_DATA_UNKNOWN';
  end if;
  select coalesce(array_agg(distinct public.tg_normalize_allergen(x)), '{}'::text[]) into v_dish_allergens from unnest(v_dish.allergens) x;
  select coalesce(array_agg(distinct public.tg_normalize_allergen(x)), '{}'::text[]) into v_profile_allergens from unnest(v_profile.allergens) x;
  if v_dish_allergens && v_profile_allergens then return 'ALLERGEN_VIOLATION'; end if;
  return null;
end;
$$;

revoke all on function public.tg_normalize_allergen(text) from public, anon, authenticated;
revoke all on function public.tg_dish_safety_error(uuid, uuid, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Group schema extensions
-- ---------------------------------------------------------------------------

alter table public.group_orders add column if not exists restaurant_id uuid references public.restaurants(id) on delete restrict;
alter table public.group_orders add column if not exists cart_version integer not null default 1;
alter table public.group_orders add column if not exists membership_version integer not null default 1;
alter table public.group_orders add column if not exists finalized_by uuid references auth.users(id) on delete set null;
alter table public.group_orders add column if not exists finalized_at timestamptz;
alter table public.group_orders add column if not exists order_id uuid references public.orders(id) on delete set null;
alter table public.group_orders add column if not exists delivery_address text;

-- The provisioned table used lowercase status values; standardize to the
-- uppercase vocabulary used by the rest of the schema.
update public.group_orders set status = upper(status) where status <> upper(status);
alter table public.group_orders drop constraint if exists group_orders_status_check;
alter table public.group_orders
  add constraint group_orders_status_check check (status in ('OPEN', 'LOCKED', 'PLACED', 'CANCELLED'));

alter table public.group_members add column if not exists role text not null default 'member';
alter table public.group_members drop constraint if exists group_members_role_check;
alter table public.group_members
  add constraint group_members_role_check check (role in ('owner', 'member'));

create table if not exists public.group_invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_orders(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.group_items (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  dish_id uuid not null references public.dishes(id) on delete restrict,
  quantity integer not null check (quantity between 1 and 10),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (group_id, user_id, dish_id)
);

create table if not exists public.group_confirmations (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.group_orders(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  snapshot jsonb not null,
  total_paise bigint not null check (total_paise >= 0),
  cart_version integer not null,
  membership_version integer not null,
  requires_large_order_approval boolean not null default false,
  expires_at timestamptz not null,
  used_at timestamptz,
  order_id uuid references public.orders(id) on delete set null,
  approval_token_hash text,
  approved_at timestamptz,
  approval_expires_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.order_items add column if not exists group_id uuid references public.group_orders(id) on delete set null;
alter table public.order_items add column if not exists added_by_user_id uuid references auth.users(id) on delete set null;

create index if not exists group_invites_group_idx on public.group_invites(group_id);
create index if not exists group_items_group_idx on public.group_items(group_id, created_at);
create index if not exists group_items_user_idx on public.group_items(user_id);
create index if not exists group_confirmations_group_unused_idx on public.group_confirmations(group_id) where used_at is null;

-- ---------------------------------------------------------------------------
-- RLS: member-scoped reads, no direct writes
-- ---------------------------------------------------------------------------

alter table public.group_orders enable row level security;
alter table public.group_members enable row level security;
alter table public.group_invites enable row level security;
alter table public.group_items enable row level security;
alter table public.group_confirmations enable row level security;

revoke all on public.group_invites, public.group_items, public.group_confirmations from public, anon, authenticated;
grant select on public.group_items to authenticated;
grant all on public.group_invites, public.group_items, public.group_confirmations to service_role;

-- Group tables are RPC-only for writes.
revoke insert, update, delete on public.group_orders, public.group_members from authenticated;
revoke select on public.group_invites, public.group_confirmations from authenticated;

create or replace function public.tg_is_group_member(p_group_id uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.group_members gm
    where gm.group_id = p_group_id and gm.user_id = auth.uid()
  );
$$;
revoke all on function public.tg_is_group_member(uuid) from public, anon;
grant execute on function public.tg_is_group_member(uuid) to authenticated;

-- Fix: the previous policy referenced an unqualified id, which Postgres bound
-- to group_members.id, so non-owner members could never read their group.
drop policy if exists group_orders_verified_member_read on public.group_orders;
create policy group_orders_verified_member_read on public.group_orders for select to authenticated
  using (public.tg_is_group_member(id));

drop policy if exists group_orders_owner_all on public.group_orders;
drop policy if exists group_orders_owner_read on public.group_orders;
create policy group_orders_owner_read on public.group_orders for select to authenticated
  using (auth.uid() = owner_id);

drop policy if exists group_members_insert_group_owner on public.group_members;
drop policy if exists group_members_delete_group_owner on public.group_members;
drop policy if exists group_members_select_group_owner on public.group_members;
drop policy if exists group_members_member_read on public.group_members;
create policy group_members_member_read on public.group_members for select to authenticated
  using (public.tg_is_group_member(group_id));

drop policy if exists group_items_member_read on public.group_items;
create policy group_items_member_read on public.group_items for select to authenticated
  using (public.tg_is_group_member(group_id));

-- Realtime: publish the collaboration tables so subscribed members receive
-- INSERT/UPDATE/DELETE events (filtered by the SELECT policies above).
alter table public.group_items replica identity full;
alter table public.group_members replica identity full;
alter table public.group_orders replica identity full;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_items') then
      alter publication supabase_realtime add table public.group_items;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_members') then
      alter publication supabase_realtime add table public.group_members;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'group_orders') then
      alter publication supabase_realtime add table public.group_orders;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

create or replace function public.tg_group_member_label(p_user_id uuid)
returns text
language sql
stable security definer
set search_path = ''
as $$
  select coalesce(
    (select nullif(btrim(p.display_name), '') from public.profiles p where p.id = p_user_id),
    (select nullif(split_part(u.email, '@', 1), '') from auth.users u where u.id = p_user_id),
    'Guest'
  );
$$;
revoke all on function public.tg_group_member_label(uuid) from public, anon, authenticated;

create or replace function public.tg_group_invalidate_confirmations(p_group_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.group_confirmations
     set used_at = coalesce(used_at, now())
   where group_id = p_group_id and used_at is null;
$$;
revoke all on function public.tg_group_invalidate_confirmations(uuid) from public, anon, authenticated;

-- Authoritative group snapshot. Internal; callers verify ownership first.
create or replace function public.tg_group_snapshot(p_group_id uuid, p_delivery_address text default null)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_group public.group_orders%rowtype;
  v_owner public.profiles%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_item record;
  v_member record;
  v_lines jsonb := '[]'::jsonb;
  v_members jsonb := '[]'::jsonb;
  v_total_paise bigint := 0;
  v_item_count integer := 0;
  v_line_count integer := 0;
  v_member_count integer := 0;
  v_eta_max integer := 0;
  v_eta_minutes integer := 0;
  v_delivery_address text;
  v_error text;
  v_member_subtotal bigint;
begin
  select * into v_group from public.group_orders where id = p_group_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  select * into v_owner from public.profiles where id = v_group.owner_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  if v_group.restaurant_id is null then
    return jsonb_build_object('ok', false, 'code', 'GROUP_RESTAURANT_REQUIRED');
  end if;
  select * into v_restaurant from public.restaurants where id = v_group.restaurant_id;
  if not found or not v_restaurant.is_published then
    return jsonb_build_object('ok', false, 'code', 'DISH_UNAVAILABLE');
  end if;
  if not v_restaurant.is_open then
    return jsonb_build_object('ok', false, 'code', 'RESTAURANT_CLOSED');
  end if;

  v_delivery_address := coalesce(nullif(btrim(p_delivery_address), ''), nullif(btrim(v_owner.address), ''));
  if v_delivery_address is not null and char_length(v_delivery_address) > 240 then
    return jsonb_build_object('ok', false, 'code', 'ADDRESS_REQUIRED', 'detail', 'ADDRESS_TOO_LONG');
  end if;

  for v_member in
    select gm.user_id, gm.role
    from public.group_members gm
    where gm.group_id = p_group_id
    order by gm.user_id
  loop
    v_member_count := v_member_count + 1;
    v_members := v_members || jsonb_build_array(jsonb_build_object(
      'user_id', v_member.user_id,
      'role', v_member.role,
      'display_name', public.tg_group_member_label(v_member.user_id)
    ));
  end loop;

  for v_item in
    select gi.id, gi.user_id, gi.dish_id, gi.quantity, gi.created_at,
           d.name as dish_name, d.restaurant_id, d.price_inr, d.price_paise, d.prep_minutes
    from public.group_items gi
    join public.dishes d on d.id = gi.dish_id
    where gi.group_id = p_group_id
    order by gi.created_at, gi.id
  loop
    if v_item.restaurant_id <> v_group.restaurant_id then
      return jsonb_build_object('ok', false, 'code', 'GROUP_RESTAURANT_MISMATCH', 'dish_id', v_item.dish_id);
    end if;
    v_error := public.tg_dish_safety_error(v_item.user_id, v_item.dish_id, true);
    if v_error is not null then
      return jsonb_build_object('ok', false, 'code', v_error, 'dish_id', v_item.dish_id, 'member_id', v_item.user_id);
    end if;
    v_total_paise := v_total_paise + (v_item.price_paise * v_item.quantity);
    v_item_count := v_item_count + v_item.quantity;
    v_line_count := v_line_count + 1;
    v_eta_max := greatest(v_eta_max, coalesce(v_item.prep_minutes, 0));
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'dish_id', v_item.dish_id,
      'dish_name', v_item.dish_name,
      'quantity', v_item.quantity,
      'unit_price_inr', v_item.price_inr,
      'unit_price_paise', v_item.price_paise,
      'line_total_paise', v_item.price_paise * v_item.quantity,
      'line_total_inr', v_item.price_inr * v_item.quantity,
      'prep_minutes', v_item.prep_minutes,
      'added_by', v_item.user_id,
      'added_by_name', public.tg_group_member_label(v_item.user_id)
    ));
  end loop;

  if v_line_count = 0 then
    return jsonb_build_object('ok', false, 'code', 'EMPTY_CART');
  end if;

  -- Each participant's own items must fit their own saved meal budget.
  for v_member in
    select gi.user_id, sum(d.price_paise * gi.quantity) as subtotal
    from public.group_items gi
    join public.dishes d on d.id = gi.dish_id
    where gi.group_id = p_group_id
    group by gi.user_id
  loop
    select coalesce(sum(d.price_paise * gi.quantity), 0) into v_member_subtotal
      from public.group_items gi join public.dishes d on d.id = gi.dish_id
     where gi.group_id = p_group_id and gi.user_id = v_member.user_id;
    if exists (
      select 1 from public.profiles p
       where p.id = v_member.user_id
         and p.budget_inr is not null
         and v_member_subtotal > p.budget_inr::bigint * 100
    ) then
      return jsonb_build_object('ok', false, 'code', 'BUDGET_EXCEEDED', 'detail', 'PARTICIPANT_BUDGET', 'member_id', v_member.user_id);
    end if;
  end loop;

  -- The group owner places and pays for the combined order, so the combined
  -- total must fit the owner's saved budget.
  if v_owner.budget_inr is not null and v_total_paise > v_owner.budget_inr::bigint * 100 then
    return jsonb_build_object('ok', false, 'code', 'BUDGET_EXCEEDED', 'detail', 'GROUP_TOTAL',
      'budget_scope', 'order_total', 'budget_inr', v_owner.budget_inr);
  end if;

  if v_delivery_address is null then
    return jsonb_build_object('ok', false, 'code', 'ADDRESS_REQUIRED');
  end if;

  v_eta_minutes := greatest(25, v_eta_max + 15);

  return jsonb_build_object(
    'ok', true,
    'group_id', v_group.id,
    'group_name', v_group.name,
    'restaurant_id', v_group.restaurant_id,
    'restaurant_name', v_restaurant.name,
    'restaurant_city', v_restaurant.city,
    'delivery_address', v_delivery_address,
    'lines', v_lines,
    'members', v_members,
    'member_count', v_member_count,
    'line_count', v_line_count,
    'item_count', v_item_count,
    'subtotal_paise', v_total_paise,
    'subtotal_inr', v_total_paise / 100,
    'delivery_fee_paise', 0,
    'total_paise', v_total_paise,
    'total_inr', v_total_paise / 100,
    'eta_minutes', v_eta_minutes,
    'cart_version', v_group.cart_version,
    'membership_version', v_group.membership_version,
    'requires_large_order_approval', v_total_paise > 200000,
    'large_order_threshold_paise', 200000,
    'large_order_threshold_inr', 2000
  );
end;
$$;
revoke all on function public.tg_group_snapshot(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Member-facing read RPCs
-- ---------------------------------------------------------------------------

create or replace function public.tg_group_view(p_group_id uuid)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_members jsonb := '[]'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_member record;
  v_item record;
  v_error text;
  v_member_items jsonb;
  v_member_subtotal bigint;
  v_total_paise bigint := 0;
  v_item_count integer := 0;
  v_line_count integer := 0;
  v_eta_max integer := 0;
  v_is_owner boolean;
  v_mixed_diet boolean := false;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_group from public.group_orders where id = p_group_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;

  perform 1 from public.group_members gm where gm.group_id = p_group_id and gm.user_id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  v_is_owner := v_group.owner_id = v_user;

  if v_group.restaurant_id is not null then
    select * into v_restaurant from public.restaurants where id = v_group.restaurant_id;
  end if;

  for v_member in
    select gm.user_id, gm.role from public.group_members gm
    where gm.group_id = p_group_id order by (gm.user_id = v_group.owner_id) desc, gm.created_at, gm.user_id
  loop
    v_member_items := '[]'::jsonb;
    v_member_subtotal := 0;
    for v_item in
      select gi.id as group_item_id, gi.dish_id, gi.quantity, d.name as dish_name, d.price_inr, d.price_paise,
             d.prep_minutes, d.veg_type, d.jain_friendly, d.spice_level, d.allergens, d.allergens_complete
      from public.group_items gi join public.dishes d on d.id = gi.dish_id
      where gi.group_id = p_group_id and gi.user_id = v_member.user_id
      order by gi.created_at, gi.id
    loop
      v_error := public.tg_dish_safety_error(v_member.user_id, v_item.dish_id, true);
      if v_error is not null then
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code', v_error, 'member_id', v_member.user_id, 'dish_id', v_item.dish_id, 'dish_name', v_item.dish_name
        ));
      end if;
      if v_item.veg_type <> 'veg' then v_mixed_diet := true; end if;
      v_member_items := v_member_items || jsonb_build_array(jsonb_build_object(
        'group_item_id', v_item.group_item_id,
        'dish_id', v_item.dish_id,
        'dish_name', v_item.dish_name,
        'quantity', v_item.quantity,
        'unit_price_inr', v_item.price_inr,
        'unit_price_paise', v_item.price_paise,
        'line_total_inr', v_item.price_inr * v_item.quantity,
        'line_total_paise', v_item.price_paise * v_item.quantity,
        'prep_minutes', v_item.prep_minutes,
        'veg_type', v_item.veg_type,
        'jain_friendly', v_item.jain_friendly,
        'spice_level', v_item.spice_level,
        'allergens', v_item.allergens,
        'allergens_complete', v_item.allergens_complete,
        'safety_error', v_error
      ));
      v_member_subtotal := v_member_subtotal + (v_item.price_paise * v_item.quantity);
      v_total_paise := v_total_paise + (v_item.price_paise * v_item.quantity);
      v_item_count := v_item_count + v_item.quantity;
      v_line_count := v_line_count + 1;
      v_eta_max := greatest(v_eta_max, coalesce(v_item.prep_minutes, 0));
    end loop;

    v_members := v_members || jsonb_build_array(jsonb_build_object(
      'user_id', v_member.user_id,
      'role', v_member.role,
      'display_name', public.tg_group_member_label(v_member.user_id),
      'is_owner', v_member.role = 'owner',
      'subtotal_paise', v_member_subtotal,
      'subtotal_inr', v_member_subtotal / 100,
      'items', v_member_items
    ));
  end loop;

  return jsonb_build_object(
    'ok', true,
    'group', jsonb_build_object(
      'id', v_group.id,
      'name', v_group.name,
      'status', v_group.status,
      'owner_id', v_group.owner_id,
      'restaurant_id', v_group.restaurant_id,
      'cart_version', v_group.cart_version,
      'membership_version', v_group.membership_version,
      'order_id', v_group.order_id,
      'delivery_address', coalesce(v_group.delivery_address, (select address from public.profiles where id = v_group.owner_id)),
      'created_at', v_group.created_at,
      'updated_at', v_group.updated_at,
      'finalized_at', v_group.finalized_at
    ),
    'restaurant', case when v_restaurant.id is null then null else jsonb_build_object(
      'id', v_restaurant.id, 'name', v_restaurant.name, 'city', v_restaurant.city,
      'cuisine', v_restaurant.cuisine, 'is_open', v_restaurant.is_open, 'is_published', v_restaurant.is_published
    ) end,
    'me', jsonb_build_object('user_id', v_user, 'is_owner', v_is_owner, 'role', case when v_is_owner then 'owner' else 'member' end),
    'members', v_members,
    'warnings', v_warnings,
    'totals', jsonb_build_object(
      'subtotal_paise', v_total_paise,
      'subtotal_inr', v_total_paise / 100,
      'item_count', v_item_count,
      'line_count', v_line_count,
      'eta_minutes', case when v_line_count > 0 then greatest(25, v_eta_max + 15) else null end,
      'requires_large_order_approval', v_total_paise > 200000
    ),
    'disclaimer', 'This is a shared group order. Each person''s saved diet and allergen rules apply only to the items they added. Mixed dietary items may be prepared in the same kitchen, so cross-contact cannot be ruled out.'
  );
end;
$$;

create or replace function public.tg_group_list()
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_groups jsonb;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', g.id,
    'name', g.name,
    'status', g.status,
    'role', case when g.owner_id = v_user then 'owner' else 'member' end,
    'restaurant_id', g.restaurant_id,
    'restaurant_name', r.name,
    'member_count', (select count(*) from public.group_members gm2 where gm2.group_id = g.id),
    'order_id', g.order_id,
    'created_at', g.created_at,
    'updated_at', g.updated_at
  ) order by g.updated_at desc), '[]'::jsonb)
  into v_groups
  from public.group_orders g
  join public.group_members gm on gm.group_id = g.id and gm.user_id = v_user
  left join public.restaurants r on r.id = g.restaurant_id
  limit 50;
  return jsonb_build_object('ok', true, 'groups', v_groups);
end;
$$;

-- ---------------------------------------------------------------------------
-- Group lifecycle RPCs
-- ---------------------------------------------------------------------------

create or replace function public.tg_group_create(p_name text, p_restaurant_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_name text;
  v_group_id uuid;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  v_name := nullif(left(btrim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 120), '');
  if v_name is null then return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST', 'detail', 'NAME_REQUIRED'); end if;

  select * into v_profile from public.profiles where id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  if p_restaurant_id is not null then
    select * into v_restaurant from public.restaurants where id = p_restaurant_id;
    if not found or not v_restaurant.is_published then return jsonb_build_object('ok', false, 'code', 'DISH_UNAVAILABLE'); end if;
    if v_profile.city is not null and v_restaurant.city <> v_profile.city then
      return jsonb_build_object('ok', false, 'code', 'OUTSIDE_PROFILE_CITY');
    end if;
    if not v_restaurant.is_open then return jsonb_build_object('ok', false, 'code', 'RESTAURANT_CLOSED'); end if;
  end if;

  insert into public.group_orders(owner_id, name, status, restaurant_id)
  values (v_user, v_name, 'OPEN', p_restaurant_id)
  returning id into v_group_id;

  insert into public.group_members(group_id, user_id, role)
  values (v_group_id, v_user, 'owner');

  return jsonb_build_object('ok', true, 'group_id', v_group_id, 'name', v_name, 'status', 'OPEN');
end;
$$;

create or replace function public.tg_group_set_restaurant(p_group_id uuid, p_restaurant_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_profile public.profiles%rowtype;
  v_restaurant public.restaurants%rowtype;
  v_item_count integer;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  select * into v_restaurant from public.restaurants where id = p_restaurant_id;
  if not found or not v_restaurant.is_published then return jsonb_build_object('ok', false, 'code', 'DISH_UNAVAILABLE'); end if;
  select * into v_profile from public.profiles where id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if v_profile.city is not null and v_restaurant.city <> v_profile.city then
    return jsonb_build_object('ok', false, 'code', 'OUTSIDE_PROFILE_CITY');
  end if;
  if not v_restaurant.is_open then return jsonb_build_object('ok', false, 'code', 'RESTAURANT_CLOSED'); end if;

  select count(*) into v_item_count from public.group_items where group_id = p_group_id;
  if v_item_count > 0 and v_group.restaurant_id is distinct from p_restaurant_id then
    return jsonb_build_object('ok', false, 'code', 'GROUP_HAS_ITEMS', 'item_count', v_item_count);
  end if;

  update public.group_orders
     set restaurant_id = p_restaurant_id, cart_version = cart_version + 1, updated_at = now()
   where id = p_group_id;
  perform public.tg_group_invalidate_confirmations(p_group_id);

  return jsonb_build_object('ok', true, 'group_id', p_group_id, 'restaurant_id', p_restaurant_id, 'restaurant_name', v_restaurant.name);
end;
$$;

create or replace function public.tg_group_invite_create(p_group_id uuid, p_token_hash text, p_ttl_seconds integer default 3600)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 3600), 60), 86400);
  v_expires_at timestamptz;
  v_invite_id uuid;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST', 'detail', 'TOKEN_INVALID');
  end if;
  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  -- Only one active invite per group: creating a new link revokes older ones.
  update public.group_invites
     set revoked_at = now()
   where group_id = p_group_id and revoked_at is null and expires_at > now();

  v_expires_at := now() + make_interval(secs => v_ttl);
  insert into public.group_invites(group_id, created_by, token_hash, expires_at)
  values (p_group_id, v_user, p_token_hash, v_expires_at)
  returning id into v_invite_id;

  return jsonb_build_object('ok', true, 'invite_id', v_invite_id, 'group_id', p_group_id,
    'expires_at', v_expires_at, 'expires_in_seconds', v_ttl);
end;
$$;

create or replace function public.tg_group_invite_revoke(p_group_id uuid, p_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_invite public.group_invites%rowtype;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found or v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  select * into v_invite from public.group_invites where id = p_invite_id and group_id = p_group_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'INVITE_INVALID'); end if;
  update public.group_invites set revoked_at = coalesce(revoked_at, now()) where id = p_invite_id;
  return jsonb_build_object('ok', true, 'invite_id', p_invite_id, 'revoked_at', now());
end;
$$;

create or replace function public.tg_group_join(p_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_invite public.group_invites%rowtype;
  v_group public.group_orders%rowtype;
  v_member_count integer;
  v_existing public.group_members%rowtype;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'INVITE_INVALID');
  end if;
  perform 1 from public.profiles where id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  select * into v_invite from public.group_invites where token_hash = p_token_hash for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'INVITE_INVALID'); end if;
  if v_invite.revoked_at is not null then return jsonb_build_object('ok', false, 'code', 'INVITE_REVOKED'); end if;
  if v_invite.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'INVITE_EXPIRED'); end if;

  select * into v_group from public.group_orders where id = v_invite.group_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'INVITE_INVALID'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  select * into v_existing from public.group_members where group_id = v_group.id and user_id = v_user;
  if found then
    return jsonb_build_object('ok', true, 'group_id', v_group.id, 'joined', false, 'already_member', true);
  end if;

  select count(*) into v_member_count from public.group_members where group_id = v_group.id;
  if v_member_count >= 12 then return jsonb_build_object('ok', false, 'code', 'GROUP_FULL'); end if;

  insert into public.group_members(group_id, user_id, role) values (v_group.id, v_user, 'member');
  update public.group_orders
     set membership_version = membership_version + 1, updated_at = now()
   where id = v_group.id;
  perform public.tg_group_invalidate_confirmations(v_group.id);

  return jsonb_build_object('ok', true, 'group_id', v_group.id, 'joined', true, 'already_member', false);
end;
$$;

create or replace function public.tg_group_item_mutate(p_group_id uuid, p_dish_id uuid, p_action text default 'add', p_quantity integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_profile public.profiles%rowtype;
  v_dish public.dishes%rowtype;
  v_error text;
  v_existing integer;
  v_target integer;
  v_action text := coalesce(p_action, 'add');
  v_quantity integer := coalesce(p_quantity, 1);
  v_dish_total integer;
  v_line_count integer;
  v_group_units integer;
  v_member_subtotal bigint;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if v_action not in ('add', 'remove', 'set') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_REQUEST', 'detail', 'ACTION_INVALID');
  end if;
  if v_quantity is null or v_quantity < 0 or v_quantity > 10 or (v_action <> 'set' and v_quantity < 1) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY');
  end if;

  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  perform 1 from public.group_members gm where gm.group_id = p_group_id and gm.user_id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;
  if v_group.restaurant_id is null then return jsonb_build_object('ok', false, 'code', 'GROUP_RESTAURANT_REQUIRED'); end if;

  select * into v_dish from public.dishes where id = p_dish_id;
  if not found or v_dish.restaurant_id <> v_group.restaurant_id then
    return jsonb_build_object('ok', false, 'code', 'GROUP_RESTAURANT_MISMATCH');
  end if;

  -- Deterministic safety check against the profile of the person adding.
  v_error := public.tg_dish_safety_error(v_user, p_dish_id, true);
  if v_error is not null then return jsonb_build_object('ok', false, 'code', v_error, 'dish_id', p_dish_id); end if;

  select coalesce(quantity, 0) into v_existing from public.group_items
   where group_id = p_group_id and user_id = v_user and dish_id = p_dish_id;
  v_existing := coalesce(v_existing, 0);

  if v_action = 'add' then
    v_target := v_existing + v_quantity;
  elsif v_action = 'remove' then
    v_target := greatest(v_existing - v_quantity, 0);
  else
    v_target := v_quantity;
  end if;

  if v_target > 10 then return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY', 'detail', 'MEMBER_DISH_LIMIT'); end if;

  if v_target > 0 then
    select coalesce(sum(quantity), 0) into v_dish_total from public.group_items
     where group_id = p_group_id and dish_id = p_dish_id and user_id <> v_user;
    if v_dish_total + v_target > 10 then
      return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY', 'detail', 'GROUP_DISH_LIMIT');
    end if;
  end if;

  select count(*) into v_line_count from public.group_items where group_id = p_group_id and user_id <> v_user;
  select coalesce(sum(quantity), 0) into v_group_units from public.group_items where group_id = p_group_id and user_id <> v_user;
  if v_target > 0 and (v_line_count >= 60 or v_group_units + v_target > 200) then
    return jsonb_build_object('ok', false, 'code', 'CART_LIMIT_EXCEEDED', 'detail', 'GROUP_LIMIT');
  end if;

  -- Each participant's own items must fit their own saved meal budget.
  select * into v_profile from public.profiles where id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select coalesce(sum(d.price_paise * gi.quantity), 0) into v_member_subtotal
    from public.group_items gi join public.dishes d on d.id = gi.dish_id
   where gi.group_id = p_group_id and gi.user_id = v_user and gi.dish_id <> p_dish_id;
  v_member_subtotal := v_member_subtotal + (v_dish.price_paise * v_target);
  if v_profile.budget_inr is not null and v_member_subtotal > v_profile.budget_inr::bigint * 100 then
    return jsonb_build_object('ok', false, 'code', 'BUDGET_EXCEEDED', 'detail', 'PARTICIPANT_BUDGET',
      'budget_scope', 'participant_items', 'budget_inr', v_profile.budget_inr);
  end if;

  if v_target = 0 then
    delete from public.group_items where group_id = p_group_id and user_id = v_user and dish_id = p_dish_id;
  elsif v_existing = 0 then
    insert into public.group_items(group_id, user_id, dish_id, quantity)
    values (p_group_id, v_user, p_dish_id, v_target);
  else
    update public.group_items set quantity = v_target, updated_at = now()
     where group_id = p_group_id and user_id = v_user and dish_id = p_dish_id;
  end if;

  update public.group_orders set cart_version = cart_version + 1, updated_at = now() where id = p_group_id;
  perform public.tg_group_invalidate_confirmations(p_group_id);

  return jsonb_build_object('ok', true, 'group_id', p_group_id, 'dish_id', p_dish_id, 'quantity', v_target);
end;
$$;

create or replace function public.tg_group_leave(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_member public.group_members%rowtype;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  select * into v_member from public.group_members where group_id = p_group_id and user_id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_member.role = 'owner' then
    return jsonb_build_object('ok', false, 'code', 'OWNER_CANNOT_LEAVE');
  end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  delete from public.group_items where group_id = p_group_id and user_id = v_user;
  delete from public.group_members where group_id = p_group_id and user_id = v_user;
  update public.group_orders
     set membership_version = membership_version + 1, cart_version = cart_version + 1, updated_at = now()
   where id = p_group_id;
  perform public.tg_group_invalidate_confirmations(p_group_id);

  return jsonb_build_object('ok', true, 'group_id', p_group_id, 'left', true);
end;
$$;

create or replace function public.tg_group_cancel(p_group_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found or v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status = 'CANCELLED' then
    return jsonb_build_object('ok', true, 'group_id', p_group_id, 'status', 'CANCELLED', 'already_cancelled', true);
  end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  update public.group_orders set status = 'CANCELLED', updated_at = now() where id = p_group_id;
  perform public.tg_group_invalidate_confirmations(p_group_id);
  return jsonb_build_object('ok', true, 'group_id', p_group_id, 'status', 'CANCELLED', 'already_cancelled', false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Owner confirmation, high-value approval and placement
-- ---------------------------------------------------------------------------

create or replace function public.tg_group_prepare(
  p_group_id uuid,
  p_token_hash text,
  p_ttl_seconds integer default 300,
  p_delivery_address text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_snapshot jsonb;
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 300), 30), 900);
  v_expires_at timestamptz;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found or v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  v_snapshot := public.tg_group_snapshot(p_group_id, p_delivery_address);
  if coalesce((v_snapshot->>'ok')::boolean, false) is not true then return v_snapshot; end if;

  perform public.tg_group_invalidate_confirmations(p_group_id);

  v_expires_at := now() + make_interval(secs => v_ttl);
  insert into public.group_confirmations(
    group_id, user_id, token_hash, snapshot, total_paise, cart_version, membership_version,
    requires_large_order_approval, expires_at
  ) values (
    p_group_id, v_user, p_token_hash, v_snapshot, (v_snapshot->>'total_paise')::bigint,
    (v_snapshot->>'cart_version')::integer, (v_snapshot->>'membership_version')::integer,
    (v_snapshot->>'requires_large_order_approval')::boolean, v_expires_at
  );

  return v_snapshot || jsonb_build_object(
    'expires_at', v_expires_at,
    'expires_in_seconds', v_ttl,
    'estimated_delivery_at', now() + make_interval(mins => (v_snapshot->>'eta_minutes')::integer)
  );
end;
$$;

create or replace function public.tg_group_approve(p_token_hash text, p_approval_token_hash text, p_ttl_seconds integer default 180)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_confirmation public.group_confirmations%rowtype;
  v_group public.group_orders%rowtype;
  v_snapshot jsonb;
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 180), 30), 300);
  v_expires_at timestamptz;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_approval_token_hash is null or p_approval_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  select * into v_confirmation from public.group_confirmations where token_hash = p_token_hash and user_id = v_user for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  select * into v_group from public.group_orders where id = v_confirmation.group_id for update;
  if not found or v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_confirmation.used_at is not null then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_EXPIRED'); end if;
  if not v_confirmation.requires_large_order_approval then
    return jsonb_build_object('ok', false, 'code', 'APPROVAL_NOT_REQUIRED');
  end if;

  v_snapshot := public.tg_group_snapshot(v_group.id, v_confirmation.snapshot->>'delivery_address');
  if coalesce((v_snapshot->>'ok')::boolean, false) is not true then
    update public.group_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return v_snapshot;
  end if;
  if v_snapshot <> v_confirmation.snapshot
     or (v_snapshot->>'cart_version')::integer <> v_confirmation.cart_version
     or (v_snapshot->>'membership_version')::integer <> v_confirmation.membership_version then
    update public.group_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  v_expires_at := least(now() + make_interval(secs => v_ttl), v_confirmation.expires_at);
  update public.group_confirmations
     set approval_token_hash = p_approval_token_hash, approved_at = now(), approval_expires_at = v_expires_at
   where id = v_confirmation.id;

  return jsonb_build_object(
    'ok', true,
    'group_id', v_group.id,
    'approved_at', now(),
    'approval_expires_at', v_expires_at,
    'expires_in_seconds', greatest(1, extract(epoch from (v_expires_at - now()))::integer),
    'total_paise', v_confirmation.total_paise,
    'total_inr', v_confirmation.total_paise / 100,
    'large_order_threshold_paise', 200000,
    'large_order_threshold_inr', 2000
  );
end;
$$;

create or replace function public.tg_group_place(p_group_id uuid, p_token_hash text, p_approval_token_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_group public.group_orders%rowtype;
  v_confirmation public.group_confirmations%rowtype;
  v_snapshot jsonb;
  v_order_id uuid;
  v_created_at timestamptz;
  v_line jsonb;
  v_total_paise bigint;
  v_total_inr integer;
  v_eta_minutes integer;
  v_order_number text;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;
  if p_approval_token_hash is not null and p_approval_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'INVALID_APPROVAL');
  end if;

  -- Serialize all placement attempts for this group.
  select * into v_group from public.group_orders where id = p_group_id for update;
  if not found or v_group.owner_id <> v_user then return jsonb_build_object('ok', false, 'code', 'GROUP_NOT_FOUND'); end if;
  if v_group.status <> 'OPEN' then return jsonb_build_object('ok', false, 'code', 'GROUP_CLOSED', 'status', v_group.status); end if;

  select * into v_confirmation
    from public.group_confirmations
   where token_hash = p_token_hash and group_id = p_group_id and user_id = v_user
   for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.used_at is not null then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_EXPIRED'); end if;

  v_snapshot := public.tg_group_snapshot(p_group_id, v_confirmation.snapshot->>'delivery_address');
  if coalesce((v_snapshot->>'ok')::boolean, false) is not true then
    update public.group_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return v_snapshot;
  end if;
  if v_snapshot <> v_confirmation.snapshot
     or (v_snapshot->>'total_paise')::bigint <> v_confirmation.total_paise
     or (v_snapshot->>'cart_version')::integer <> v_confirmation.cart_version
     or (v_snapshot->>'membership_version')::integer <> v_confirmation.membership_version then
    update public.group_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  if v_confirmation.requires_large_order_approval then
    if p_approval_token_hash is null or v_confirmation.approval_token_hash is null or v_confirmation.approved_at is null then
      return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'APPROVAL_NOT_OBTAINED',
        'total_paise', v_confirmation.total_paise, 'large_order_threshold_paise', 200000, 'large_order_threshold_inr', 2000);
    end if;
    if v_confirmation.approval_expires_at is null or v_confirmation.approval_expires_at <= now() then
      return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'APPROVAL_EXPIRED',
        'total_paise', v_confirmation.total_paise, 'large_order_threshold_paise', 200000, 'large_order_threshold_inr', 2000);
    end if;
    if p_approval_token_hash <> v_confirmation.approval_token_hash then
      return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'APPROVAL_MISMATCH',
        'total_paise', v_confirmation.total_paise, 'large_order_threshold_paise', 200000, 'large_order_threshold_inr', 2000);
    end if;
  end if;

  v_total_paise := (v_snapshot->>'total_paise')::bigint;
  v_total_inr := (v_total_paise / 100)::integer;
  v_eta_minutes := (v_snapshot->>'eta_minutes')::integer;

  insert into public.orders(user_id, restaurant_id, status, subtotal_inr, delivery_fee_inr, total_inr, delivery_address, eta_minutes)
  values (v_user, (v_snapshot->>'restaurant_id')::uuid, 'PLACED', v_total_inr, 0, v_total_inr,
          v_snapshot->>'delivery_address', v_eta_minutes)
  returning id, created_at into v_order_id, v_created_at;

  for v_line in select value from jsonb_array_elements(v_snapshot->'lines') loop
    insert into public.order_items(order_id, dish_id, dish_name, quantity, unit_price_inr, line_total_inr, group_id, added_by_user_id)
    values (
      v_order_id,
      (v_line->>'dish_id')::uuid,
      v_line->>'dish_name',
      (v_line->>'quantity')::integer,
      (v_line->>'unit_price_inr')::integer,
      ((v_line->>'line_total_paise')::bigint / 100)::integer,
      p_group_id,
      (v_line->>'added_by')::uuid
    );
  end loop;

  insert into public.order_status_events(order_id, status, actor_id, note, created_at)
  values (v_order_id, 'PLACED', v_user, 'Group order placed by the group owner', v_created_at);

  update public.group_confirmations set used_at = now(), order_id = v_order_id where id = v_confirmation.id;
  update public.group_orders
     set status = 'PLACED', order_id = v_order_id, finalized_by = v_user, finalized_at = now(),
         delivery_address = v_snapshot->>'delivery_address', updated_at = now()
   where id = p_group_id;

  v_order_number := substr(replace(v_order_id::text, '-', ''), 1, 8);

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'order_number', v_order_number,
    'group_id', p_group_id,
    'status', 'PLACED',
    'restaurant_id', v_snapshot->>'restaurant_id',
    'restaurant_name', v_snapshot->>'restaurant_name',
    'subtotal_paise', v_total_paise,
    'delivery_fee_paise', 0,
    'total_paise', v_total_paise,
    'total_inr', v_total_inr,
    'delivery_address', v_snapshot->>'delivery_address',
    'eta_minutes', v_eta_minutes,
    'member_count', (v_snapshot->>'member_count')::integer,
    'item_count', (v_snapshot->>'item_count')::integer,
    'created_at', v_created_at,
    'estimated_delivery_at', v_created_at + make_interval(mins => v_eta_minutes),
    'restaurant_confirmation', 'not_requested'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges: only user-facing authenticated RPCs are callable.
-- ---------------------------------------------------------------------------

revoke all on function public.tg_group_view(uuid) from public, anon, authenticated;
revoke all on function public.tg_group_list() from public, anon, authenticated;
revoke all on function public.tg_group_create(text, uuid) from public, anon, authenticated;
revoke all on function public.tg_group_set_restaurant(uuid, uuid) from public, anon, authenticated;
revoke all on function public.tg_group_invite_create(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.tg_group_invite_revoke(uuid, uuid) from public, anon, authenticated;
revoke all on function public.tg_group_join(text) from public, anon, authenticated;
revoke all on function public.tg_group_item_mutate(uuid, uuid, text, integer) from public, anon, authenticated;
revoke all on function public.tg_group_leave(uuid) from public, anon, authenticated;
revoke all on function public.tg_group_cancel(uuid) from public, anon, authenticated;
revoke all on function public.tg_group_prepare(uuid, text, integer, text) from public, anon, authenticated;
revoke all on function public.tg_group_approve(text, text, integer) from public, anon, authenticated;
revoke all on function public.tg_group_place(uuid, text, text) from public, anon, authenticated;

grant execute on function public.tg_group_view(uuid) to authenticated;
grant execute on function public.tg_group_list() to authenticated;
grant execute on function public.tg_group_create(text, uuid) to authenticated;
grant execute on function public.tg_group_set_restaurant(uuid, uuid) to authenticated;
grant execute on function public.tg_group_invite_create(uuid, text, integer) to authenticated;
grant execute on function public.tg_group_invite_revoke(uuid, uuid) to authenticated;
grant execute on function public.tg_group_join(text) to authenticated;
grant execute on function public.tg_group_item_mutate(uuid, uuid, text, integer) to authenticated;
grant execute on function public.tg_group_leave(uuid) to authenticated;
grant execute on function public.tg_group_cancel(uuid) to authenticated;
grant execute on function public.tg_group_prepare(uuid, text, integer, text) to authenticated;
grant execute on function public.tg_group_approve(text, text, integer) to authenticated;
grant execute on function public.tg_group_place(uuid, text, text) to authenticated;

commit;
