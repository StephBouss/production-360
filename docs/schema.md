# Schéma de données et règles d'accès

Toutes les tables sont dans le schéma `public` et la RLS (Row Level Security) y est activée. Les règles métier sont appliquées par des triggers, côté base : l'interface ne peut donc pas les contourner.

## Conventions
- **Montants** : `bigint` en XAF, sans décimales.
- **Parts** : en points de base (10000 = 100 %). L'arrondi se fait vers le bas, et le reste reste « Non attribué ».
- **Périodes** : calculées dans le fuseau de l'agence (`agency_tz()`). La borne de fin est exclusive.
- **Suppressions** : on archive ou on désactive plutôt que de supprimer. Les types de prestation ne sont jamais supprimés.

## Tables
| Domaine | Tables |
|---|---|
| Agence | `agency_settings` (ligne unique : nom, seuil d'urgence, planification, e-mail, score) |
| Personnes | `profiles` (rôle, droit finance, actif, `is_demo`), `profile_costs` (coût horaire, finance uniquement), `objectives`, `evaluations` (privées) |
| Commercial | `clients`, `projects`, `service_types` (catalogue), `service_lines` (prestations), `service_line_amounts` (montant, finance uniquement) |
| Production | `deliverables`, `deliverable_values` (valeur, finance uniquement), `contribution_splits`, `contribution_split_history` |
| Tâches | `tasks`, `task_contributors`, `task_checklist`, `task_dependencies`, `task_comments`, `task_links`, `task_files`, `task_returns` (cause : interne / client), `task_events` (historique), `time_entries` |
| Finance | `invoices` (factures et avoirs, HT / TTC), `payments` (encaissements et remboursements), `direct_costs` |
| Rapports | `reports` (instantané JSON, révision, note), `report_finance` (partie financière, finance uniquement), `job_runs` (journal du planificateur) |

## Rôles et fonctions d'aide
- `my_role()`, `is_admin()`, `is_manager()` : le rôle de l'utilisateur, à partir de `profiles`.
- `finance_read()`, `finance_write()` : le droit finance.
- `can_see_task(id)` : vraie pour le manager, le responsable de la tâche, un contributeur, ou le créateur.
- `can_edit_task(id)` : même logique que `can_see_task`, mais pour la modification. Les transitions de statut sont contrôlées par `tasks_guard`.

## Règles principales (triggers)
- **`tasks_guard`** :
  - impose le workflow des statuts ;
  - seul un manager valide une livraison ;
  - un retour exige une cause ;
  - une tâche bloquée exige un motif.
- **`tasks_after`** : écrit l'historique (`task_events`) et les retours.
- **`contribution_guard`** :
  - le total des parts d'un livrable est ≤ 100 % ;
  - la validation est réservée au manager ;
  - chaque changement est conservé dans l'historique.
- **`deliverables_guard`, `lines_guard`** : vérifient la cohérence du rattachement (livrable → prestation → projet) et les statuts.
- **`check_line_amount`, `check_deliverable_values`** : la somme des valeurs des livrables ne dépasse pas le montant de la prestation.
- **`profiles_guard`** : un utilisateur ne peut pas modifier lui-même son rôle ni son droit finance.

## Calculs et rapports
Ces fonctions sont internes : leur exécution est révoquée pour `authenticated`.

- `compute_stats(user, start, end)` calcule les ratios, avec numérateur et dénominateur. Un ratio vaut `null` quand il est non calculable.
- `compute_finance(start, end)` calcule les quatre indicateurs, le non attribué et le drapeau `marge_incomplete`.
- `personal_finance`, `build_report`, `task_row` sont les autres fonctions internes.

Fonctions appelables depuis l'application :

- `finance_summary(start, end)` : réservée au droit finance.
- `my_contribution(start, end)`.
- `regenerate_report(kind, start, note)` : manager uniquement, note obligatoire.

Fonctions du planificateur :

- `generate_reports(kind, start, end, by, revision_note)` (kind : `hebdo` ou `mensuel`) :
  - un verrou consultatif empêche deux exécutions simultanées ;
  - elle est idempotente : aucun doublon pour une même période ;
  - elle crée une rapport d'équipe et un rapport personnel par collaborateur actif.
- `run_scheduled_reports()` : appelée toutes les heures par pg_cron. Elle déclenche le hebdomadaire ou le mensuel lorsqu'il est dû, et trace l'exécution dans `job_runs`.

## Stockage
Les pièces jointes sont dans le bucket privé `attachments`, au chemin `tasks/<task_id>/<nom>`. L'accès suit `can_see_task`.
