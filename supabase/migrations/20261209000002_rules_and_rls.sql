-- Production 360 — règles métier (triggers) et autorisations (RLS)

-- ───────────────────────── Fonctions d'autorisation ─────────────────────────
create or replace function my_role() returns app_role
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and active
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() = 'admin', false)
$$;

-- responsable production ou administrateur
create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('admin', 'manager'), false)
$$;

create or replace function finance_read() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select finance in ('read', 'write') from profiles where id = auth.uid() and active), false)
$$;

create or replace function finance_write() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select finance = 'write' from profiles where id = auth.uid() and active), false)
$$;

-- la personne courante peut-elle voir la tâche ?
create or replace function can_see_task(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager() or my_role() = 'finance' or exists (
    select 1 from tasks where id = t and (assignee_id = auth.uid() or created_by = auth.uid()
      or exists (select 1 from task_contributors c where c.task_id = t and c.profile_id = auth.uid())))
$$;

create or replace function can_edit_task(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager() or exists (
    select 1 from tasks where id = t and (assignee_id = auth.uid() or created_by = auth.uid()
      or exists (select 1 from task_contributors c where c.task_id = t and c.profile_id = auth.uid())))
$$;

-- ───────────────────────── Création du profil à l'inscription ─────────────────────────
-- Le premier compte devient administrateur avec droits financiers complets.
create or replace function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare first boolean;
begin
  select not exists (select 1 from profiles) into first;
  insert into profiles (id, full_name, email, role, finance)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), new.email,
          case when first then 'admin'::app_role else 'member'::app_role end,
          case when first then 'write'::finance_access else 'none'::finance_access end);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- Seul un administrateur change rôle, droits financiers ou statut actif
create or replace function profiles_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (new.role, new.finance, new.active) is distinct from (old.role, old.finance, old.active) and not is_admin() then
    raise exception 'Seul un administrateur peut modifier les rôles et droits.';
  end if;
  return new;
end $$;
create trigger profiles_guard before update on profiles for each row execute function profiles_guard();

-- ───────────────────────── Règles des tâches ─────────────────────────
create or replace function tasks_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();

  if tg_op = 'INSERT' then
    if new.status = 'livree' then
      raise exception 'Une tâche ne peut pas être créée directement « Livrée ».';
    end if;
    if new.internal_validated_at is not null and not is_manager() then
      raise exception 'Validation interne réservée au responsable.';
    end if;
    return new;
  end if;

  -- échéance initiale conservée
  if old.due_initial is not null and new.due_initial is distinct from old.due_initial then
    raise exception 'L''échéance initiale ne peut pas être modifiée. Utilisez l''échéance révisée.';
  end if;
  if new.due_revised is distinct from old.due_revised then
    if new.due_revised is not null and coalesce(trim(new.due_change_reason), '') = '' then
      raise exception 'Un motif est obligatoire pour réviser l''échéance.';
    end if;
    insert into task_events (task_id, kind, data) values (new.id, 'echeance_revisee',
      jsonb_build_object('avant', old.due_revised, 'apres', new.due_revised, 'motif', new.due_change_reason));
  end if;

  -- validation interne : réservée au responsable / admin
  if new.internal_validated_at is distinct from old.internal_validated_at then
    if not is_manager() then raise exception 'Validation interne réservée au responsable.'; end if;
    if new.internal_validated_at is not null then
      new.internal_validated_by := auth.uid();
      insert into task_events (task_id, kind) values (new.id, 'validation_interne');
    end if;
  end if;

  if new.status is distinct from old.status then
    -- livraison finale : preuve ou validation interne + droit du responsable
    if new.status = 'livree' then
      if not is_manager() then raise exception 'Seul un responsable peut déclarer une tâche livrée.'; end if;
      if new.internal_validated_at is null and coalesce(trim(new.delivery_proof), '') = '' then
        raise exception 'Livraison impossible sans validation interne ou preuve de livraison.';
      end if;
      new.delivered_at := coalesce(new.delivered_at, now());
      new.delivered_by := auth.uid();
    end if;
    if new.status = 'en_validation' then
      new.work_done_at := coalesce(new.work_done_at, now());
      new.submitted_at := now();
    end if;
    if new.status = 'a_corriger' then
      if new.return_cause is null then
        raise exception 'Indiquez la cause du retour en correction.';
      end if;
      insert into task_returns (task_id, cause) values (new.id, new.return_cause);
    end if;
    insert into task_events (task_id, kind, data) values (new.id, 'statut',
      jsonb_build_object('avant', old.status, 'apres', new.status));
  end if;

  if new.assignee_id is distinct from old.assignee_id then
    insert into task_events (task_id, kind, data) values (new.id, 'affectation',
      jsonb_build_object('avant', old.assignee_id, 'apres', new.assignee_id));
  end if;
  if new.blocked is distinct from old.blocked then
    insert into task_events (task_id, kind, data) values (new.id, case when new.blocked then 'bloquee' else 'debloquee' end,
      jsonb_build_object('motif', new.blocked_reason, 'attente', new.waiting_on));
  end if;
  return new;
