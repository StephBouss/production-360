-- Production 360 — synchronisation du profil d'un membre créé par la direction
-- 1) Capacité par défaut : sans clé p360_capacity_minutes, greatest(NULL, 0) renvoyait 0 au lieu de 40 h.
-- 2) Supabase Auth écrit app_metadata APRÈS l'insertion du compte : le trigger d'insertion ne voit pas
--    les clés p360_*. On les applique donc aussi quand app_metadata change (écriture réservée à la clé service).

create or replace function p360_capacity(meta jsonb) returns int
language sql immutable set search_path = public as $$
  select case when meta ? 'p360_capacity_minutes' and (meta->>'p360_capacity_minutes') ~ '^\d+$'
              then least(greatest((meta->>'p360_capacity_minutes')::int, 0), 4800)
              else 2400 end
$$;
revoke execute on function p360_capacity(jsonb) from public, anon, authenticated;

create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  first boolean;
  meta jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
begin
  select not exists (select 1 from profiles) into first;
  insert into profiles (id, full_name, email, role, finance, weekly_capacity_minutes)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), new.email,
          case when first then 'admin'::app_role
               when meta->>'p360_role' in ('admin', 'manager', 'member', 'finance') then (meta->>'p360_role')::app_role
               else 'member'::app_role end,
          case when first then 'write'::finance_access
               when meta->>'p360_finance' in ('none', 'read', 'write') then (meta->>'p360_finance')::finance_access
               else 'none'::finance_access end,
          p360_capacity(meta));
  return new;
end $$;
revoke execute on function handle_new_user() from public, anon, authenticated;

-- Applique les clés p360_* quand elles changent dans app_metadata
create or replace function sync_member_profile() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  meta jsonb := coalesce(new.raw_app_meta_data, '{}'::jsonb);
  old_meta jsonb := coalesce(old.raw_app_meta_data, '{}'::jsonb);
begin
  if (meta->'p360_role', meta->'p360_finance', meta->'p360_capacity_minutes')
     is not distinct from (old_meta->'p360_role', old_meta->'p360_finance', old_meta->'p360_capacity_minutes') then
    return new;
  end if;
  perform set_config('p360.member_sync', 'on', true);
  update profiles set
    role = case when meta->>'p360_role' in ('admin', 'manager', 'member', 'finance')
                then (meta->>'p360_role')::app_role else role end,
    finance = case when meta->>'p360_finance' in ('none', 'read', 'write')
                   then (meta->>'p360_finance')::finance_access else finance end,
    weekly_capacity_minutes = case when meta ? 'p360_capacity_minutes' then p360_capacity(meta)
                                   else weekly_capacity_minutes end
  where id = new.id;
  perform set_config('p360.member_sync', 'off', true);
  return new;
end $$;
revoke execute on function sync_member_profile() from public, anon, authenticated;

drop trigger if exists on_auth_user_meta_updated on auth.users;
create trigger on_auth_user_meta_updated after update of raw_app_meta_data on auth.users
  for each row execute function sync_member_profile();

-- Le garde-fou laisse passer la seule synchronisation serveur ci-dessus
create or replace function profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.role, new.finance, new.active) is distinct from (old.role, old.finance, old.active)
     and not is_admin()
     and coalesce(current_setting('p360.member_sync', true), 'off') <> 'on' then
    raise exception 'Seul un administrateur peut modifier les rôles et droits.';
  end if;
  return new;
end $$;
revoke execute on function profiles_guard() from public, anon, authenticated;
