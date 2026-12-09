-- Production 360 — PDF des factures et des devis
-- Le fichier est rangé dans le bucket privé « billing » (voir la migration storage_billing) ;
-- le chemin est imposé : invoices/<id>/<fichier>.pdf ou quotes/<id>/<fichier>.pdf.

alter table public.invoices add column file_path text;
alter table public.quotes add column file_path text;

alter table public.invoices add constraint invoices_file_path
  check (file_path is null or file_path like 'invoices/' || id::text || '/%');
alter table public.quotes add constraint quotes_file_path
  check (file_path is null or file_path like 'quotes/' || id::text || '/%');
