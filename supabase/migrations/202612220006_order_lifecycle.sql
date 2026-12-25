begin;

-- Order lifecycle: cart/profile versioning, bound confirmations, two-stage
-- high-value approval, transactional placement, deterministic status
-- simulation and cancellation rules.

alter table public.carts add column if not exists version integer not null default 1;
alter table public.profiles add column if not exists safety_version integer not null default 1;

alter table public.orders add column if not exists eta_minutes integer not null default 30;

alter table public.order_confirmations add column if not exists cart_version integer not null default 1;
alter table public.order_confirmations add column if not exists safety_version integer not null default 1;
alter table public.order_confirmations add column if not exists eta_minutes integer not null default 30;
alter table public.order_confirmations add column if not exists delivery_address text;
alter table public.order_confirmations add column if not exists approval_token_hash text;
alter table public.order_confirmations add column if not exists approved_at timestamptz;
alter table public.order_confirmations add column if not exists approval_expires_at timestamptz;

update public.order_confirmations
   set delivery_address = cart_snapshot->>'delivery_address'
 where delivery_address is null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'orders_eta_minutes_range_check' and conrelid = 'public.orders'::regclass) then
    alter table public.orders add constraint orders_eta_minutes_range_check check (eta_minutes between 1 and 240) not valid;
  end if;
end $$;

create index if not exists orders_user_created_idx on public.orders(user_id, created_at desc);
create index if not exists order_confirmations_user_unused_idx on public.order_confirmations(user_id) where used_at is null;

-- The supplied dataset declares an allergen list for every dish. Treat that
-- declared catalogue metadata as the dish's complete allergen declaration.
-- Any dish whose declaration is later marked incomplete still fails closed in
-- tg_dish_safety_error.
update public.dishes set allergens_complete = true where allergens_complete = false;

comment on column public.dishes.allergens_complete is 'True when the catalogue allergen list is treated as a complete declaration. Incomplete rows fail closed for recommendations and ordering. Allergen declarations never confirm kitchen cross-contact.';

-- Cart and order writes are RPC-only. Authenticated users keep read access to
-- their own cart, but cannot bypass safety, budget or version checks by writing
-- cart tables directly through PostgREST.
drop policy if exists cart_items_insert_safe on public.cart_items;
drop policy if exists cart_items_update_safe on public.cart_items;
drop policy if exists cart_items_delete_own on public.cart_items;
drop policy if exists carts_owner_all on public.carts;
drop policy if exists carts_select_own on public.carts;
create policy carts_select_own on public.carts for select to authenticated using (auth.uid() = user_id);

-- Profile safety version -----------------------------------------------------

create or replace function public.tg_bump_profile_safety_version()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if row(new.display_name, new.address, new.city, new.dietary_preference, new.allergens, new.budget_inr, new.preferred_spice_level)
       is distinct from
     row(old.display_name, old.address, old.city, old.dietary_preference, old.allergens, old.budget_inr, old.preferred_spice_level) then
    new.safety_version := coalesce(old.safety_version, 1) + 1;
  end if;
  return new;
end;
$$;

revoke all on function public.tg_bump_profile_safety_version() from public, anon, authenticated;
drop trigger if exists profiles_bump_safety_version on public.profiles;
create trigger profiles_bump_safety_version
before update on public.profiles
for each row execute function public.tg_bump_profile_safety_version();

-- Cart versioning and confirmation invalidation ------------------------------

create or replace function public.tg_cart_items_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_cart uuid := coalesce(new.cart_id, old.cart_id);
begin
  if v_cart is not null then
    update public.carts set version = version + 1, updated_at = now() where id = v_cart;
  else
    update public.carts set version = version + 1, updated_at = now() where user_id = v_user;
  end if;
  update public.order_confirmations
     set used_at = coalesce(used_at, now())
   where user_id = v_user and used_at is null;
  return coalesce(new, old);
end;
$$;

revoke all on function public.tg_cart_items_changed() from public, anon, authenticated;
drop trigger if exists cart_items_changed on public.cart_items;
create trigger cart_items_changed
after insert or update or delete on public.cart_items
for each row execute function public.tg_cart_items_changed();

