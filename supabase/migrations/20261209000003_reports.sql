-- Production 360 — rapports hebdomadaires et mensuels (instantanés côté serveur)
--
-- Définitions des indicateurs (identiques à src/lib/metrics.ts) :
--   terminée        : validée en interne (ou livrée) dans la période — date = coalesce(internal_validated_at, delivered_at)
--   remise          : coalesce(submitted_at, work_done_at, delivered_at)
--   délai respecté  : remise ≤ échéance INITIALE           / tâches terminées ayant une échéance initiale
--   délai ajusté    : idem, en excluant du dénominateur les retards dont la cause n'est pas « production »
--   engagement tenu : remise ≤ échéance révisée (sinon initiale) / tâches terminées ayant une échéance
--   premier coup    : terminées sans aucun retour « À corriger » / terminées
--   Dénominateur nul → null (affiché « Non calculable »), jamais 0.

-- Les montants d'un rapport sont stockés à part, visibles des seuls profils « finance »
create table report_finance (
  report_id uuid primary key references reports(id) on delete cascade,
  data jsonb not null
);
alter table report_finance enable row level security;
create policy report_finance_read on report_finance for select to authenticated using (finance_read());
alter table reports add column emailed_at timestamptz;

create or replace function agency_tz() returns text language sql stable as $$
  select timezone from agency_settings limit 1
$$;

create or replace function ratio(num bigint, den bigint) returns numeric language sql immutable as $$
  select case when den is null or den = 0 then null else round(num::numeric / den, 4) end
$$;

