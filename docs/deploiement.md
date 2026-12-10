# Installation et déploiement

## 1. Projet Supabase (production)
1. Créez un projet sur supabase.com. Choisissez la région la plus proche (Europe, par exemple Francfort).
2. Appliquez les migrations dans l'ordre. Deux méthodes possibles :
   - **Avec la CLI** :
     ```bash
     npx supabase login
     npx supabase link --project-ref <ref>
     npx supabase db push
     ```
   - **Sans CLI** : dans l'éditeur SQL, exécutez un à un les fichiers de `supabase/migrations/`, du `000001` au `000005`.
3. Dans Authentication → Providers, activez **Email**. Désactivez les inscriptions publiques si vous créez les comptes vous-même (recommandé).
4. Créez le premier compte, puis donnez-lui le rôle Direction :
   ```sql
   update public.profiles set role = 'admin' where id = '<uuid du compte>';
   ```
   Les rôles suivants s'attribuent ensuite depuis l'écran **Équipe**.

> Ne lancez **jamais** les fichiers `supabase/seed/*` sur la production.

## 2. Front-end (Vercel ou équivalent)
- **Build** : `npm run build`. **Sortie** : `dist/`.
- **Variables d'environnement** :
  - `VITE_SUPABASE_URL` : l'URL du projet ;
  - `VITE_SUPABASE_ANON_KEY` : la clé publique (anon ou publishable). Ne mettez jamais la clé `service_role` côté client.
- Le routage utilise le hash (`#/…`). Aucune règle de réécriture n'est donc nécessaire.
- Ajoutez l'URL du site dans Authentication → URL Configuration (Site URL).

## 3. Automatisation des rapports
La migration `000004` active `pg_cron` et planifie `run_scheduled_reports()` toutes les heures, à hh:05 UTC. Cette fonction :

- calcule dans le fuseau de l'agence si un rapport est dû, selon le jour et l'heure réglés dans **Paramètres** ;
- crée les rapports de la période close (un rapport d'équipe et un rapport personnel par collaborateur actif) ;
- trace chaque exécution dans `job_runs`, visible dans **Rapports → Journal des exécutions** ;
- ne crée jamais de doublon : un verrou empêche deux exécutions simultanées et une période déjà générée est ignorée.

Pour vérifier que la tâche est bien planifiée :
```sql
select * from cron.job;
select * from public.job_runs order by started_at desc limit 10;
```
Si `pg_cron` n'était pas disponible au moment de la migration, activez l'extension dans Database → Extensions, puis relancez :
```sql
select cron.schedule('production360-rapports', '5 * * * *', $$select public.run_scheduled_reports()$$);
```

## 4. E-mail des rapports (optionnel)
L'envoi est désactivé par défaut. Il ne part qu'aux destinataires saisis dans **Paramètres**, et l'e-mail ne contient aucun montant, seulement les indicateurs et un lien vers le rapport.

1. Créez un compte Resend et vérifiez le domaine d'envoi.
2. Déployez la fonction et ses secrets :
   ```bash
   npx supabase functions deploy send-reports --no-verify-jwt
   npx supabase secrets set CRON_SECRET=<chaîne aléatoire longue> RESEND_API_KEY=<clé> \
     REPORT_FROM="Production 360 <rapports@votre-domaine.ga>" APP_URL=https://votre-app.vercel.app
   ```
3. Planifiez l'appel avec `pg_net`. Activez l'extension, puis exécutez :
   ```sql
   select cron.schedule('production360-email', '20 * * * *', $$
     select net.http_post(
       url := 'https://<ref>.supabase.co/functions/v1/send-reports',
       headers := jsonb_build_object('authorization', 'Bearer <CRON_SECRET>')
     )$$);
   ```
4. Dans **Paramètres**, activez l'e-mail et saisissez les destinataires.

La fonction n'envoie que les rapports d'équipe pas encore envoyés (`emailed_at` vide). Chaque envoi est tracé dans `job_runs` sous le nom `email-rapport`.

## 5. Environnement de démonstration (projet séparé)
Créez un **second** projet Supabase réservé à la démo, puis :

1. appliquez les migrations (comme en production) ;
2. exécutez `supabase/seed/demo_users.sql`, qui crée 5 comptes ;
3. exécutez `supabase/seed/demo.sql`, qui ajoute les clients, projets, livrables, tâches, finances et objectifs ;
4. générez les rapports une première fois :
   ```sql
   select public.generate_reports('hebdo', now() - interval '7 days', now());
   ```

Les comptes de démo ont tous le mot de passe `Demo-P360-2026` :

| Compte | Rôle |
|---|---|
| direction@demo.p360.ga | Direction |
| production@demo.p360.ga | Responsable Production |
| clarisse@demo.p360.ga | Collaboratrice |
| junior@demo.p360.ga | Collaborateur (sans coût horaire, pour montrer « Estimation incomplète ») |
| finance@demo.p360.ga | Finance |

Toutes les données de démo portent `is_demo = true`.

## 6. Tests
```bash
npm test          # 51 tests
npm run typecheck
```
- `tests/metrics.test.ts` : calculs purs (périodes en fuseau Libreville, ratios « Non calculable », répartitions, charge, priorités).
- `tests/db.test.ts` : migrations dans un PostgreSQL embarqué (PGlite). Vérifie :
  - les règles d'accès par rôle ;
  - le workflow des tâches ;
  - les plafonds de répartition ;
  - les quatre indicateurs, jamais additionnés ;
  - les rapports idempotents et leurs révisions ;
  - le refus des fonctions internes.
- `tests/demo.test.ts` : charge le seed de démo et vérifie les chiffres attendus.

Les tests ne demandent ni compte Supabase ni réseau.

## 6. Relances et notifications du téléphone
- Pendant « Vérification interne » et « Transmise au client », le temps est en pause : l'échéance est repoussée d'autant et la tâche ne passe jamais « En retard ».
- Une date de retour peut être fixée pendant ces étapes. `run_return_reminders()` crée une relance ce jour-là, puis tous les 2 jours, à partir de 8 h (heure de l'agence), pour la personne qui a fixé la date.
- La migration `*_cron_relances.sql` active `pg_net` et planifie, toutes les heures à hh:10, la création des relances puis l'appel de la fonction `send-push`.
- Secrets de la fonction (`npx supabase secrets set …`) : `PUSH_SECRET`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `APP_URL`. Le même `PUSH_SECRET` est rangé dans Vault sous le nom `push_secret` :
  ```sql
  select vault.create_secret('<PUSH_SECRET>', 'push_secret');
  ```
- Déploiement : `npx supabase functions deploy send-push --no-verify-jwt`.
- La clé publique VAPID est aussi dans `src/lib/push.ts` (elle n'est pas secrète). Si vous changez de paire de clés, changez les deux.
