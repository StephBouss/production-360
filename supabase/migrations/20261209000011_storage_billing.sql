-- Production 360 — bucket privé des PDF de factures et devis (spécifique Supabase)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('billing', 'billing', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Lecture : droit de lecture financière. Écriture : droit d'écriture financière.
create policy billing_read on storage.objects for select to authenticated
  using (bucket_id = 'billing' and (storage.foldername(name))[1] in ('invoices', 'quotes')
         and public.finance_read());
create policy billing_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'billing' and (storage.foldername(name))[1] in ('invoices', 'quotes')
              and public.finance_write());
create policy billing_delete on storage.objects for delete to authenticated
  using (bucket_id = 'billing' and public.finance_write());