-- Indicateurs de production : p_profile null = équipe (chaque tâche comptée une seule fois)
create or replace function compute_stats(p_start timestamptz, p_end timestamptz, p_profile uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
with t as (
  select tk.*, coalesce(tk.internal_validated_at, tk.delivered_at) as done_at,
         coalesce(tk.submitted_at, tk.work_done_at, tk.delivered_at) as handed_at,
         (select count(*) from task_returns r where r.task_id = tk.id) as returns_all
  from tasks tk where p_profile is null or tk.assignee_id = p_profile
), done as (
  select * from t where done_at >= p_start and done_at < p_end
), time_sum as (
  select coalesce(sum(te.minutes), 0) as minutes from time_entries te
  join tasks tk on tk.id = te.task_id
  where te.spent_on >= (p_start at time zone agency_tz())::date and te.spent_on < (p_end at time zone agency_tz())::date
    and (p_profile is null or te.profile_id = p_profile)
)
select jsonb_build_object(
  'terminees', (select count(*) from done),
  'volume_pondere', (select coalesce(sum(points), 0) from done),
  'sans_complexite', (select count(*) from done where points is null),
  'delais', jsonb_build_object(
     'num', (select count(*) from done where due_initial is not null and handed_at <= due_initial),
     'den', (select count(*) from done where due_initial is not null),
     'taux', ratio((select count(*) from done where due_initial is not null and handed_at <= due_initial),
                   (select count(*) from done where due_initial is not null))),
  'delais_ajustes', jsonb_build_object(
     'num', (select count(*) from done where due_initial is not null and handed_at <= due_initial),
     'den', (select count(*) from done where due_initial is not null
              and not (handed_at > due_initial and delay_cause is not null and delay_cause <> 'production')),
     'taux', ratio((select count(*) from done where due_initial is not null and handed_at <= due_initial),
                   (select count(*) from done where due_initial is not null
                      and not (handed_at > due_initial and delay_cause is not null and delay_cause <> 'production')))),
  'engagements', jsonb_build_object(
     'num', (select count(*) from done where coalesce(due_revised, due_initial) is not null and handed_at <= coalesce(due_revised, due_initial)),
     'den', (select count(*) from done where coalesce(due_revised, due_initial) is not null),
     'taux', ratio((select count(*) from done where coalesce(due_revised, due_initial) is not null and handed_at <= coalesce(due_revised, due_initial)),
                   (select count(*) from done where coalesce(due_revised, due_initial) is not null))),
  'premier_coup', jsonb_build_object(
     'num', (select count(*) from done where returns_all = 0),
     'den', (select count(*) from done),
     'taux', ratio((select count(*) from done where returns_all = 0), (select count(*) from done))),
  'corrections_production', (select count(*) from task_returns r join t on t.id = r.task_id
                              where r.cause = 'production' and r.at >= p_start and r.at < p_end),
  'corrections_autres', (select count(*) from task_returns r join t on t.id = r.task_id
                          where r.cause <> 'production' and r.at >= p_start and r.at < p_end),
  'temps_prevu_min', (select coalesce(sum(estimate_minutes), 0) from done),
  'temps_reel_taches_terminees_min', (select coalesce(sum(te.minutes), 0) from time_entries te join done on done.id = te.task_id),
  'temps_saisi_periode_min', (select minutes from time_sum),
  'bloquees', (select count(*) from t where blocked and status not in ('livree', 'annulee')),
  'ouvertes', (select count(*) from t where status not in ('livree', 'annulee', 'suspendue'))
)
$$;

-- Indicateurs financiers : quatre montants distincts, jamais additionnés
create or replace function compute_finance(p_start timestamptz, p_end timestamptz)
returns jsonb language sql stable security definer set search_path = public as $$
with d0 as (select (p_start at time zone agency_tz())::date as ds, (p_end at time zone agency_tz())::date as de),
delivered as (
  select d.id, d.service_line_id, coalesce(v.value_ht, 0) as value_ht, v.value_ht is null as missing_value
  from deliverables d left join deliverable_values v on v.deliverable_id = d.id
  where d.status = 'livre' and d.delivered_at >= p_start and d.delivered_at < p_end
),
internal_cost as (
  select coalesce(sum(te.minutes * pc.hourly_cost_xaf / 60), 0) as amount, count(*) filter (where pc.profile_id is null) as missing
  from time_entries te left join profile_costs pc on pc.profile_id = te.profile_id, d0
  where te.spent_on >= d0.ds and te.spent_on < d0.de
),
direct as (select coalesce(sum(amount_ht), 0) as amount from direct_costs, d0 where incurred_on >= d0.ds and incurred_on < d0.de),
livre as (select coalesce(sum(value_ht), 0) as amount from delivered),
incomplete as (
  select (select missing from internal_cost) > 0
      or exists (select 1 from delivered where missing_value)
      or exists (select 1 from delivered dl left join service_line_amounts a on a.service_line_id = dl.service_line_id
                 where not coalesce(a.costs_complete, false)) as flag
)
select jsonb_build_object(
  'devise', 'XAF',
  'commande_ht', (select coalesce(sum(a.amount_ht), 0) from service_lines l join service_line_amounts a on a.service_line_id = l.id
                  where l.status = 'acceptee' and l.accepted_at >= p_start and l.accepted_at < p_end),
  'livre_ht', (select amount from livre),
  'facture_ht', (select coalesce(sum(case when is_credit_note then -amount_ht else amount_ht end), 0) from invoices, d0
                 where issued_on >= d0.ds and issued_on < d0.de),
  'facture_ttc', (select coalesce(sum(case when is_credit_note then -(amount_ht + tax_amount) else amount_ht + tax_amount end), 0)
                  from invoices, d0 where issued_on >= d0.ds and issued_on < d0.de),
  'encaisse_ttc', (select coalesce(sum(case when is_refund then -amount_ttc else amount_ttc end), 0) from payments, d0
                   where received_on >= d0.ds and received_on < d0.de),
  'couts_directs_ht', (select amount from direct),
  'couts_internes', (select amount from internal_cost),
  'marge_estimee', (select amount from livre) - (select amount from direct) - (select amount from internal_cost),
  'marge_incomplete', (select flag from incomplete),
  'non_attribue_ht', (select coalesce(sum(dl.value_ht - coalesce((select sum(dl.value_ht * s.share_bp / 10000)
                        from contribution_splits s where s.deliverable_id = dl.id), 0)), 0) from delivered dl),
  'contributions', (select coalesce(jsonb_agg(jsonb_build_object('profil', p.full_name, 'montant', x.amount) order by x.amount desc), '[]')
     from (select s.profile_id, sum(dl.value_ht * s.share_bp / 10000) as amount
           from delivered dl join contribution_splits s on s.deliverable_id = dl.id group by s.profile_id) x
     join profiles p on p.id = x.profile_id)
)
$$;

create or replace function task_row(tk tasks) returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', tk.id, 'titre', tk.title, 'statut', tk.status,
    'responsable', (select full_name from profiles where id = tk.assignee_id),
    'projet', (select name from projects where id = tk.project_id),
    'echeance', coalesce(tk.due_revised, tk.due_initial),
    'bloquee', tk.blocked, 'motif_blocage', tk.blocked_reason, 'attente_de', tk.waiting_on,
    'prochaine_action', coalesce((select label from task_checklist c where c.task_id = tk.id and not c.done order by position limit 1),
      case tk.status when 'en_validation' then 'Validation interne' when 'en_attente_client' then 'Retour client'
                     when 'a_corriger' then 'Corrections' when 'a_planifier' then 'Planifier' else 'Réaliser' end))
