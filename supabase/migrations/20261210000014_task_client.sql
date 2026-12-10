-- Le client devient une information directe de la tâche (le projet reste facultatif)
alter table tasks add column client_id uuid references clients(id);
create index tasks_client on tasks(client_id);
update tasks t set client_id = p.client_id from projects p where p.id = t.project_id and t.client_id is null;

-- Une tâche rattachée à un projet ou une campagne prend toujours le client de ce projet
create or replace function tasks_client_sync() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is not null then
    select client_id into new.client_id from projects where id = new.project_id;
  end if;
  return new;
end $$;
revoke execute on function tasks_client_sync() from public, anon, authenticated;
create trigger tasks_client_sync before insert or update of project_id, client_id on tasks
  for each row execute function tasks_client_sync();

-- L'occurrence suivante d'une tâche récurrente garde le client
create or replace function tasks_after() returns trigger
language plpgsql security definer set search_path = public as $$
declare step interval;
begin
  if tg_op = 'INSERT' then
    insert into task_events (task_id, kind, data) values (new.id, 'creation', jsonb_build_object('titre', new.title));
    return new;
  end if;
  -- tâche récurrente simple : l'occurrence suivante est créée à la livraison (jamais supprimée automatiquement)
  if new.status = 'livree' and old.status <> 'livree' and new.recurrence <> 'aucune' then
    step := case new.recurrence when 'quotidienne' then interval '1 day'
                                when 'hebdomadaire' then interval '7 days' else interval '1 month' end;
    insert into tasks (title, client_id, project_id, service_line_id, requester, brief, assignee_id, created_by,
      due_initial, estimate_minutes, points, importance, status, is_internal, recurrence, recurrence_parent_id)
    values (new.title, new.client_id, new.project_id, new.service_line_id, new.requester, new.brief, new.assignee_id, new.created_by,
      coalesce(new.due_revised, new.due_initial, now()) + step, new.estimate_minutes, new.points, new.importance,
      'a_faire', new.is_internal, new.recurrence, coalesce(new.recurrence_parent_id, new.id));
  end if;
  return new;
end $$;

-- Rapports : client de la tâche, même sans projet
create or replace function task_row(tk tasks) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', tk.id, 'titre', tk.title, 'statut', tk.status,
    'responsable', (select full_name from profiles where id = tk.assignee_id),
    'projet', (select name from projects where id = tk.project_id),
    'client', (select name from clients where id = coalesce((select client_id from projects where id = tk.project_id), tk.client_id)),
    'echeance', coalesce(tk.due_revised, tk.due_initial),
    'bloquee', tk.blocked, 'motif_blocage', tk.blocked_reason, 'attente_de', tk.waiting_on,
    'prochaine_action', coalesce((select label from task_checklist c where c.task_id = tk.id and not c.done order by position limit 1),
      case tk.status when 'en_validation' then 'Validation interne' when 'en_attente_client' then 'Retour client'
                     when 'a_corriger' then 'Corrections' when 'a_planifier' then 'Planifier' else 'Réaliser' end))
$$;
revoke execute on function task_row(tasks) from public, anon, authenticated;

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
                 and (t.blocked or coalesce(t.due_revised, t.due_initial) < p_end)),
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
