-- Production 360 — DONNÉES DE DÉMONSTRATION (fictives)
-- Séparées des migrations : ne jamais exécuter sur la base réelle.
-- Prérequis : migrations appliquées + comptes de supabase/seed/demo_users.sql.
-- Active le bandeau « MODE DÉMONSTRATION » (agency_settings.is_demo = true).
-- Les règles métier (triggers) s'appliquent : le script agit sous l'identité du compte Direction.

begin;
select set_config('request.jwt.claim.sub', 'd0000000-0000-4000-8000-000000000001', true);

-- Rôles
update profiles set role = 'admin',   finance = 'write', weekly_capacity_minutes = 1200 where id = 'd0000000-0000-4000-8000-000000000001';
update profiles set role = 'manager', finance = 'read'  where id = 'd0000000-0000-4000-8000-000000000002';
update profiles set role = 'member',  finance = 'none'  where id = 'd0000000-0000-4000-8000-000000000003';
update profiles set role = 'member',  finance = 'none', weekly_capacity_minutes = 1800 where id = 'd0000000-0000-4000-8000-000000000004';
update profiles set role = 'finance', finance = 'write', weekly_capacity_minutes = 0 where id = 'd0000000-0000-4000-8000-000000000005';

update agency_settings set is_demo = true, name = 'Agence Démo — Libreville';

insert into profile_costs (profile_id, hourly_cost_xaf) values
  ('d0000000-0000-4000-8000-000000000002', 9000),
  ('d0000000-0000-4000-8000-000000000003', 6000);
  -- coût horaire de Junior volontairement absent → « Estimation incomplète »

-- Clients et projets
insert into clients (id, name, contact, is_internal) values
  ('c0000000-0000-4000-8000-000000000001', 'Banque de l''Estuaire (fictif)', 'Service communication', false),
  ('c0000000-0000-4000-8000-000000000002', 'Ogooué Télécom (fictif)', 'Direction marketing', false),
  ('c0000000-0000-4000-8000-000000000003', 'Agence (interne)', null, true);

insert into projects (id, client_id, name, reference) values
  ('a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', 'Campagne épargne jeunes', 'DEV-2026-041'),
  ('a0000000-0000-4000-8000-000000000002', 'c0000000-0000-4000-8000-000000000002', 'Lancement forfait 5G', 'BC-7781'),
  ('a0000000-0000-4000-8000-000000000003', 'c0000000-0000-4000-8000-000000000003', 'Communication interne', null);

-- Prestations (montants HT entiers, séparés dans une table réservée finance)
insert into service_lines (id, project_id, service_type_id, label, status, accepted_at, sales_owner_id) values
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001',
     (select id from service_types where name = 'Conception graphique'), 'Déclinaisons affiches et réseaux', 'acceptee', now() - interval '20 days', 'd0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001',
     (select id from service_types where name = 'Production audio / spot radio'), 'Spot radio 30 s', 'acceptee', now() - interval '18 days', null),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002',
     (select id from service_types where name = 'Production vidéo'), 'Film de lancement 45 s', 'acceptee', now() - interval '6 days', 'd0000000-0000-4000-8000-000000000001'),
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000002',
     (select id from service_types where name = 'Gestion des réseaux sociaux'), 'Animation réseaux — 1 mois', 'devis', null, null),
  ('b0000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000003',
     (select id from service_types where name = 'Travaux internes'), 'Gabarits internes', 'acceptee', now() - interval '30 days', null);

insert into service_line_amounts (service_line_id, amount_ht, costs_complete) values
  ('b0000000-0000-4000-8000-000000000001', 1500000, true),
  ('b0000000-0000-4000-8000-000000000002', 800000, false),
  ('b0000000-0000-4000-8000-000000000003', 4500000, false),
  ('b0000000-0000-4000-8000-000000000004', 1200000, false);

