-- Liste personnelle du jour : notes libres à cocher, visibles de leur seul auteur
create table todos (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade default auth.uid(),
  label text not null check (length(trim(label)) between 1 and 300),
  for_date date not null default (now() at time zone 'Africa/Libreville')::date,
  done_at timestamptz,
  created_at timestamptz not null default now()
);
create index todos_profile_date on todos (profile_id, for_date);
alter table todos enable row level security;
create policy todos_own on todos for all to authenticated
  using (profile_id = auth.uid()) with check (profile_id = auth.uid());
