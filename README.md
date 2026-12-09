# Production 360

Application web mobile (PWA) de pilotage de la production pour le Responsable Production d'une agence de communication au Gabon.
Interface en français, montants en FCFA (XAF), fuseau Africa/Libreville.

- **Tâches** : liste, Kanban et calendrier, avec workflow de validation et de livraison.
- **Priorités** : matrice d'Eisenhower.
- **Tableau de bord** : vues « Ma performance » et « Mon équipe ».
- **Rapports** : hebdomadaires et mensuels, générés automatiquement.
- **Finances** : quatre indicateurs distincts.
- **Évaluations** : privées.

## Démarrage rapide

```bash
npm install
cp .env.example .env        # renseigner l'URL et la clé publique Supabase
npm run dev                 # http://localhost:5173
```

Sans fichier `.env`, l'application affiche un écran expliquant comment la connecter. Elle n'affiche jamais de chiffres fictifs.

| Commande | Rôle |
|---|---|
| `npm run dev` | Serveur de développement |
| `npm run build` | Build de production (`dist/`) |
| `npm run typecheck` | Vérification TypeScript |
| `npm test` | 51 tests : calculs, droits d'accès (RLS), rapports, données de démo |

## Documentation

- [docs/cadrage.md](docs/cadrage.md) : cadrage produit, hypothèses, parcours et écrans.
- [docs/schema.md](docs/schema.md) : modèle de données, règles métier et droits.
- [docs/deploiement.md](docs/deploiement.md) : installation Supabase, déploiement, automatisations, e-mail, démo.

## Structure

```
src/
  lib/          metrics.ts (calculs purs), api, session, router, export CSV
  components/   UI (cartes, feuilles, badges), mise en page, tâches
  pages/        Accueil, Tâches, Fiche tâche, Priorités, Rapports, Clients, Finances, Équipe, Paramètres
supabase/
  migrations/   schéma, règles et RLS, rapports, stockage + cron, durcissement + catalogue
  seed/         données de démonstration (séparées, jamais en production)
  functions/    send-reports (e-mail optionnel)
tests/          metrics (calculs), db (RLS + rapports, PostgreSQL embarqué), demo (seed)
public/         manifest, icône, service worker
```
