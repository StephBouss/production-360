-- Production 360 — corrections signalées par l'audit de sécurité Supabase

-- 1) search_path figé sur les fonctions qui ne l'avaient pas
alter function agency_tz() set search_path = public;
alter function ratio(bigint, bigint) set search_path = public;
alter function lines_guard() set search_path = public;

-- 2) Fonctions de trigger : jamais appelables via l'API
revoke execute on function handle_new_user() from public, anon, authenticated;
revoke execute on function profiles_guard() from public, anon, authenticated;
revoke execute on function tasks_guard() from public, anon, authenticated;
revoke execute on function tasks_after() from public, anon, authenticated;
revoke execute on function check_deliverable_values() from public, anon, authenticated;
revoke execute on function check_line_amount() from public, anon, authenticated;
revoke execute on function contribution_guard() from public, anon, authenticated;
revoke execute on function deliverables_guard() from public, anon, authenticated;
revoke execute on function lines_guard() from public, anon, authenticated;

-- 3) Fonctions d'autorisation : utilisées par les règles RLS des connectés uniquement.
--    Retirées aux visiteurs non connectés (anon), conservées pour authenticated.
revoke execute on function my_role() from public, anon;
revoke execute on function is_admin() from public, anon;
revoke execute on function is_manager() from public, anon;
revoke execute on function finance_read() from public, anon;
revoke execute on function finance_write() from public, anon;
revoke execute on function can_see_task(uuid) from public, anon;
revoke execute on function can_edit_task(uuid) from public, anon;
grant execute on function my_role(), is_admin(), is_manager(), finance_read(), finance_write(),
  can_see_task(uuid), can_edit_task(uuid) to authenticated;
