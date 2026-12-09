-- Production 360 — SUPPRESSION DES DONNÉES DE TEST
-- Retire les comptes *@p360.test, leurs campagnes/projets/clients « (test) », devis, factures, prestataires « (test) »,
-- objectifs, évaluations et toutes les tâches associées.
-- À exécuter dans l'éditeur SQL de Supabase quand le test est terminé. Ne touche pas aux données réelles.
-- PDF des factures de test : Supabase interdit de les supprimer en SQL. Avant ce script, supprimez dans
-- Storage > billing > invoices les dossiers e5000000-…
begin;
create temp table _test_users on commit drop as
  select id from auth.users where email like '%@p360.test';
create temp table _test_projects on commit drop as
  select id from projects where id::text like 'e2000000-%' or client_id::text like 'e1000000-%';
create temp table _test_tasks on commit drop as
  select id from tasks
  where project_id in (select id from _test_projects)
     or assignee_id in (select id from _test_users)
     or created_by in (select id from _test_users);

delete from time_entries where task_id in (select id from _test_tasks) or profile_id in (select id from _test_users);
delete from task_comments where task_id in (select id from _test_tasks);
delete from task_billing where task_id in (select id from _test_tasks);
delete from tasks where id in (select id from _test_tasks);
delete from direct_costs where project_id in (select id from _test_projects) or provider_id::text like 'e6000000-%';
delete from providers where id::text like 'e6000000-%';
delete from objectives where profile_id in (select id from _test_users);
delete from evaluations where profile_id in (select id from _test_users) or author_id in (select id from _test_users);
delete from profile_costs where profile_id in (select id from _test_users);
delete from quotes where project_id in (select id from _test_projects);
delete from payments where project_id in (select id from _test_projects);
delete from invoices where project_id in (select id from _test_projects);
delete from projects where id in (select id from _test_projects);
delete from clients where id::text like 'e1000000-%';
delete from auth.users where id in (select id from _test_users); -- supprime aussi les profils (cascade)
commit;