$$;

-- Contenu d'un rapport (p_profile null = équipe)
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
      from t left join projects pr on pr.id = t.project_id left join clients c on c.id = pr.client_id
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

create or replace function personal_finance(p_start timestamptz, p_end timestamptz, p_profile uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('contribution_xaf', coalesce(sum(v.value_ht * s.share_bp / 10000), 0))
  from contribution_splits s join deliverables d on d.id = s.deliverable_id and d.status = 'livre'
  join deliverable_values v on v.deliverable_id = d.id
  where s.profile_id = p_profile and d.delivered_at >= p_start and d.delivered_at < p_end
$$;

-- Génère l'ensemble équipe + personnels pour une période.
-- p_revision_note null  → mode automatique : rien n'est créé si la période existe déjà (pas de doublon).
-- p_revision_note donné → révision identifiable (revision + 1), l'instantané précédent est conservé.
create or replace function generate_reports(p_kind text, p_start timestamptz, p_end timestamptz,
                                            p_by text default 'auto', p_revision_note text default null)
returns int language plpgsql security definer set search_path = public as $$
declare rev int; rid uuid; prof record; n int := 0;
begin
  perform pg_advisory_xact_lock(hashtext(p_kind || p_start::text));
  select max(revision) into rev from reports where kind = p_kind and scope = 'equipe' and period_start = p_start;
  if rev is not null and p_revision_note is null then return 0; end if;
  rev := coalesce(rev, 0) + 1;

  insert into reports (kind, scope, period_start, period_end, revision, revision_note, data, generated_by)
    values (p_kind, 'equipe', p_start, p_end, rev, p_revision_note, build_report(p_kind, p_start, p_end), p_by)
    returning id into rid;
  insert into report_finance values (rid, compute_finance(p_start, p_end));
  n := 1;
  for prof in select id from profiles where active and role <> 'finance' loop
    insert into reports (kind, scope, profile_id, period_start, period_end, revision, revision_note, data, generated_by)
      values (p_kind, 'personnel', prof.id, p_start, p_end, rev, p_revision_note,
              build_report(p_kind, p_start, p_end, prof.id) || jsonb_build_object('finance_perso', personal_finance(p_start, p_end, prof.id)),
              p_by);
    n := n + 1;
  end loop;
  return n;
end $$;

-- Périodes dues à une date donnée, dans le fuseau de l'agence
create or replace function weekly_period(p_now timestamptz default now())
returns table (period_start timestamptz, period_end timestamptz, due boolean)
language plpgsql stable set search_path = public as $$
declare cfg agency_settings; l timestamp; end_l timestamp;
begin
  select * into cfg from agency_settings limit 1;
  l := p_now at time zone cfg.timezone;
  end_l := date_trunc('day', l) - make_interval(days => ((extract(dow from l)::int - cfg.weekly_report_dow + 7) % 7));
  if l < end_l + make_interval(hours => cfg.weekly_report_hour) then
    end_l := end_l - interval '7 days'; -- l'heure de génération n'est pas encore atteinte : période précédente
  end if;
  period_end := end_l at time zone cfg.timezone;
  period_start := (end_l - interval '7 days') at time zone cfg.timezone;
  due := true;
  return next;
end $$;

create or replace function monthly_period(p_now timestamptz default now())
returns table (period_start timestamptz, period_end timestamptz)
language plpgsql stable set search_path = public as $$
declare cfg agency_settings; l timestamp; end_l timestamp;
begin
  select * into cfg from agency_settings limit 1;
  l := p_now at time zone cfg.timezone;
  end_l := date_trunc('month', l);
  if l < end_l + make_interval(hours => cfg.monthly_report_hour) then end_l := end_l - interval '1 month'; end if;
  period_end := end_l at time zone cfg.timezone;
  period_start := (end_l - interval '1 month') at time zone cfg.timezone;
  return next;
end $$;

-- Point d'entrée du planificateur (appelé toutes les heures). Rattrape une période manquée, sans doublon.
create or replace function run_scheduled_reports(p_now timestamptz default now())
returns void language plpgsql security definer set search_path = public as $$
declare cfg agency_settings; w record; m record; n int;
begin
  select * into cfg from agency_settings limit 1;
  if cfg.weekly_report_enabled then
    select * into w from weekly_period(p_now);
    begin
      n := generate_reports('hebdo', w.period_start, w.period_end);
      insert into job_runs (job, period_start, status, message, finished_at)
        values ('rapport_hebdo', w.period_start, case when n > 0 then 'succes' else 'ignore' end,
                case when n > 0 then n || ' rapport(s) générés' else 'déjà généré' end, now());
    exception when others then
      insert into job_runs (job, period_start, status, message, finished_at) values ('rapport_hebdo', w.period_start, 'erreur', sqlerrm, now());
    end;
  end if;
  if cfg.monthly_report_enabled then
    select * into m from monthly_period(p_now);
    begin
      n := generate_reports('mensuel', m.period_start, m.period_end);
      insert into job_runs (job, period_start, status, message, finished_at)
        values ('rapport_mensuel', m.period_start, case when n > 0 then 'succes' else 'ignore' end,
                case when n > 0 then n || ' rapport(s) générés' else 'déjà généré' end, now());
    exception when others then
      insert into job_runs (job, period_start, status, message, finished_at) values ('rapport_mensuel', m.period_start, 'erreur', sqlerrm, now());
    end;
  end if;
  -- le journal ne garde pas les passages « ignoré » au-delà de 30 jours
  delete from job_runs where status = 'ignore' and started_at < p_now - interval '30 days';
end $$;
revoke execute on function run_scheduled_reports(timestamptz) from public, anon, authenticated;
revoke execute on function generate_reports(text, timestamptz, timestamptz, text, text) from public, anon, authenticated;

-- Révision manuelle (responsable) : crée un nouvel instantané identifiable
create or replace function regenerate_report(p_kind text, p_start timestamptz, p_note text)
returns int language plpgsql security definer set search_path = public as $$
declare e timestamptz;
begin
  if not is_manager() then raise exception 'Réservé au responsable.'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Indiquez le motif de la révision.'; end if;
  select period_end into e from reports where kind = p_kind and period_start = p_start and scope = 'equipe' limit 1;
  if e is null then
    -- première génération manuelle d'une période (ex. mois en cours)
    e := case p_kind when 'hebdo' then p_start + interval '7 days'
                     else ((p_start at time zone agency_tz()) + interval '1 month') at time zone agency_tz() end;
    return generate_reports(p_kind, p_start, e, 'manuel:' || auth.uid(), null);
  end if;
  return generate_reports(p_kind, p_start, e, 'manuel:' || auth.uid(), p_note);
end $$;