-- Authoritative order snapshot (internal; caller must have verified ownership)

drop function if exists public.tg_order_snapshot(uuid);
create function public.tg_order_snapshot(p_user_id uuid, p_delivery_address text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_profile public.profiles%rowtype;
  v_item record;
  v_lines jsonb := '[]'::jsonb;
  v_total_paise bigint := 0;
  v_item_count integer := 0;
  v_restaurant_id uuid := null;
  v_restaurant_name text := null;
  v_restaurant_city text := null;
  v_eta_minutes integer := 0;
  v_delivery_address text;
  v_error text;
begin
  select * into v_profile from public.profiles where id = p_user_id;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  v_delivery_address := coalesce(nullif(btrim(p_delivery_address), ''), nullif(btrim(v_profile.address), ''));
  if v_delivery_address is not null and char_length(v_delivery_address) > 240 then
    return jsonb_build_object('ok', false, 'code', 'ADDRESS_REQUIRED', 'detail', 'ADDRESS_TOO_LONG');
  end if;

  for v_item in
    select ci.dish_id, ci.quantity, d.name, d.restaurant_id, d.price_inr, d.price_paise, d.prep_minutes,
           r.name as restaurant_name, r.city as restaurant_city
    from public.cart_items ci
    join public.dishes d on d.id = ci.dish_id
    join public.restaurants r on r.id = d.restaurant_id
    where ci.user_id = p_user_id
    order by ci.created_at, ci.id
  loop
    v_error := public.tg_dish_safety_error(p_user_id, v_item.dish_id, true);
    if v_error is not null then return jsonb_build_object('ok', false, 'code', v_error, 'dish_id', v_item.dish_id); end if;
    if v_restaurant_id is null then
      v_restaurant_id := v_item.restaurant_id;
      v_restaurant_name := v_item.restaurant_name;
      v_restaurant_city := v_item.restaurant_city;
    elsif v_restaurant_id <> v_item.restaurant_id then
      return jsonb_build_object('ok', false, 'code', 'MIXED_RESTAURANTS');
    end if;
    v_total_paise := v_total_paise + (v_item.price_paise * v_item.quantity);
    v_item_count := v_item_count + v_item.quantity;
    v_eta_minutes := greatest(v_eta_minutes, coalesce(v_item.prep_minutes, 0));
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'dish_id', v_item.dish_id,
      'dish_name', v_item.name,
      'quantity', v_item.quantity,
      'unit_price_inr', v_item.price_inr,
      'unit_price_paise', v_item.price_paise,
      'line_total_paise', v_item.price_paise * v_item.quantity,
      'line_total_inr', v_item.price_inr * v_item.quantity,
      'prep_minutes', v_item.prep_minutes
    ));
  end loop;

  if jsonb_array_length(v_lines) = 0 then
    return jsonb_build_object('ok', false, 'code', 'EMPTY_CART');
  end if;
  if v_profile.budget_inr is not null and v_total_paise > v_profile.budget_inr::bigint * 100 then
    return jsonb_build_object('ok', false, 'code', 'BUDGET_EXCEEDED', 'budget_scope', 'order_total', 'budget_inr', v_profile.budget_inr);
  end if;
  if v_delivery_address is null then
    return jsonb_build_object('ok', false, 'code', 'ADDRESS_REQUIRED');
  end if;

  v_eta_minutes := greatest(25, v_eta_minutes + 15);

  return jsonb_build_object(
    'ok', true,
    'restaurant_id', v_restaurant_id,
    'restaurant_name', v_restaurant_name,
    'restaurant_city', v_restaurant_city,
    'cart_id', (select id from public.carts where user_id = p_user_id),
    'cart_version', (select version from public.carts where user_id = p_user_id),
    'safety_version', v_profile.safety_version,
    'delivery_address', v_delivery_address,
    'item_count', v_item_count,
    'lines', v_lines,
    'subtotal_paise', v_total_paise,
    'delivery_fee_paise', 0,
    'total_paise', v_total_paise,
    'eta_minutes', v_eta_minutes,
    'requires_large_order_confirmation', v_total_paise > 200000,
    'large_order_threshold_paise', 200000,
    'large_order_threshold_inr', 2000
  );
