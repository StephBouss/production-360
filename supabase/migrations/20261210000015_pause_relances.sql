-- Pause du temps pendant la vérification interne et la validation client, date de retour attendue,
-- relances (le jour du retour puis tous les 2 jours) et abonnements aux notifications du téléphone.

-- 1. Pause : l'échéance ne s'écoule pas pendant « en_validation » et « en_attente_client ».
--    paused_seconds cumule les pauses terminées, paused_since date la pause en cours.
alter table tasks
  add column paused_seconds bigint not null default 0 check (paused_seconds >= 0),
  add column paused_since timestamptz,
  add column return_expected_on date,
  add column return_set_by uuid references profiles(id) on delete set null;

create or replace function tasks_pause() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  was_waiting boolean := tg_op = 'UPDATE' and old.status in ('en_validation', 'en_attente_client');
  is_waiting boolean := new.status in ('en_validation', 'en_attente_client');
begin
  if tg_op = 'UPDATE' then
    -- ces colonnes ne se modifient que par ce déclencheur
    new.paused_seconds := old.paused_seconds;
    new.paused_since := old.paused_since;
  else
    new.paused_seconds := 0;
    new.paused_since := null;
  end if;
  if is_waiting and not was_waiting then
    new.paused_since := now();
  elsif was_waiting and not is_waiting then
    new.paused_seconds := new.paused_seconds + greatest(0, floor(extract(epoch from now() - coalesce(old.paused_since, now()))))::bigint;
    new.paused_since := null;
  end if;
  -- la date de retour ne vaut que pour l'étape d'attente en cours
  if not is_waiting or (tg_op = 'UPDATE' and new.status is distinct from old.status) then
    new.return_expected_on := null;
  end if;
  if new.return_expected_on is null then
    new.return_set_by := null;
  elsif tg_op = 'INSERT' or new.return_expected_on is distinct from old.return_expected_on then
    new.return_set_by := auth.uid();
  else
    new.return_set_by := old.return_set_by;
  end if;
  return new;
end $$;
revoke execute on function tasks_pause() from public, anon, authenticated;