-- Livrables et valeurs (somme ≤ montant de la prestation)
insert into deliverables (id, service_line_id, title) values
  ('e0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Affiche 4×3'),
  ('e0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000001', 'Pack visuels réseaux (10)'),
  ('e0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000002', 'Spot radio master'),
  ('e0000000-0000-4000-8000-000000000004', 'b0000000-0000-4000-8000-000000000003', 'Film 45 s + cut 15 s');
insert into deliverable_values (deliverable_id, value_ht) values
  ('e0000000-0000-4000-8000-000000000001', 600000),
  ('e0000000-0000-4000-8000-000000000002', 900000),
  ('e0000000-0000-4000-8000-000000000003', 800000),
  ('e0000000-0000-4000-8000-000000000004', 4500000);

-- Répartition 60 / 40 validée ; un livrable à 70 % (30 % non attribué) non validé
insert into contribution_splits (deliverable_id, profile_id, share_bp, validated_at) values
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003', 6000, now()),
  ('e0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000004', 4000, now()),
  ('e0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000004', 7000, null);

-- Livraisons
update deliverables set status = 'valide', validated_at = now() - interval '4 days' where id = 'e0000000-0000-4000-8000-000000000001';
update deliverables set status = 'livre', delivered_at = now() - interval '3 days' where id = 'e0000000-0000-4000-8000-000000000001';
update deliverables set status = 'livre', delivery_proof = 'Accusé de réception radio, réf. RX-118', delivered_at = now() - interval '2 days'
  where id = 'e0000000-0000-4000-8000-000000000003';

-- Tâches (statuts variés, une à qualifier, une bloquée, une en retard)
insert into tasks (id, title, project_id, service_line_id, deliverable_id, requester, brief, assignee_id,
                   due_initial, estimate_minutes, points, urgency, importance, status, received_at) values
  ('f0000000-0000-4000-8000-000000000001', 'Affiche 4×3 — version finale', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001',
     'Service communication', 'Format 4×3, charte bleue', 'd0000000-0000-4000-8000-000000000003', now() - interval '5 days', 480, 5, 'urgent', 'important', 'en_validation', now() - interval '12 days'),
  ('f0000000-0000-4000-8000-000000000002', 'Pack visuels réseaux', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000002',
     'Service communication', '10 visuels carrés + stories', 'd0000000-0000-4000-8000-000000000004', now() + interval '1 day', 600, 5, 'urgent', 'important', 'en_cours', now() - interval '7 days'),
  ('f0000000-0000-4000-8000-000000000003', 'Mixage spot radio', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'e0000000-0000-4000-8000-000000000003',
     'Service communication', null, 'd0000000-0000-4000-8000-000000000004', now() - interval '3 days', 240, 3, 'urgent', 'important', 'en_validation', now() - interval '10 days'),
  ('f0000000-0000-4000-8000-000000000004', 'Storyboard film 5G', 'a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000004',
     'Direction marketing', 'Ton dynamique, 45 s', 'd0000000-0000-4000-8000-000000000003', now() + interval '6 days', 720, 8, 'non_urgent', 'important', 'en_cours', now() - interval '4 days'),
  ('f0000000-0000-4000-8000-000000000005', 'Tournage film 5G', 'a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000003', 'e0000000-0000-4000-8000-000000000004',
     'Direction marketing', null, 'd0000000-0000-4000-8000-000000000002', now() + interval '12 days', 960, 8, 'non_urgent', 'important', 'a_planifier', now() - interval '4 days'),
  ('f0000000-0000-4000-8000-000000000006', 'Validation script par le client', 'a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000003', null,
     'Direction marketing', null, 'd0000000-0000-4000-8000-000000000002', now() - interval '1 day', 30, 1, 'urgent', 'important', 'en_attente_client', now() - interval '5 days'),
  ('f0000000-0000-4000-8000-000000000007', 'Proposition calendrier éditorial', 'a0000000-0000-4000-8000-000000000002', 'b0000000-0000-4000-8000-000000000004', null,
     'Direction marketing', null, 'd0000000-0000-4000-8000-000000000003', now() + interval '1 day', 180, 2, 'urgent', 'peu_important', 'a_faire', now() - interval '2 days'),
  ('f0000000-0000-4000-8000-000000000008', 'Mise à jour gabarits PowerPoint', 'a0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000005', null,
     'Direction', null, 'd0000000-0000-4000-8000-000000000004', null, null, null, null, null, 'a_faire', now() - interval '1 day'),
  ('f0000000-0000-4000-8000-000000000009', 'Archivage des sources 2025', 'a0000000-0000-4000-8000-000000000003', 'b0000000-0000-4000-8000-000000000005', null,
     'Direction', null, 'd0000000-0000-4000-8000-000000000003', now() + interval '20 days', 120, 1, 'non_urgent', 'peu_important', 'a_faire', now() - interval '9 days');