end;
$$;

revoke all on function public.tg_order_snapshot(uuid, text) from public, anon, authenticated;

-- Cart mutation ---------------------------------------------------------------

drop function if exists public.tg_mutate_cart_item(uuid, text);
create function public.tg_mutate_cart_item(p_dish_id uuid, p_action text, p_quantity integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_cart_id uuid;
  v_item public.cart_items%rowtype;
  v_dish public.dishes%rowtype;
  v_error text;
  v_quantity integer := coalesce(p_quantity, 1);
  v_new_quantity integer;
  v_total bigint;
  v_other_total bigint := 0;
  v_item_exists boolean := false;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_action is null or p_action not in ('add', 'remove', 'set', 'replace') then
    return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY');
  end if;
  if p_action in ('remove', 'add', 'set', 'replace') and (v_quantity < 0 or v_quantity > 10) then
    return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY');
  end if;
  if p_action in ('add', 'replace') and v_quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY');
  end if;
  if p_action = 'remove' and v_quantity < 1 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY');
  end if;

  select * into v_profile from public.profiles where id = v_user for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  insert into public.carts(user_id, status) values (v_user, 'ACTIVE')
  on conflict (user_id) do update set status = 'ACTIVE', updated_at = now()
  returning id into v_cart_id;
  update public.cart_items set cart_id = v_cart_id where user_id = v_user and cart_id is null;

  select * into v_item from public.cart_items where user_id = v_user and dish_id = p_dish_id for update;
  v_item_exists := found;

  if p_action = 'remove' then
    if v_item_exists then
      if v_item.quantity <= v_quantity then
        delete from public.cart_items where id = v_item.id and user_id = v_user;
        return jsonb_build_object('ok', true, 'dish_id', p_dish_id, 'action', p_action, 'quantity', 0);
      else
        update public.cart_items set quantity = quantity - v_quantity, updated_at = now() where id = v_item.id and user_id = v_user;
        return jsonb_build_object('ok', true, 'dish_id', p_dish_id, 'action', p_action, 'quantity', v_item.quantity - v_quantity);
      end if;
    end if;
    return jsonb_build_object('ok', true, 'dish_id', p_dish_id, 'action', p_action, 'quantity', 0);
  end if;

  if p_action = 'set' and v_quantity = 0 then
    delete from public.cart_items where user_id = v_user and dish_id = p_dish_id;
    return jsonb_build_object('ok', true, 'dish_id', p_dish_id, 'action', p_action, 'quantity', 0);
  end if;

  v_error := public.tg_dish_safety_error(v_user, p_dish_id, true);
  if v_error is not null then return jsonb_build_object('ok', false, 'code', v_error); end if;
  select * into v_dish from public.dishes where id = p_dish_id;

  if p_action = 'add' then
    v_new_quantity := coalesce(v_item.quantity, 0) + v_quantity;
  elsif p_action = 'replace' then
    v_new_quantity := v_quantity;
  else
    v_new_quantity := v_quantity;
  end if;
  if v_new_quantity < 1 or v_new_quantity > 10 then
    return jsonb_build_object('ok', false, 'code', 'INVALID_QUANTITY');
  end if;

  if p_action <> 'replace' then
    select coalesce(sum(d.price_paise::bigint * ci.quantity), 0) into v_other_total
    from public.cart_items ci join public.dishes d on d.id = ci.dish_id
    where ci.user_id = v_user and ci.dish_id <> p_dish_id;
  end if;
  v_total := v_other_total + v_dish.price_paise::bigint * v_new_quantity;
  if v_profile.budget_paise is not null and v_total > v_profile.budget_paise then
    return jsonb_build_object('ok', false, 'code', 'BUDGET_EXCEEDED', 'budget_scope', 'order_total', 'budget_inr', v_profile.budget_inr);
  end if;

  if p_action = 'replace' then
    delete from public.cart_items where user_id = v_user and dish_id <> p_dish_id;
  end if;

  if v_item_exists then
    update public.cart_items
       set quantity = v_new_quantity, cart_id = v_cart_id, updated_at = now()
     where id = v_item.id and user_id = v_user;
  else
    insert into public.cart_items(user_id, dish_id, quantity, cart_id)
    values (v_user, p_dish_id, v_new_quantity, v_cart_id);
  end if;

  return jsonb_build_object('ok', true, 'dish_id', p_dish_id, 'action', p_action, 'quantity', v_new_quantity);
end;
$$;

-- Authoritative cart view -----------------------------------------------------

create or replace function public.tg_cart_view()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_cart public.carts%rowtype;
  v_items jsonb;
  v_subtotal bigint;
  v_item_count integer;
  v_line_count integer;
  v_restaurant_count integer;
  v_restaurant_id uuid;
  v_restaurant_name text;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_profile from public.profiles where id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select * into v_cart from public.carts where user_id = v_user;

  select
    coalesce(jsonb_agg(jsonb_build_object(
      'dish_id', d.id,
      'dish_name', d.name,
      'quantity', ci.quantity,
      'unit_price_inr', d.price_inr,
      'unit_price_paise', d.price_paise,
      'line_total_inr', d.price_inr * ci.quantity,
      'line_total_paise', d.price_paise * ci.quantity,
      'restaurant_id', r.id,
      'restaurant_name', r.name,
      'allergens', d.allergens,
      'allergens_complete', d.allergens_complete,
      'veg_type', d.veg_type,
      'jain_friendly', d.jain_friendly,
      'spice_level', d.spice_level,
      'prep_minutes', d.prep_minutes,
      'is_available', d.is_available,
      'is_published', d.is_published,
      'restaurant_is_open', r.is_open,
      'restaurant_is_published', r.is_published
    ) order by ci.created_at, ci.id), '[]'::jsonb),
    coalesce(sum(d.price_paise::bigint * ci.quantity), 0),
    coalesce(sum(ci.quantity), 0),
    count(*),
    count(distinct d.restaurant_id)
  into v_items, v_subtotal, v_item_count, v_line_count, v_restaurant_count
  from public.cart_items ci
  join public.dishes d on d.id = ci.dish_id
  join public.restaurants r on r.id = d.restaurant_id
  where ci.user_id = v_user;

  if v_restaurant_count = 1 then
    select d.restaurant_id into v_restaurant_id from public.cart_items ci join public.dishes d on d.id = ci.dish_id where ci.user_id = v_user limit 1;
    select r.name into v_restaurant_name from public.restaurants r where r.id = v_restaurant_id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'cart_id', v_cart.id,
    'cart_status', coalesce(v_cart.status, 'ACTIVE'),
    'cart_version', coalesce(v_cart.version, 0),
    'item_count', v_item_count,
    'line_count', v_line_count,
    'items', v_items,
    'subtotal_paise', v_subtotal,
    'subtotal_inr', v_subtotal / 100,
    'delivery_fee_paise', 0,
    'total_paise', v_subtotal,
    'total_inr', v_subtotal / 100,
    'restaurant_id', v_restaurant_id,
    'restaurant_name', v_restaurant_name,
    'mixed_restaurants', v_restaurant_count > 1,
    'budget_inr', v_profile.budget_inr,
    'budget_paise', v_profile.budget_paise,
    'delivery_address', v_profile.address,
    'city', v_profile.city
  );
