-- Fiche client : coordonnées et informations complémentaires
alter table clients
  add column if not exists phone text,
  add column if not exists email text,
  add column if not exists city text,
  add column if not exists address text,
  add column if not exists tax_id text,
  add column if not exists note text;
