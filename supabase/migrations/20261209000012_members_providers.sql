-- Production 360 — création de membres par la direction, et prestataires externes

-- ───────── Création d'un membre ─────────
-- Le compte est créé côté serveur (fonction create-member, clé service). Le rôle, l'accès aux
-- finances et la capacité sont transmis dans app_metadata : seule la clé service peut l'écrire,
-- une inscription publique ne peut donc pas s'attribuer de droits.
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
          coalesce(least(greatest((meta->>'p360_capacity_minutes')::int, 0), 4800), 2400));
  return new;
end $$;
revoke execute on function handle_new_user() from public, anon, authenticated;

-- Objectifs : suivi de l'avancement (cible / réalisé)
alter table objectives add column unit text;

-- ───────── Prestataires externes (freelances, sous-traitants, fournisseurs) ─────────
create table providers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  specialty text,
  contact_name text,
  phone text,
  email text,
  city text,
  rate_ht bigint check (rate_ht >= 0),          -- tarif de référence, FCFA HT
  rate_unit text not null default 'jour' check (rate_unit in ('heure', 'jour', 'forfait', 'unite')),
  rating smallint check (rating between 1 and 5),
  note text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table providers enable row level security;
-- Visibles des responsables et des profils finance ; tarif inclus (donnée de pilotage).
create policy providers_read on providers for select to authenticated using (is_manager() or finance_read());
create policy providers_write on providers for all to authenticated
  using (is_manager() or finance_write()) with check (is_manager() or finance_write());

-- Une dépense (coût direct) peut être rattachée au prestataire qui l'a facturée
alter table direct_costs add column provider_id uuid references providers(id) on delete set null;
create index direct_costs_provider on direct_costs(provider_id);

-- Un prestataire peut être affecté à une tâche (sous-traitance)
alter table tasks add column provider_id uuid references providers(id) on delete set null;
create index tasks_provider on tasks(provider_id);

-- Seuls les responsables confient une tâche à un prestataire (un collaborateur ne voit pas la liste)
create or replace function tasks_provider_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if ((tg_op = 'INSERT' and new.provider_id is not null) or (tg_op = 'UPDATE' and new.provider_id is distinct from old.provider_id))
     and not (is_manager() or finance_write()) then
    raise exception 'Seul un responsable peut confier une tâche à un prestataire externe.';
  end if;
  if tg_op = 'UPDATE' and new.provider_id is distinct from old.provider_id then
    insert into task_events (task_id, kind, data) values (new.id, 'prestataire',
      jsonb_build_object('avant', old.provider_id, 'apres', new.provider_id));
  end if;
  return new;
end $$;
revoke execute on function tasks_provider_guard() from public, anon, authenticated;
create trigger tasks_provider_guard before insert or update of provider_id on tasks
  for each row execute function tasks_provider_guard();
