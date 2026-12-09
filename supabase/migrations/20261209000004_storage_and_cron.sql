-- Production 360 — stockage privé et planificateur (spécifique Supabase)

-- Pièces jointes : bucket privé. Chemin imposé : tasks/<task_id>/<nom>
insert into storage.buckets (id, name, public) values ('attachments', 'attachments', false)
on conflict (id) do nothing;

create policy attachments_read on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = 'tasks'
         and public.can_see_task(((storage.foldername(name))[2])::uuid));
create policy attachments_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = 'tasks'
              and public.can_edit_task(((storage.foldername(name))[2])::uuid));
create policy attachments_delete on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and public.is_manager());

-- Planificateur : toutes les heures à hh:05 UTC. La fonction décide elle-même si un rapport
-- est dû (jour et heure configurables, fuseau Africa/Libreville) et ne crée jamais de doublon.
create extension if not exists pg_cron;
select cron.schedule('production360-rapports', '5 * * * *', $$select public.run_scheduled_reports()$$);