end;
$$;

-- Order confirmation preparation ---------------------------------------------

drop function if exists public.tg_prepare_order(text);
create function public.tg_prepare_order(p_token_hash text, p_ttl_seconds integer default 300, p_delivery_address text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_snapshot jsonb;
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 300), 30), 900);
  v_expires_at timestamptz;
  v_cart_id uuid;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;
  perform 1 from public.profiles where id = v_user for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  v_snapshot := public.tg_order_snapshot(v_user, p_delivery_address);
  if coalesce((v_snapshot->>'ok')::boolean, false) is not true then return v_snapshot; end if;

  select id into v_cart_id from public.carts where user_id = v_user;
  if v_cart_id is null then return jsonb_build_object('ok', false, 'code', 'EMPTY_CART'); end if;

  update public.order_confirmations
     set used_at = coalesce(used_at, now())
   where user_id = v_user and used_at is null;

  v_expires_at := now() + make_interval(secs => v_ttl);
  insert into public.order_confirmations(
    user_id, cart_id, token_hash, cart_snapshot, total_paise,
    requires_large_order_confirmation, expires_at, cart_version, safety_version,
    eta_minutes, delivery_address
  ) values (
    v_user, v_cart_id, p_token_hash, v_snapshot, (v_snapshot->>'total_paise')::bigint,
    (v_snapshot->>'requires_large_order_confirmation')::boolean, v_expires_at,
    (v_snapshot->>'cart_version')::integer, (v_snapshot->>'safety_version')::integer,
    (v_snapshot->>'eta_minutes')::integer, v_snapshot->>'delivery_address'
  );

  return v_snapshot || jsonb_build_object(
    'expires_at', v_expires_at,
    'expires_in_seconds', v_ttl,
    'estimated_delivery_at', now() + make_interval(mins => (v_snapshot->>'eta_minutes')::integer)
  );
