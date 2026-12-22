begin;

alter table public.profiles
  add column if not exists preferred_spice_level smallint
  check (preferred_spice_level is null or preferred_spice_level between 0 and 5);

create table if not exists public.evaluation_token_rate_limits (
  ip_hash text not null,
  window_start timestamptz not null,
  request_count integer not null default 1 check (request_count > 0),
  primary key (ip_hash, window_start)
);
alter table public.evaluation_token_rate_limits enable row level security;
revoke all on public.evaluation_token_rate_limits from public, anon, authenticated;
grant all on public.evaluation_token_rate_limits to service_role;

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
  return current_count <= 5;
end;
$$;
revoke all on function public.consume_evaluation_token_rate_limit(text, timestamptz) from public, anon, authenticated;
grant execute on function public.consume_evaluation_token_rate_limit(text, timestamptz) to service_role;

commit;
