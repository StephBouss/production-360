# Cadrage — Production 360

## Objectif
Donner au Responsable Production d'une agence de communication gabonaise une vision claire et fiable sur trois sujets :

- **ce que l'équipe produit** : tâches, livrables, retards, retours ;
- **comment elle le produit** : ratios de performance, charge, priorités ;
- **ce que cela représente financièrement** : livré, facturé, encaissé, marge estimée.

Il doit pouvoir le faire depuis son téléphone, sans ressaisie.

## Hypothèses retenues (sans question préalable)
- **Une seule agence.** Les données de démonstration vivent dans un projet Supabase séparé et sont marquées `is_demo`.
- **Langue et formats** : français ; montants en FCFA (XAF), entiers sans décimales ; fuseau Africa/Libreville (UTC+1, sans heure d'été).
- **Rôles** :
  - Direction (admin) ;
  - Responsable Production (manager) ;
  - Collaborateur.

  Le droit **Finance** (lecture ou écriture) est un attribut accordé en plus du rôle. Il peut être donné à un profil administratif.
- **Hiérarchie des données** : Client → Projet → Prestations (lignes de service) → Livrables → Tâches. Une tâche interne peut exister sans client.
- **Indicateurs financiers** : quatre indicateurs distincts, **jamais additionnés** :
  - Livré ;
  - Facturé (HT et TTC) ;
  - Encaissé ;
  - Marge estimée.

  La marge est marquée « Estimation incomplète » dès qu'un coût manque.
- **Répartition des contributions** :
  - elle porte sur la valeur d'un livrable ;
  - elle est exprimée en points de base, et le total doit être ≤ 100 % ;
  - le reste apparaît en « Non attribué » ;
  - seules les répartitions validées comptent.
- **Ratios de performance** :
  - chaque ratio affiche toujours son numérateur et son dénominateur ;
  - un dénominateur nul donne « Non calculable », jamais 0 %.
- **Rapports** :
  - hebdomadaire le samedi à 08:00 ; mensuel le 1er du mois ; jour et heure sont paramétrables ;
  - un instantané figé est conservé et ne peut plus être modifié ;
  - une régénération crée une révision, avec une note obligatoire.
- **E-mail** : optionnel et désactivé par défaut. Il part uniquement aux destinataires saisis explicitement, jamais à « toute la direction » automatiquement, et ne contient aucun montant.
- **Hors ligne** : l'application (shell) reste disponible hors connexion grâce au service worker. Les écritures demandent une connexion, et l'interface l'indique clairement.

## Parcours principaux
1. **Collaborateur** :
   - ouvre « Mes tâches » ;
   - fait avancer une tâche : à faire → en cours → en validation → livrée ;
   - saisit son temps ;
   - signale un blocage ;
   - consulte « Ma performance ».
2. **Responsable Production** :
   - crée les tâches et les affecte ;
   - valide ou renvoie le travail, avec la cause du retour (interne ou client) ;
   - arbitre la matrice des priorités ;
   - suit « Mon équipe » ;
   - lit les rapports et régénère si besoin ;
   - évalue les collaborateurs (évaluations privées).
3. **Direction** : en plus des droits du Responsable, gère les rôles, les paramètres et le catalogue de prestations.
4. **Finance** :
   - saisit les montants des prestations, les factures et avoirs, les encaissements et remboursements, et les coûts directs ;
   - saisit le coût horaire des profils ;
   - consulte les quatre indicateurs.

## Écrans
| Écran | Contenu | Accès |
|---|---|---|
| Accueil | KPI personnels / équipe, sparklines, alertes (bloquées, en retard) | tous |
| Tâches | Liste, Kanban, calendrier, filtres, création | tous (selon visibilité) |
| Fiche tâche | Workflow, checklist, temps, commentaires, liens, pièces jointes, historique | tous (selon droits) |
| Priorités | Matrice d'Eisenhower (urgent = échéance ≤ seuil paramétrable) | tous |
| Rapports | Liste, journal des exécutions, régénération | manager : équipe ; autres : personnels |
| Rapport | Indicateurs, finances (si droit), tableaux mensuels, export CSV / PDF | idem |
| Clients | Clients, projets, prestations, livrables, répartitions | manager (montants : finance) |
| Finances | 4 indicateurs, tendance 6 mois, mouvements | finance |
| Équipe | Charge à 7 jours, profils, objectifs, évaluations | manager |
| Paramètres | Agence, planification, e-mail, score, catalogue | manager (édition : admin) |

## Hors périmètre du MVP
Les fonctionnalités suivantes ne sont pas dans le MVP :

- multi-agences ;
- synchronisation hors ligne des écritures ;
- connexion à un logiciel comptable ;
- notifications push ;
- génération serveur de PDF (le PDF est produit par l'impression du navigateur).