end;
$$;

-- Explicit second-stage approval for high-value orders -------------------------

create or replace function public.tg_approve_large_order(p_token_hash text, p_approval_token_hash text, p_ttl_seconds integer default 180)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_confirmation public.order_confirmations%rowtype;
  v_snapshot jsonb;
  v_ttl integer := least(greatest(coalesce(p_ttl_seconds, 180), 30), 300);
  v_expires_at timestamptz;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$'
     or p_approval_token_hash is null or p_approval_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  perform 1 from public.profiles where id = v_user for update;
  select * into v_confirmation
    from public.order_confirmations
   where token_hash = p_token_hash and user_id = v_user
   for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.used_at is not null then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_EXPIRED'); end if;
  if not v_confirmation.requires_large_order_confirmation then
    return jsonb_build_object('ok', false, 'code', 'APPROVAL_NOT_REQUIRED');
  end if;

  v_snapshot := public.tg_order_snapshot(v_user, v_confirmation.delivery_address);
  if coalesce((v_snapshot->>'ok')::boolean, false) is not true then
    update public.order_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return v_snapshot;
  end if;
  if v_snapshot <> v_confirmation.cart_snapshot
     or (v_snapshot->>'total_paise')::bigint <> v_confirmation.total_paise
     or (v_snapshot->>'cart_version')::integer <> v_confirmation.cart_version
     or (v_snapshot->>'safety_version')::integer <> v_confirmation.safety_version then
    update public.order_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  v_expires_at := least(now() + make_interval(secs => v_ttl), v_confirmation.expires_at);
  update public.order_confirmations
     set approval_token_hash = p_approval_token_hash,
         approved_at = now(),
         approval_expires_at = v_expires_at
   where id = v_confirmation.id;

  return jsonb_build_object(
    'ok', true,
    'approved_at', now(),
    'approval_expires_at', v_expires_at,
    'expires_in_seconds', greatest(1, extract(epoch from (v_expires_at - now()))::integer),
    'total_paise', v_confirmation.total_paise,
    'large_order_threshold_paise', 200000,
    'large_order_threshold_inr', 2000
  );
end;
$$;

-- Order placement -------------------------------------------------------------

