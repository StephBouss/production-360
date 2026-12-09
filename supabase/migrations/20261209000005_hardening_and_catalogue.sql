-- Production 360 — durcissement des fonctions internes + catalogue initial des prestations

-- 1) Les fonctions de calcul internes (security definer) ne doivent pas être appelables
--    directement via l'API : elles contourneraient les règles d'accès aux montants et aux
--    indicateurs individuels. Elles restent utilisées par generate_reports (propriétaire).
revoke execute on function compute_stats(timestamptz, timestamptz, uuid) from public, anon, authenticated;
revoke execute on function compute_finance(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function build_report(text, timestamptz, timestamptz, uuid) from public, anon, authenticated;
revoke execute on function personal_finance(timestamptz, timestamptz, uuid) from public, anon, authenticated;
revoke execute on function task_row(tasks) from public, anon, authenticated;
revoke execute on function regenerate_report(text, timestamptz, text) from public, anon;
revoke execute on function my_contribution(timestamptz, timestamptz) from public, anon;
grant execute on function regenerate_report(text, timestamptz, text) to authenticated;
grant execute on function my_contribution(timestamptz, timestamptz) to authenticated;

-- 2) Synthèse financière à la demande : uniquement pour les profils finance (lecture).
create or replace function finance_summary(p_start timestamptz, p_end timestamptz)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not finance_read() then raise exception 'Accès aux finances non autorisé.'; end if;
  return compute_finance(p_start, p_end);
end $$;
revoke execute on function finance_summary(timestamptz, timestamptz) from public, anon;
grant execute on function finance_summary(timestamptz, timestamptz) to authenticated;

-- 3) Catalogue modifiable des types de prestations (aucun doublon si déjà présent)
insert into service_types (name, is_internal, position) values
  ('Conception graphique', false, 1),
  ('Production vidéo', false, 2),
  ('Production audio / spot radio', false, 3),
  ('Photographie', false, 4),
  ('Impression et signalétique', false, 5),
  ('Gestion des réseaux sociaux', false, 6),
  ('Site web et digital', false, 7),
  ('Événementiel', false, 8),
  ('Rédaction et contenus', false, 9),
  ('Travaux internes', true, 10)
on conflict (name) do nothing;
