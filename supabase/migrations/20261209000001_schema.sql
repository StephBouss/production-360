-- Production 360 — schéma principal
-- Conventions :
--   * dates stockées en UTC (timestamptz) ; périodes calculées dans le fuseau de l'agence (Africa/Libreville).
--   * montants en FCFA (XAF) entiers : bigint, jamais de flottants. Le FCFA n'a pas de subdivision.
--   * pourcentages de répartition en points de base (10000 = 100 %).
--   * HT et TTC jamais mélangés : chaque colonne porte son suffixe (_ht / _ttc).

-- gen_random_uuid() est natif (PostgreSQL ≥ 13)

-- ───────────────────────── Types ─────────────────────────
create type app_role as enum ('admin', 'manager', 'member', 'finance');
create type finance_access as enum ('none', 'read', 'write');
create type task_status as enum (
  'a_planifier', 'a_faire', 'en_cours', 'en_validation', 'en_attente_client',
  'a_corriger', 'livree', 'suspendue', 'annulee'
);
create type urgency_level as enum ('urgent', 'non_urgent');
create type importance_level as enum ('important', 'peu_important');
-- cause d'un retard / d'un retour : seule 'production' est imputable à l'exécutant
create type delay_cause as enum ('production', 'client', 'brief', 'dependance', 'autre_personne');
create type line_status as enum ('devis', 'acceptee', 'annulee');
create type deliverable_status as enum ('en_cours', 'valide', 'livre');
create type recurrence_kind as enum ('aucune', 'quotidienne', 'hebdomadaire', 'mensuelle');

-- ───────────────────────── Agence & paramètres ─────────────────────────
create table agency_settings (
  id boolean primary key default true check (id), -- une seule ligne
  name text not null default 'Mon agence',
  timezone text not null default 'Africa/Libreville',
  currency text not null default 'XAF',
  is_demo boolean not null default false,          -- true uniquement dans la base de démonstration
  urgency_threshold_hours int not null default 48 check (urgency_threshold_hours between 1 and 720),
  weekly_report_enabled boolean not null default true,
  weekly_report_dow int not null default 6 check (weekly_report_dow between 0 and 6), -- 6 = samedi
  weekly_report_hour int not null default 8 check (weekly_report_hour between 0 and 23),
  monthly_report_enabled boolean not null default true,
  monthly_report_hour int not null default 8 check (monthly_report_hour between 0 and 23),
  report_email_enabled boolean not null default false,
  report_email_recipients text[] not null default '{}', -- liste explicite, jamais « toute la direction »
  score_enabled boolean not null default false,
  score_weights jsonb not null default '{"delais":40,"premier_coup":30,"engagements":30}',
  updated_at timestamptz not null default now()
);
insert into agency_settings default values;

create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text,
  role app_role not null default 'member',
  finance finance_access not null default 'none',
  weekly_capacity_minutes int not null default 2400 check (weekly_capacity_minutes >= 0), -- 40 h
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- coût horaire interne : donnée financière, table séparée
create table profile_costs (
  profile_id uuid primary key references profiles(id) on delete cascade,
  hourly_cost_xaf bigint not null check (hourly_cost_xaf >= 0),
  updated_at timestamptz not null default now()
);

-- ───────────────────────── Clients, projets, prestations ─────────────────────────
create table clients (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact text,
  is_internal boolean not null default false,
  created_at timestamptz not null default now()
);