end $$;
create trigger tasks_guard before insert or update on tasks for each row execute function tasks_guard();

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
    insert into tasks (title, project_id, service_line_id, requester, brief, assignee_id, created_by,
      due_initial, estimate_minutes, points, importance, status, is_internal, recurrence, recurrence_parent_id)
    values (new.title, new.project_id, new.service_line_id, new.requester, new.brief, new.assignee_id, new.created_by,
      coalesce(new.due_revised, new.due_initial, now()) + step, new.estimate_minutes, new.points, new.importance,
      'a_faire', new.is_internal, new.recurrence, coalesce(new.recurrence_parent_id, new.id));
  end if;
  return new;
end $$;
create trigger tasks_after after insert or update on tasks for each row execute function tasks_after();

-- ───────────────────────── Règles financières ─────────────────────────
-- Les valeurs des livrables d'une ligne ne dépassent jamais le montant de la ligne.
create or replace function check_deliverable_values() returns trigger
language plpgsql security definer set search_path = public as $$
declare line uuid; total bigint; cap bigint;
begin
  select service_line_id into line from deliverables where id = new.deliverable_id;
  select coalesce(sum(v.value_ht), 0) into total
    from deliverable_values v join deliverables d on d.id = v.deliverable_id where d.service_line_id = line;
  select amount_ht into cap from service_line_amounts where service_line_id = line;
  if cap is null then raise exception 'Saisissez d''abord le montant de la prestation.'; end if;
  if total > cap then
    raise exception 'La somme des livrables (% FCFA) dépasse le montant de la prestation (% FCFA).', total, cap;
  end if;
  return new;
end $$;
create constraint trigger deliverable_values_cap after insert or update on deliverable_values
  deferrable initially deferred for each row execute function check_deliverable_values();

create or replace function check_line_amount() returns trigger
language plpgsql security definer set search_path = public as $$
declare total bigint;
begin
  select coalesce(sum(v.value_ht), 0) into total
    from deliverable_values v join deliverables d on d.id = v.deliverable_id where d.service_line_id = new.service_line_id;
  if total > new.amount_ht then
    raise exception 'Le montant ne peut pas être inférieur à la somme déjà répartie sur les livrables (% FCFA).', total;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger line_amount_check before update on service_line_amounts for each row execute function check_line_amount();

-- Répartition : total ≤ 100 %, historique conservé, validation tracée
create or replace function contribution_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare total int;
begin
  if tg_op = 'DELETE' then
    insert into contribution_split_history (deliverable_id, profile_id, old_share_bp, new_share_bp)
      values (old.deliverable_id, old.profile_id, old.share_bp, null);
    return old;
  end if;
  select coalesce(sum(share_bp), 0) into total from contribution_splits
    where deliverable_id = new.deliverable_id and id <> new.id;
  if total + new.share_bp > 10000 then
    raise exception 'La répartition dépasserait 100 %% (% %% déjà attribués).', round(total / 100.0, 2);
  end if;
  if tg_op = 'UPDATE' and new.share_bp <> old.share_bp then
    new.validated_at := null; new.validated_by := null; -- toute modification doit être revalidée
  end if;
  if new.validated_at is not null and (tg_op = 'INSERT' or old.validated_at is null) then
    if not is_manager() then raise exception 'Validation de la répartition réservée au responsable.'; end if;
    new.validated_by := auth.uid();
  end if;
  insert into contribution_split_history (deliverable_id, profile_id, old_share_bp, new_share_bp, validated)
    values (new.deliverable_id, new.profile_id, case when tg_op = 'UPDATE' then old.share_bp end, new.share_bp,
            new.validated_at is not null);
  return new;
end $$;
create trigger contribution_guard before insert or update or delete on contribution_splits
  for each row execute function contribution_guard();

