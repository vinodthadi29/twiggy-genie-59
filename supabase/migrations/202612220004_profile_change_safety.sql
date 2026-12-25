begin;

create or replace function public.invalidate_profile_dependent_state()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if row(new.display_name, new.address, new.city, new.dietary_preference, new.allergens, new.budget_inr, new.preferred_spice_level)
       is distinct from
     row(old.display_name, old.address, old.city, old.dietary_preference, old.allergens, old.budget_inr, old.preferred_spice_level) then
    update public.order_confirmations
       set used_at = coalesce(used_at, now())
     where user_id = new.id and used_at is null;

    delete from public.cart_items ci
     where ci.user_id = new.id
       and exists (
         select 1 from public.dishes d
          where d.id = ci.dish_id
            and (
              not d.is_available
              or not d.is_published
              or d.allergens && new.allergens
              or (new.dietary_preference = 'veg' and d.veg_type <> 'veg')
              or (new.dietary_preference = 'jain' and (d.veg_type <> 'veg' or not d.jain_friendly))
              or (new.dietary_preference = 'eggetarian' and d.veg_type not in ('veg', 'egg'))
            )
       );
  end if;
  return new;
end;
$$;

revoke all on function public.invalidate_profile_dependent_state() from public, anon, authenticated;
drop trigger if exists profiles_invalidate_dependent_state on public.profiles;
create trigger profiles_invalidate_dependent_state
after update on public.profiles
for each row execute function public.invalidate_profile_dependent_state();

commit;
