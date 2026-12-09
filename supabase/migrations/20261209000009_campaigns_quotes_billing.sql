-- Campagnes et projets (conteneurs de tâches), devis, et rattachement des factures / devis aux tâches.

-- ───────── Campagnes ─────────
-- Une campagne est un « projet » de nature « campagne » ; un projet peut appartenir à une campagne.
alter table projects
  add column kind text not null default 'projet' check (kind in ('projet', 'campagne')),
  add column parent_id uuid references projects(id) on delete set null,
  add column description text,
  add column start_on date,
  add column end_on date,
  add constraint projects_dates check (start_on is null or end_on is null or end_on >= start_on),
  add constraint projects_not_self check (parent_id is null or parent_id <> id);
create index on projects (parent_id);

create or replace function projects_guard() returns trigger
language plpgsql set search_path = public as $$
declare par projects;
begin
  if new.parent_id is not null then
    if new.kind = 'campagne' then
      raise exception 'Une campagne ne peut pas être rattachée à une autre campagne.';
    end if;
    select * into par from projects where id = new.parent_id;
    if par.kind is distinct from 'campagne' then
      raise exception 'Un projet ne peut être rattaché qu''à une campagne.';
    end if;
    if par.client_id <> new.client_id then
      raise exception 'Le projet et sa campagne doivent avoir le même client.';
    end if;
  end if;
  if tg_op = 'UPDATE' and old.kind = 'campagne' and new.kind <> 'campagne'
     and exists (select 1 from projects where parent_id = new.id) then
    raise exception 'Cette campagne contient des projets : détachez-les avant d''en changer la nature.';
  end if;
  return new;
end $$;
create trigger projects_guard before insert or update on projects for each row execute function projects_guard();

-- ───────── Devis ─────────
create type quote_status as enum ('brouillon', 'envoye', 'accepte', 'refuse');
create table quotes (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id),
  number text not null unique,
  amount_ht bigint not null check (amount_ht >= 0),
  tax_amount bigint not null default 0 check (tax_amount >= 0),
  issued_on date not null,
  valid_until date,
  status quote_status not null default 'envoye',
  note text,
  created_at timestamptz not null default now()
);
create index on quotes (project_id);
alter table quotes enable row level security;
create policy quotes_read on quotes for select to authenticated using (finance_read());
create policy quotes_write on quotes for all to authenticated using (finance_write()) with check (finance_write());

-- ───────── Rattachement tâche ↔ facture / devis ─────────
-- Part du montant HT d'un document attribuée à une tâche : c'est ce que la tâche « rapporte ».
create table task_billing (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references tasks(id) on delete cascade,
  invoice_id uuid references invoices(id) on delete cascade,
  quote_id uuid references quotes(id) on delete cascade,
  amount_ht bigint not null check (amount_ht >= 0),
  created_at timestamptz not null default now(),
  constraint task_billing_one_doc check (num_nonnulls(invoice_id, quote_id) = 1),
  unique (task_id, invoice_id),
  unique (task_id, quote_id)
);
create index on task_billing (invoice_id);
create index on task_billing (quote_id);
alter table task_billing enable row level security;
create policy tb_read on task_billing for select to authenticated using (finance_read());
create policy tb_write on task_billing for all to authenticated using (finance_write()) with check (finance_write());

-- La somme des parts attribuées aux tâches ne dépasse jamais le montant HT du document.
create or replace function task_billing_guard() returns trigger
language plpgsql set search_path = public as $$
declare total bigint; cap bigint;
begin
  if new.invoice_id is not null then
    select amount_ht into cap from invoices where id = new.invoice_id;
    select coalesce(sum(amount_ht), 0) into total from task_billing where invoice_id = new.invoice_id and id <> new.id;
  else
    select amount_ht into cap from quotes where id = new.quote_id;
    select coalesce(sum(amount_ht), 0) into total from task_billing where quote_id = new.quote_id and id <> new.id;
  end if;
  if total + new.amount_ht > cap then
    raise exception 'La part des tâches (% FCFA) dépasse le montant HT du document (% FCFA).', total + new.amount_ht, cap;
  end if;
  return new;
end $$;
create trigger task_billing_guard before insert or update on task_billing for each row execute function task_billing_guard();

create or replace function billing_doc_amount_guard() returns trigger
language plpgsql set search_path = public as $$
declare total bigint;
begin
  if tg_table_name = 'invoices' then
    select coalesce(sum(amount_ht), 0) into total from task_billing where invoice_id = new.id;
  else
    select coalesce(sum(amount_ht), 0) into total from task_billing where quote_id = new.id;
  end if;
  if new.amount_ht < total then
    raise exception 'Montant HT inférieur à la part déjà attribuée aux tâches (% FCFA).', total;
  end if;
  return new;
end $$;
create trigger invoices_amount_guard before update of amount_ht on invoices for each row execute function billing_doc_amount_guard();
create trigger quotes_amount_guard before update of amount_ht on quotes for each row execute function billing_doc_amount_guard();