update tasks set blocked = true, blocked_reason = 'Logo HD non reçu', waiting_on = 'Client — Direction marketing'
  where id = 'f0000000-0000-4000-8000-000000000004';
update tasks set due_revised = now() + interval '9 days', due_change_reason = 'Report du tournage demandé par le client'
  where id = 'f0000000-0000-4000-8000-000000000004';

-- Retour en correction (cause client : non imputable à la production), puis nouvelle soumission
update tasks set status = 'a_corriger', return_cause = 'client' where id = 'f0000000-0000-4000-8000-000000000003';
update tasks set status = 'en_validation', work_done_at = now() - interval '4 days' where id = 'f0000000-0000-4000-8000-000000000003';

-- Validation interne puis livraison (avec preuve)
update tasks set internal_validated_at = now() - interval '4 days' where id = 'f0000000-0000-4000-8000-000000000001';
update tasks set status = 'livree', delivered_at = now() - interval '3 days' where id = 'f0000000-0000-4000-8000-000000000001';
update tasks set status = 'livree', delivery_proof = 'Accusé de réception radio, réf. RX-118', delivered_at = now() - interval '2 days'
  where id = 'f0000000-0000-4000-8000-000000000003';

insert into task_checklist (task_id, label, done, position) values
  ('f0000000-0000-4000-8000-000000000002', 'Valider la grille avec le client', true, 1),
  ('f0000000-0000-4000-8000-000000000002', 'Décliner les 10 visuels', false, 2),
  ('f0000000-0000-4000-8000-000000000004', 'Recevoir le logo HD', false, 1);

insert into time_entries (task_id, profile_id, minutes, spent_on) values
  ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003', 300, (now() - interval '6 days')::date),
  ('f0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000003', 210, (now() - interval '5 days')::date),
  ('f0000000-0000-4000-8000-000000000003', 'd0000000-0000-4000-8000-000000000004', 270, (now() - interval '4 days')::date),
  ('f0000000-0000-4000-8000-000000000002', 'd0000000-0000-4000-8000-000000000004', 240, (now() - interval '1 days')::date);

-- Facture, avoir, encaissement, coût direct
insert into invoices (project_id, number, is_credit_note, amount_ht, tax_amount, issued_on) values
  ('a0000000-0000-4000-8000-000000000001', 'DEMO-F-0001', false, 1400000, 252000, (now() - interval '2 days')::date),
  ('a0000000-0000-4000-8000-000000000001', 'DEMO-AV-0001', true, 100000, 18000, (now() - interval '1 days')::date);
insert into payments (project_id, amount_ttc, received_on) values
  ('a0000000-0000-4000-8000-000000000001', 826000, (now() - interval '1 days')::date);
insert into direct_costs (project_id, service_line_id, label, amount_ht, incurred_on) values
  ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'Location studio voix off', 150000, (now() - interval '5 days')::date);

insert into objectives (profile_id, label, target, current, period_start, period_end) values
  (null, 'Remises dans les délais (%)', 85, null, date_trunc('month', now())::date, (date_trunc('month', now()) + interval '1 month - 1 day')::date);

commit;
