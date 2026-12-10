-- Sous-traitance : après la validation du client, certaines prestations (impression, signalétique…)
-- passent par l'envoi des fichiers à un fournisseur avant la clôture.
-- Le catalogue indique les prestations sous-traitées par défaut ; chaque tâche peut l'ajuster.

alter type task_status add value if not exists 'chez_fournisseur' after 'en_attente_client';

alter table service_types add column if not exists subcontracted boolean not null default false;
update service_types set subcontracted = true where name ilike 'impression%';

alter table tasks
  add column if not exists needs_supplier boolean not null default false,
  add column if not exists supplier_sent_at timestamptz;

-- Une tâche déjà confiée à un prestataire externe passe par l'étape fournisseur.
update tasks set needs_supplier = true where provider_id is not null and not needs_supplier;