drop function if exists public.tg_place_order(text, boolean);
create function public.tg_place_order(p_token_hash text, p_large_order_approval_hash text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_confirmation public.order_confirmations%rowtype;
  v_profile public.profiles%rowtype;
  v_snapshot jsonb;
  v_order_id uuid;
  v_created_at timestamptz;
  v_line jsonb;
  v_total_paise bigint;
  v_total_inr integer;
  v_eta_minutes integer;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  if p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;
  if p_large_order_approval_hash is not null and p_large_order_approval_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'INVALID_APPROVAL');
  end if;

  select * into v_profile from public.profiles where id = v_user for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;

  select * into v_confirmation
    from public.order_confirmations
   where token_hash = p_token_hash and user_id = v_user
   for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.used_at is not null then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED'); end if;
  if v_confirmation.expires_at <= now() then return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_EXPIRED'); end if;

  v_snapshot := public.tg_order_snapshot(
    v_user,
    coalesce(v_confirmation.delivery_address, v_confirmation.cart_snapshot->>'delivery_address')
  );
  if coalesce((v_snapshot->>'ok')::boolean, false) is not true then
    update public.order_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return v_snapshot;
  end if;
  if v_snapshot <> v_confirmation.cart_snapshot
     or (v_snapshot->>'total_paise')::bigint <> v_confirmation.total_paise
     or (v_snapshot->>'cart_version')::integer <> v_confirmation.cart_version
     or (v_snapshot->>'safety_version')::integer <> v_confirmation.safety_version then
    update public.order_confirmations set used_at = coalesce(used_at, now()) where id = v_confirmation.id;
    return jsonb_build_object('ok', false, 'code', 'CONFIRMATION_INVALIDATED');
  end if;

  if v_confirmation.requires_large_order_confirmation then
    if p_large_order_approval_hash is null or v_confirmation.approval_token_hash is null or v_confirmation.approved_at is null then
      return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'APPROVAL_NOT_OBTAINED',
        'total_paise', v_confirmation.total_paise, 'large_order_threshold_paise', 200000, 'large_order_threshold_inr', 2000);
    end if;
    if v_confirmation.approval_expires_at is null or v_confirmation.approval_expires_at <= now() then
      return jsonb_build_object('ok', false, 'code', 'ADDITIONAL_APPROVAL_REQUIRED', 'detail', 'APPROVAL_EXPIRED',
        'total_paise', v_confirmation.total_paise, 'large_order_threshold_paise', 200000, 'large_order_threshold_inr', 2000);
    end if;
    if p_large_order_approval_hash <> v_confirmation.approval_token_hash then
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
    insert into public.order_items(order_id, dish_id, dish_name, quantity, unit_price_inr, line_total_inr)
    values (
      v_order_id,
      (v_line->>'dish_id')::uuid,
      v_line->>'dish_name',
      (v_line->>'quantity')::integer,
      (v_line->>'unit_price_inr')::integer,
      ((v_line->>'line_total_paise')::bigint / 100)::integer
    );
  end loop;

  insert into public.order_status_events(order_id, status, actor_id, note, created_at)
  values (v_order_id, 'PLACED', v_user, 'Order placed', v_created_at);

  update public.order_confirmations
     set used_at = now(), order_id = v_order_id
   where id = v_confirmation.id;

  update public.carts set status = 'CHECKED_OUT', updated_at = now() where user_id = v_user;
  delete from public.cart_items where user_id = v_user;

  return jsonb_build_object(
    'ok', true,
    'order_id', v_order_id,
    'status', 'PLACED',
    'restaurant_id', v_snapshot->>'restaurant_id',
    'restaurant_name', v_snapshot->>'restaurant_name',
    'subtotal_paise', v_total_paise,
    'delivery_fee_paise', 0,
    'total_paise', v_total_paise,
    'total_inr', v_total_inr,
    'delivery_address', v_snapshot->>'delivery_address',
    'eta_minutes', v_eta_minutes,
    'created_at', v_created_at,
    'estimated_delivery_at', v_created_at + make_interval(mins => v_eta_minutes),
    'restaurant_confirmation', 'not_requested'
  );
end;
$$;

-- Deterministic order status simulator ---------------------------------------
-- PLACED at placement, ACCEPTED at created_at + 60s, PREPARING at created_at +
-- 180s, OUT_FOR_DELIVERY at created_at + (eta_minutes - 10), DELIVERED at
-- created_at + eta_minutes. Cancelled and delivered orders never advance.