create table projects (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients(id),
  name text not null,
  reference text,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table service_types (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  is_internal boolean not null default false,
  active boolean not null default true,
  position int not null default 0
);

-- ligne de prestation = référence commerciale unique
create table service_lines (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  service_type_id uuid not null references service_types(id),
  label text not null,
  status line_status not null default 'devis',
  accepted_at timestamptz,
  billable boolean not null default true,
  sales_owner_id uuid references profiles(id), -- apport commercial (distinct de la production)
  created_at timestamptz not null default now()
);

-- montant de la ligne : finance uniquement
create table service_line_amounts (
  service_line_id uuid primary key references service_lines(id) on delete cascade,
  amount_ht bigint not null check (amount_ht >= 0),
  costs_complete boolean not null default false, -- les coûts directs sont-ils tous saisis ?
  updated_at timestamptz not null default now()
);

create table deliverables (
  id uuid primary key default gen_random_uuid(),
  service_line_id uuid not null references service_lines(id) on delete cascade,
  title text not null,
  status deliverable_status not null default 'en_cours',
  validated_at timestamptz,
  validated_by uuid references profiles(id),
  delivered_at timestamptz,
  delivered_by uuid references profiles(id),
  delivery_proof text,
  created_at timestamptz not null default now()
);

-- part du montant de la ligne attribuée au livrable : finance uniquement
create table deliverable_values (
  deliverable_id uuid primary key references deliverables(id) on delete cascade,
  value_ht bigint not null check (value_ht >= 0)
);

-- répartition de la contribution de production entre personnes
create table contribution_splits (
  id uuid primary key default gen_random_uuid(),
  deliverable_id uuid not null references deliverables(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  share_bp int not null check (share_bp > 0 and share_bp <= 10000),
  validated_by uuid references profiles(id),
  validated_at timestamptz,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  unique (deliverable_id, profile_id)
);

create table contribution_split_history (
  id bigint generated always as identity primary key,
  deliverable_id uuid not null,
  profile_id uuid not null,
  old_share_bp int,
  new_share_bp int,
  validated boolean,
  actor_id uuid default auth.uid(),
  at timestamptz not null default now()
);

-- ───────────────────────── Finances ─────────────────────────
create table invoices (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  number text not null unique,
  is_credit_note boolean not null default false, -- avoir
  amount_ht bigint not null check (amount_ht >= 0),
  tax_amount bigint not null default 0 check (tax_amount >= 0),
  issued_on date not null,
  note text,
  created_at timestamptz not null default now()
);

create table payments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  invoice_id uuid references invoices(id),
  is_refund boolean not null default false, -- remboursement
  amount_ttc bigint not null check (amount_ttc > 0), -- un encaissement est un montant TTC
  received_on date not null,
  note text,
  created_at timestamptz not null default now()
);

create table direct_costs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  service_line_id uuid references service_lines(id),
  label text not null,
  amount_ht bigint not null check (amount_ht >= 0),
  incurred_on date not null,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Tâches ─────────────────────────
create table tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) > 0),
  project_id uuid references projects(id),
  service_line_id uuid references service_lines(id),
  deliverable_id uuid references deliverables(id),
  requester text,
  received_at timestamptz not null default now(),
  brief text,
  assignee_id uuid references profiles(id),
  created_by uuid references profiles(id) default auth.uid(),
  due_initial timestamptz,           -- jamais modifiée une fois fixée
  due_revised timestamptz,
  due_change_reason text,
  delay_cause delay_cause,           -- cause d'un éventuel retard (non imputable si ≠ production)
  estimate_minutes int check (estimate_minutes >= 0),
  points int check (points in (1, 2, 3, 5, 8)),
  urgency urgency_level,
  importance importance_level,
  status task_status not null default 'a_faire',
  blocked boolean not null default false,
  blocked_reason text,
  waiting_on text,                   -- personne dont on attend une action
  is_internal boolean not null default false,
  work_done_at timestamptz,          -- fin du travail par l'exécutant
  submitted_at timestamptz,          -- soumission pour validation
  internal_validated_at timestamptz, -- validation interne
  internal_validated_by uuid references profiles(id),
  delivered_at timestamptz,          -- livraison finale
  delivered_by uuid references profiles(id),
  delivery_proof text,
  return_cause delay_cause,          -- renseignée lors d'un passage à « À corriger »
  recurrence recurrence_kind not null default 'aucune',
  recurrence_parent_id uuid references tasks(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on tasks (assignee_id);
create index on tasks (status);
create index on tasks (project_id);

create table task_contributors (
  task_id uuid not null references tasks(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  primary key (task_id, profile_id)
);

create table task_checklist (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  label text not null,
  done boolean not null default false,
  position int not null default 0
);

create table task_dependencies (
  task_id uuid not null references tasks(id) on delete cascade,
  depends_on_id uuid not null references tasks(id) on delete cascade,
  primary key (task_id, depends_on_id),
  check (task_id <> depends_on_id)
);

create table task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  author_id uuid references profiles(id) default auth.uid(),
  body text not null,
  created_at timestamptz not null default now()
);

create table task_links (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  label text not null,
  url text not null,
  version int not null default 1,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table task_files (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  storage_path text not null unique,
  name text not null,
  created_by uuid references profiles(id) default auth.uid(),
  created_at timestamptz not null default now()
);

create table task_returns (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  cause delay_cause not null,
  at timestamptz not null default now(),
  actor_id uuid default auth.uid()
);

create table task_events (
  id bigint generated always as identity primary key,
  task_id uuid not null references tasks(id) on delete cascade,
  actor_id uuid default auth.uid(),
  kind text not null,
  data jsonb not null default '{}',
  at timestamptz not null default now()
);
create index on task_events (task_id, at);

create table time_entries (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  profile_id uuid not null references profiles(id) default auth.uid(),
  minutes int not null check (minutes > 0 and minutes <= 1440),
  spent_on date not null,
  note text,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Évaluations & objectifs ─────────────────────────
create table evaluations (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id),
  author_id uuid not null references profiles(id) default auth.uid(),
  period_start date not null,
  period_end date not null,
  strengths text,
  difficulties text,
  actions text,
  created_at timestamptz not null default now()
);

create table objectives (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references profiles(id), -- null = objectif d'équipe
  label text not null,
  target numeric(12,2),
  current numeric(12,2),
  period_start date not null,
  period_end date not null,
  created_at timestamptz not null default now()
);

-- ───────────────────────── Rapports & journal ─────────────────────────
create table reports (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('hebdo', 'mensuel')),
  scope text not null check (scope in ('equipe', 'personnel')),
  profile_id uuid references profiles(id),
  period_start timestamptz not null,
  period_end timestamptz not null,
  revision int not null default 1,
  revision_note text,
  data jsonb not null,
  generated_at timestamptz not null default now(),
  generated_by text not null default 'auto',
  check ((scope = 'personnel') = (profile_id is not null))
);
-- un instantané par (type, portée, personne, période, révision) : pas de doublon
create unique index reports_unique on reports
  (kind, scope, coalesce(profile_id, '00000000-0000-0000-0000-000000000000'::uuid), period_start, revision);

create table job_runs (
  id bigint generated always as identity primary key,
  job text not null,
  period_start timestamptz,
  status text not null check (status in ('succes', 'ignore', 'erreur')),
  message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