-- Livraison d'un livrable : responsable + preuve ou validation
create or replace function deliverables_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status is distinct from old.status then
    if not is_manager() then raise exception 'Seul un responsable peut valider ou livrer un livrable.'; end if;
    if new.status = 'valide' then new.validated_at := coalesce(new.validated_at, now()); new.validated_by := auth.uid(); end if;
    if new.status = 'livre' then
      if new.validated_at is null and coalesce(trim(new.delivery_proof), '') = '' then
        raise exception 'Livraison impossible sans validation ou preuve.';
      end if;
      new.delivered_at := coalesce(new.delivered_at, now()); new.delivered_by := auth.uid();
    end if;
  end if;
  return new;
end $$;
create trigger deliverables_guard before update on deliverables for each row execute function deliverables_guard();

create or replace function lines_guard() returns trigger
language plpgsql as $$
begin
  if new.status = 'acceptee' and (tg_op = 'INSERT' or old.status <> 'acceptee') then
    new.accepted_at := coalesce(new.accepted_at, now());
  end if;
  return new;
end $$;
create trigger lines_guard before insert or update on service_lines for each row execute function lines_guard();

-- Contribution personnelle (accessible au collaborateur sans voir les autres montants)
create or replace function my_contribution(p_start timestamptz, p_end timestamptz)
returns table (deliverable_id uuid, title text, value_ht bigint, share_bp int, contribution_xaf bigint, delivered_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.id, d.title, v.value_ht, s.share_bp, (v.value_ht * s.share_bp) / 10000, d.delivered_at
  from contribution_splits s
  join deliverables d on d.id = s.deliverable_id and d.status = 'livre'
  join deliverable_values v on v.deliverable_id = d.id
  where s.profile_id = auth.uid() and d.delivered_at >= p_start and d.delivered_at < p_end
$$;

-- ───────────────────────── RLS ─────────────────────────
alter table agency_settings enable row level security;
alter table profiles enable row level security;
alter table profile_costs enable row level security;
alter table clients enable row level security;
alter table projects enable row level security;
alter table service_types enable row level security;
alter table service_lines enable row level security;
alter table service_line_amounts enable row level security;
alter table deliverables enable row level security;
alter table deliverable_values enable row level security;
alter table contribution_splits enable row level security;
alter table contribution_split_history enable row level security;
alter table invoices enable row level security;
alter table payments enable row level security;
alter table direct_costs enable row level security;
alter table tasks enable row level security;
alter table task_contributors enable row level security;
alter table task_checklist enable row level security;
alter table task_dependencies enable row level security;
alter table task_comments enable row level security;
alter table task_links enable row level security;
alter table task_files enable row level security;
alter table task_returns enable row level security;
alter table task_events enable row level security;
alter table time_entries enable row level security;
alter table evaluations enable row level security;
alter table objectives enable row level security;
alter table reports enable row level security;
alter table job_runs enable row level security;

-- paramètres : lecture par tous les connectés, écriture admin
create policy settings_read on agency_settings for select to authenticated using (true);
create policy settings_write on agency_settings for update to authenticated using (is_admin()) with check (is_admin());

-- profils : annuaire visible par l'équipe ; chacun modifie son nom, l'admin le reste
create policy profiles_read on profiles for select to authenticated using (true);
create policy profiles_update on profiles for update to authenticated
  using (id = auth.uid() or is_admin()) with check (id = auth.uid() or is_admin());

create policy costs_read on profile_costs for select to authenticated using (finance_read());
create policy costs_write on profile_costs for all to authenticated using (finance_write()) with check (finance_write());

-- référentiel commercial non financier : lecture équipe, écriture responsable
create policy clients_read on clients for select to authenticated using (true);
create policy clients_write on clients for all to authenticated using (is_manager() or finance_write()) with check (is_manager() or finance_write());
create policy projects_read on projects for select to authenticated using (true);
create policy projects_write on projects for all to authenticated using (is_manager() or finance_write()) with check (is_manager() or finance_write());
create policy types_read on service_types for select to authenticated using (true);
create policy types_write on service_types for all to authenticated using (is_manager()) with check (is_manager());
create policy lines_read on service_lines for select to authenticated using (true);
create policy lines_write on service_lines for all to authenticated using (is_manager() or finance_write()) with check (is_manager() or finance_write());
create policy deliv_read on deliverables for select to authenticated using (true);
create policy deliv_write on deliverables for all to authenticated using (is_manager()) with check (is_manager());

-- montants : consultation et modification séparées
create policy amounts_read on service_line_amounts for select to authenticated using (finance_read());
create policy amounts_write on service_line_amounts for all to authenticated using (finance_write()) with check (finance_write());
create policy values_read on deliverable_values for select to authenticated using (finance_read());
create policy values_write on deliverable_values for all to authenticated using (finance_write()) with check (finance_write());
create policy inv_read on invoices for select to authenticated using (finance_read());
create policy inv_write on invoices for all to authenticated using (finance_write()) with check (finance_write());
create policy pay_read on payments for select to authenticated using (finance_read());
create policy pay_write on payments for all to authenticated using (finance_write()) with check (finance_write());
create policy dc_read on direct_costs for select to authenticated using (finance_read());
create policy dc_write on direct_costs for all to authenticated using (finance_write()) with check (finance_write());

-- répartition : le collaborateur voit ses propres parts ; le responsable gère
create policy splits_read on contribution_splits for select to authenticated
  using (profile_id = auth.uid() or is_manager() or finance_read());
create policy splits_write on contribution_splits for all to authenticated using (is_manager()) with check (is_manager());
create policy splits_hist_read on contribution_split_history for select to authenticated using (is_manager() or finance_read());

-- tâches
create policy tasks_read on tasks for select to authenticated using (can_see_task(id));
create policy tasks_insert on tasks for insert to authenticated
  with check (is_manager() or (assignee_id = auth.uid() or assignee_id is null));
create policy tasks_update on tasks for update to authenticated using (can_edit_task(id)) with check (can_edit_task(id));
create policy tasks_delete on tasks for delete to authenticated using (is_admin());

-- sous-éléments d'une tâche : mêmes droits que la tâche
create policy tc_read on task_contributors for select to authenticated using (can_see_task(task_id));
create policy tc_write on task_contributors for all to authenticated using (is_manager()) with check (is_manager());
create policy chk_read on task_checklist for select to authenticated using (can_see_task(task_id));
create policy chk_write on task_checklist for all to authenticated using (can_edit_task(task_id)) with check (can_edit_task(task_id));
create policy dep_read on task_dependencies for select to authenticated using (can_see_task(task_id));
create policy dep_write on task_dependencies for all to authenticated using (can_edit_task(task_id)) with check (can_edit_task(task_id));
create policy com_read on task_comments for select to authenticated using (can_see_task(task_id));
create policy com_insert on task_comments for insert to authenticated with check (can_see_task(task_id) and author_id = auth.uid());
create policy lnk_read on task_links for select to authenticated using (can_see_task(task_id));
create policy lnk_write on task_links for insert to authenticated with check (can_edit_task(task_id));
create policy files_read on task_files for select to authenticated using (can_see_task(task_id));
create policy files_write on task_files for insert to authenticated with check (can_edit_task(task_id));
create policy ret_read on task_returns for select to authenticated using (can_see_task(task_id));
create policy ev_read on task_events for select to authenticated using (can_see_task(task_id));
-- historique : écrit uniquement par les triggers (security definer), jamais par le client

-- temps : chacun saisit son temps ; le responsable voit tout
create policy time_read on time_entries for select to authenticated
  using (profile_id = auth.uid() or is_manager() or my_role() = 'finance');
create policy time_insert on time_entries for insert to authenticated
  with check (profile_id = auth.uid() and can_see_task(task_id));
create policy time_delete on time_entries for delete to authenticated using (profile_id = auth.uid() or is_manager());

-- évaluations : confidentielles (la personne évaluée, l'auteur, l'admin)
create policy eval_read on evaluations for select to authenticated
  using (profile_id = auth.uid() or author_id = auth.uid() or is_admin());
create policy eval_write on evaluations for insert to authenticated with check (is_manager() and author_id = auth.uid());
create policy eval_update on evaluations for update to authenticated using (author_id = auth.uid()) with check (author_id = auth.uid());

create policy obj_read on objectives for select to authenticated using (profile_id is null or profile_id = auth.uid() or is_manager());
create policy obj_write on objectives for all to authenticated using (is_manager()) with check (is_manager());

-- rapports : équipe → responsables/finance ; personnel → la personne + responsables
create policy reports_read on reports for select to authenticated
  using ((scope = 'equipe' and (is_manager() or finance_read())) or (scope = 'personnel' and (profile_id = auth.uid() or is_manager())));
create policy jobs_read on job_runs for select to authenticated using (is_manager());