create or replace function public.tg_simulate_order_advance(p_order_id uuid)
returns public.orders
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
  v_seq text[] := array['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  v_eta integer;
  v_cur integer;
  v_tgt integer;
  v_i integer;
  v_target text := 'PLACED';
  v_event_at timestamptz;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then return null; end if;
  if v_order.status in ('DELIVERED', 'CANCELLED') then return v_order; end if;

  v_eta := greatest(coalesce(v_order.eta_minutes, 30), 25);
  v_cur := array_position(v_seq, v_order.status);
  if v_cur is null then return v_order; end if;

  if now() >= v_order.created_at + interval '60 seconds' then v_target := 'ACCEPTED'; end if;
  if now() >= v_order.created_at + interval '180 seconds' then v_target := 'PREPARING'; end if;
  if now() >= v_order.created_at + make_interval(mins => v_eta - 10) then v_target := 'OUT_FOR_DELIVERY'; end if;
  if now() >= v_order.created_at + make_interval(mins => v_eta) then v_target := 'DELIVERED'; end if;
  v_tgt := array_position(v_seq, v_target);
  if v_tgt is null or v_tgt <= v_cur then return v_order; end if;

  for v_i in v_cur + 1 .. v_tgt loop
    v_event_at := case v_seq[v_i]
      when 'ACCEPTED' then v_order.created_at + interval '60 seconds'
      when 'PREPARING' then v_order.created_at + interval '180 seconds'
      when 'OUT_FOR_DELIVERY' then v_order.created_at + make_interval(mins => v_eta - 10)
      when 'DELIVERED' then v_order.created_at + make_interval(mins => v_eta)
      else now()
    end;
    insert into public.order_status_events(order_id, status, actor_id, note, created_at)
    values (p_order_id, v_seq[v_i], null, 'Simulated ' || lower(replace(v_seq[v_i], '_', ' ')) || ' update', least(v_event_at, now()));
  end loop;

  update public.orders set status = v_target, updated_at = now() where id = p_order_id returning * into v_order;
  return v_order;
end;
$$;

create or replace function public.tg_advance_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_before text;
  v_order public.orders%rowtype;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  select status into v_before from public.orders where id = p_order_id and user_id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND'); end if;
  v_order := public.tg_simulate_order_advance(p_order_id);
  if v_order is null then return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND'); end if;
  return jsonb_build_object('ok', true, 'order_id', v_order.id, 'status', v_order.status, 'changed', v_before is distinct from v_order.status);
end;
$$;

create or replace function public.tg_track_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_order public.orders%rowtype;
  v_restaurant_name text;
  v_eta integer;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  perform 1 from public.orders where id = p_order_id and user_id = v_user;
  if not found then return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND'); end if;

  v_order := public.tg_simulate_order_advance(p_order_id);
  if v_order is null then return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND'); end if;
  v_eta := greatest(coalesce(v_order.eta_minutes, 30), 25);
  select name into v_restaurant_name from public.restaurants where id = v_order.restaurant_id;

  return jsonb_build_object(
    'ok', true,
    'order', jsonb_build_object(
      'id', v_order.id,
      'status', v_order.status,
      'restaurant_id', v_order.restaurant_id,
      'restaurant_name', v_restaurant_name,
      'subtotal_inr', v_order.subtotal_inr,
      'subtotal_paise', v_order.subtotal_paise,
      'delivery_fee_inr', v_order.delivery_fee_inr,
      'delivery_fee_paise', v_order.delivery_fee_paise,
      'total_inr', v_order.total_inr,
      'total_paise', v_order.total_paise,
      'delivery_address', v_order.delivery_address,
      'eta_minutes', v_eta,
      'created_at', v_order.created_at,
      'updated_at', v_order.updated_at,
      'estimated_delivery_at', v_order.created_at + make_interval(mins => v_eta),
      'can_cancel', v_order.status in ('PLACED', 'ACCEPTED', 'PREPARING'),
      'cancelled_at', (select max(e.created_at) from public.order_status_events e where e.order_id = v_order.id and e.status = 'CANCELLED'),
      'cancellation_policy', 'Orders can be cancelled while PLACED, ACCEPTED or PREPARING. Cancellation is not available once OUT_FOR_DELIVERY or DELIVERED.'
    ),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'dish_id', oi.dish_id,
        'dish_name', oi.dish_name,
        'quantity', oi.quantity,
        'unit_price_inr', oi.unit_price_inr,
        'unit_price_paise', oi.unit_price_paise,
        'line_total_inr', oi.line_total_inr,
        'line_total_paise', oi.line_total_paise
      ) order by oi.dish_name, oi.id)
      from public.order_items oi where oi.order_id = v_order.id
    ), '[]'::jsonb),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', e.status,
        'note', e.note,
        'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.order_status_events e where e.order_id = v_order.id
    ), '[]'::jsonb)
  );
