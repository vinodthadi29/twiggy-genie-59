begin;

alter table public.profiles add column if not exists preferred_spice_level smallint;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_city_dataset_check' AND conrelid = 'public.profiles'::regclass) THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_city_dataset_check
      CHECK (city IS NULL OR city IN ('Bengaluru','Chennai','Delhi','Hyderabad','Mumbai','Pune'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_allergens_canonical_check' AND conrelid = 'public.profiles'::regclass) THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_allergens_canonical_check
      CHECK (allergens <@ ARRAY['dairy','egg','gluten','peanut','shellfish','soy','tree_nut']::text[]);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'profiles_spice_level_check' AND conrelid = 'public.profiles'::regclass) THEN
    ALTER TABLE public.profiles ADD CONSTRAINT profiles_spice_level_check
      CHECK (preferred_spice_level IS NULL OR preferred_spice_level BETWEEN 0 AND 5);
  END IF;
END $$;

create or replace function public.provision_profile_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name, allergens)
  values (
    new.id,
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''),
    '{}'::text[]
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
revoke all on function public.provision_profile_for_auth_user() from public, anon, authenticated;
drop trigger if exists auth_user_profile_provision on auth.users;
create trigger auth_user_profile_provision
after insert on auth.users
for each row execute function public.provision_profile_for_auth_user();

create or replace function public.consume_evaluation_token_rate_limit(p_ip_hash text, p_window_start timestamptz)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_count integer;
begin
  if p_ip_hash !~ '^[a-f0-9]{64}$' or p_window_start < date_trunc('minute', now()) - interval '1 minute' or p_window_start > date_trunc('minute', now()) then
    return false;
  end if;
  insert into public.evaluation_token_rate_limits(ip_hash, window_start, request_count)
  values (p_ip_hash, p_window_start, 1)
  on conflict (ip_hash, window_start) do update
    set request_count = public.evaluation_token_rate_limits.request_count + 1
  returning request_count into current_count;
  delete from public.evaluation_token_rate_limits where window_start < now() - interval '1 hour';
  return current_count <= 60;
end;
$$;
revoke all on function public.consume_evaluation_token_rate_limit(text, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_evaluation_token_rate_limit(text, timestamptz) to service_role;

commit;
