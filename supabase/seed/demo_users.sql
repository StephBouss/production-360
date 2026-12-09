-- Production 360 — COMPTES DE DÉMONSTRATION (Supabase uniquement)
-- À exécuter UNIQUEMENT sur un projet Supabase dédié à la démonstration, jamais en production.
-- Ensuite, exécuter supabase/seed/demo.sql.
-- Mot de passe commun : Demo-P360-2026   (à changer si la démo est exposée)
-- Le premier compte créé devient administrateur (trigger handle_new_user).

do $$
declare
  u record;
  pwd text := extensions.crypt('Demo-P360-2026', extensions.gen_salt('bf'));
begin
  for u in select * from (values
    ('d0000000-0000-4000-8000-000000000001'::uuid, 'direction@demo.p360.ga', 'Awa Nguema'),
    ('d0000000-0000-4000-8000-000000000002'::uuid, 'production@demo.p360.ga', 'Marc Ondo'),
    ('d0000000-0000-4000-8000-000000000003'::uuid, 'clarisse@demo.p360.ga', 'Clarisse Mba'),
    ('d0000000-0000-4000-8000-000000000004'::uuid, 'junior@demo.p360.ga', 'Junior Obiang'),
    ('d0000000-0000-4000-8000-000000000005'::uuid, 'finance@demo.p360.ga', 'Sylvie Ella')
  ) as t(id, email, name) loop
    if not exists (select 1 from auth.users where id = u.id) then
      insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at,
                              raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                              confirmation_token, recovery_token, email_change_token_new, email_change)
      values (u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', u.email, pwd, now(),
              '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', u.name), now(), now(), '', '', '', '');
      insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
      values (gen_random_uuid(), u.id, u.id::text, 'email',
              jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), now(), now(), now());
    end if;
  end loop;
end $$;
