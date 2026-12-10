-- Planification des relances (spécifique Supabase : pg_cron, pg_net, Vault).
-- Toutes les heures à hh:10 : création des relances du jour, puis envoi des notifications du téléphone
-- par la fonction « send-push ». Le secret partagé est lu dans Vault (nom : push_secret), jamais écrit ici.
create extension if not exists pg_net;

select cron.schedule('production360-relances', '10 * * * *', $$
  select public.run_return_reminders();
  select net.http_post(
    url := 'https://zxsccyupneiuqonvorlf.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'push_secret'))
  );
$$);