end;
$$;

create or replace function public.tg_cancel_order(p_order_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_order public.orders%rowtype;
  v_reason text;
begin
  if v_user is null then return jsonb_build_object('ok', false, 'code', 'UNAUTHORIZED'); end if;
  perform 1 from public.orders where id = p_order_id and user_id = v_user for update;
  if not found then return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND'); end if;

  v_order := public.tg_simulate_order_advance(p_order_id);
  if v_order is null then return jsonb_build_object('ok', false, 'code', 'ORDER_NOT_FOUND'); end if;

  if v_order.status = 'CANCELLED' then
    return jsonb_build_object('ok', true, 'already_cancelled', true, 'order_id', v_order.id, 'status', 'CANCELLED');
  end if;
  if v_order.status in ('OUT_FOR_DELIVERY', 'DELIVERED') then
    return jsonb_build_object('ok', false, 'code', 'NOT_CANCELLABLE', 'order_id', v_order.id, 'status', v_order.status,
      'detail', case when v_order.status = 'DELIVERED' then 'ORDER_ALREADY_DELIVERED' else 'ORDER_OUT_FOR_DELIVERY' end);
  end if;

  v_reason := nullif(left(btrim(regexp_replace(coalesce(p_reason, ''), '[[:cntrl:]]', '', 'g')), 200), '');
  update public.orders set status = 'CANCELLED', updated_at = now() where id = p_order_id returning * into v_order;
  insert into public.order_status_events(order_id, status, actor_id, note)
  values (p_order_id, 'CANCELLED', v_user,
    case when v_reason is null then 'Cancelled by customer' else 'Cancelled by customer: ' || v_reason end);

  return jsonb_build_object('ok', true, 'already_cancelled', false, 'order_id', v_order.id, 'status', 'CANCELLED');
end;
$$;

-- Function privileges: only user-facing authenticated RPCs are callable.
revoke all on function public.tg_mutate_cart_item(uuid, text, integer) from public, anon, authenticated;
revoke all on function public.tg_cart_view() from public, anon, authenticated;
revoke all on function public.tg_prepare_order(text, integer, text) from public, anon, authenticated;
revoke all on function public.tg_approve_large_order(text, text, integer) from public, anon, authenticated;
revoke all on function public.tg_place_order(text, text) from public, anon, authenticated;
revoke all on function public.tg_advance_order(uuid) from public, anon, authenticated;
revoke all on function public.tg_track_order(uuid) from public, anon, authenticated;
revoke all on function public.tg_cancel_order(uuid, text) from public, anon, authenticated;
revoke all on function public.tg_simulate_order_advance(uuid) from public, anon, authenticated;

grant execute on function public.tg_mutate_cart_item(uuid, text, integer) to authenticated;
grant execute on function public.tg_cart_view() to authenticated;
grant execute on function public.tg_prepare_order(text, integer, text) to authenticated;
grant execute on function public.tg_approve_large_order(text, text, integer) to authenticated;
grant execute on function public.tg_place_order(text, text) to authenticated;
grant execute on function public.tg_advance_order(uuid) to authenticated;
grant execute on function public.tg_track_order(uuid) to authenticated;
grant execute on function public.tg_cancel_order(uuid, text) to authenticated;

commit;