-- Reprise de l'historique : pauses passées et pause en cours, d'après les changements de statut.
-- (déclencheurs suspendus : la reprise ne doit ni dater les tâches ni créer d'événement)
alter table tasks disable trigger user;
with ev as (
  select e.task_id, e.at, e.data->>'apres' as apres,
         lead(e.at) over (partition by e.task_id order by e.at) as next_at
  from task_events e where e.kind = 'statut' and e.data ? 'apres'
), sums as (
  select task_id,
    coalesce(sum(extract(epoch from next_at - at)) filter (where apres in ('en_validation', 'en_attente_client') and next_at is not null), 0) as done_s,
    max(at) filter (where next_at is null and apres in ('en_validation', 'en_attente_client')) as open_at
  from ev group by task_id
)
update tasks t set
  paused_seconds = floor(s.done_s)::bigint,
  paused_since = case when t.status in ('en_validation', 'en_attente_client') then coalesce(s.open_at, t.updated_at) end
from sums s where s.task_id = t.id;
update tasks set paused_since = updated_at
where status in ('en_validation', 'en_attente_client') and paused_since is null;
alter table tasks enable trigger user;
create trigger tasks_pause before insert or update on tasks for each row execute function tasks_pause();

-- Les retards du rapport ignorent les tâches en attente et tiennent compte des pauses.
create or replace function build_report(p_kind text, p_start timestamptz, p_end timestamptz, p_profile uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
with t as (select * from tasks where p_profile is null or assignee_id = p_profile),
     prev as (select p_start - (p_end - p_start) as s)
select jsonb_build_object(
  'type', p_kind,
  'fuseau', agency_tz(),
  'periode', jsonb_build_object('debut', p_start, 'fin_exclue', p_end),
  'indicateurs', compute_stats(p_start, p_end, p_profile),
  'periode_precedente', compute_stats((select s from prev), p_start, p_profile),
  'terminees', (select coalesce(jsonb_agg(task_row(t) order by coalesce(t.internal_validated_at, t.delivered_at)), '[]') from t
                where coalesce(t.internal_validated_at, t.delivered_at) >= p_start and coalesce(t.internal_validated_at, t.delivered_at) < p_end),
  'en_cours', (select coalesce(jsonb_agg(task_row(t) order by coalesce(t.due_revised, t.due_initial) nulls last), '[]') from t
               where t.status in ('a_planifier', 'a_faire', 'en_cours', 'a_corriger') and t.created_at < p_end),
  'retard_ou_bloquees', (select coalesce(jsonb_agg(task_row(t)), '[]') from t
               where t.status not in ('livree', 'annulee', 'suspendue') and t.internal_validated_at is null
                 and (t.blocked or (t.status not in ('en_validation', 'en_attente_client')
                   and coalesce(t.due_revised, t.due_initial) + make_interval(secs => t.paused_seconds) < p_end))),
  'attentes_validation', (select coalesce(jsonb_agg(task_row(t)), '[]') from t where t.status in ('en_validation', 'en_attente_client')),
  'difficultes', (select coalesce(jsonb_agg(jsonb_build_object('titre', t.title, 'motif', t.blocked_reason, 'attente_de', t.waiting_on)), '[]')
                  from t where t.blocked and t.status not in ('livree', 'annulee')),
  'priorites_suivantes', (select coalesce(jsonb_agg(task_row(x)), '[]') from (
      select * from t where t.status not in ('livree', 'annulee', 'suspendue') and t.importance = 'important'
      order by coalesce(t.due_revised, t.due_initial) nulls last limit 8) x),
  'par_prestation', case when p_kind = 'mensuel' then (select coalesce(jsonb_agg(row_to_json(z)), '[]') from (
      select coalesce(st.name, 'Non rattaché') as prestation, count(*) as terminees, coalesce(sum(t.points), 0) as points,
             coalesce(sum((select sum(minutes) from time_entries te where te.task_id = t.id)), 0) as minutes
      from t left join service_lines l on l.id = t.service_line_id left join service_types st on st.id = l.service_type_id
      where coalesce(t.internal_validated_at, t.delivered_at) >= p_start and coalesce(t.internal_validated_at, t.delivered_at) < p_end
      group by 1 order by 2 desc) z) end,
  'par_client', case when p_kind = 'mensuel' then (select coalesce(jsonb_agg(row_to_json(z)), '[]') from (
      select coalesce(c.name, 'Sans client') as client, coalesce(pr.name, 'Sans projet') as projet, count(*) as terminees
      from t left join projects pr on pr.id = t.project_id left join clients c on c.id = coalesce(pr.client_id, t.client_id)
      where coalesce(t.internal_validated_at, t.delivered_at) >= p_start and coalesce(t.internal_validated_at, t.delivered_at) < p_end
      group by 1, 2 order by 3 desc) z) end,
  'par_personne', case when p_kind = 'mensuel' and p_profile is null then (select coalesce(jsonb_agg(
      jsonb_build_object('profil', p.full_name, 'indicateurs', compute_stats(p_start, p_end, p.id)) order by p.full_name), '[]')
      from profiles p where p.active and p.role <> 'finance') end,
  'donnees_manquantes', jsonb_build_object(
      'a_qualifier', (select count(*) from t where t.status not in ('livree', 'annulee') and (t.importance is null)),
      'sans_estimation', (select count(*) from t where t.status not in ('livree', 'annulee') and t.estimate_minutes is null),
      'sans_echeance', (select count(*) from t where t.status not in ('livree', 'annulee') and t.due_initial is null)),
  'objectifs', (select coalesce(jsonb_agg(row_to_json(o)), '[]') from (
      select label, target, current from objectives where period_start < (p_end at time zone agency_tz())::date
        and period_end >= (p_start at time zone agency_tz())::date and (profile_id is null or profile_id = p_profile)) o)
)
$$;
revoke execute on function build_report(text, timestamptz, timestamptz, uuid) from public, anon, authenticated;

-- 2. Notifications (relances) : visibles et marquables comme lues par leur seul destinataire.
create table notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  task_id uuid references tasks(id) on delete cascade,
  kind text not null default 'relance_retour',
  title text not null,
  body text,
  due_on date,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  pushed_at timestamptz,
  unique (task_id, profile_id, kind, due_on)
);
create index notifications_profile on notifications (profile_id, created_at desc);
alter table notifications enable row level security;
create policy notifications_read on notifications for select to authenticated using (profile_id = auth.uid());
create policy notifications_mark on notifications for update to authenticated using (profile_id = auth.uid()) with check (profile_id = auth.uid());
revoke insert, delete on notifications from authenticated;
revoke update on notifications from authenticated;
grant update (read_at) on notifications to authenticated;

-- 3. Abonnements aux notifications du téléphone (Web Push), un par appareil.
create table push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null default auth.uid() references profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
create policy push_own on push_subscriptions for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());

-- 4. Relances : le jour de la date de retour, puis tous les 2 jours, à partir de 8 h (heure de l'agence).
create or replace function run_return_reminders(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path = public as $$
declare
  tz text := coalesce((select timezone from agency_settings limit 1), 'Africa/Libreville');
  local_ts timestamp := p_now at time zone tz;
  today date := local_ts::date;
  n integer;
begin
  if extract(hour from local_ts) < 8 then return 0; end if;
  insert into notifications (profile_id, task_id, kind, title, body, due_on)
  select coalesce(t.return_set_by, t.created_by), t.id, 'relance_retour',
         'Relance : ' || t.title,
         case when t.status = 'en_validation' then 'Vérification interne' else 'Validation client' end
           || case when today = t.return_expected_on then ' : retour attendu aujourd''hui.'
                   else ' : retour attendu le ' || to_char(t.return_expected_on, 'DD/MM') || ', '
                        || (today - t.return_expected_on) || ' jours de retard.' end,
         today
  from tasks t
  where t.status in ('en_validation', 'en_attente_client')
    and t.return_expected_on is not null
    and today >= t.return_expected_on
    and (today - t.return_expected_on) % 2 = 0
    and coalesce(t.return_set_by, t.created_by) is not null
  on conflict do nothing;
  get diagnostics n = row_count;
  if n > 0 then
    insert into job_runs (job, status, message, finished_at)
    values ('relances_retour', 'succes', n || ' relance(s)', now());
  end if;
  return n;
end $$;
revoke execute on function run_return_reminders(timestamptz) from public, anon, authenticated;
