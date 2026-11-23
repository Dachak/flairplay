# Scripts SQL de Flair Play

À exécuter dans Supabase : SQL Editor > New query > coller le contenu > Run.
Les fichiers sont à exécuter dans l'ordre ci-dessous. Chaque patch est à jouer une seule fois, sauf indication contraire.
Les fichiers antérieurs (`supabase-schema.sql` v1, v2, v3) sont remplacés par v4 : ne pas les rejouer.

| Ordre | Fichier | Rôle | Statut |
|---|---|---|---|
| 1 | supabase-schema-v4.sql | Schéma de base (remplace v1 à v3) | à vérifier |
| 2 | supabase-schema-v5-patch.sql | Un joueur voit ses demandes en attente | à vérifier |
| 3 | supabase-schema-v6-patch.sql | Retrait d'un joueur = retrait de l'accès à la ligue | à vérifier |
| 4 | supabase-schema-v7-patch.sql | Nouvelle demande possible après retrait | à vérifier |
| 5 | supabase-schema-v8-patch.sql | Séances, présences, matchs | à vérifier |
| 6 | supabase-schema-v8b-grants.sql | Permissions de base (sans risque à rejouer) | à vérifier |
| 7 | supabase-schema-v9-patch.sql | Coordonnées des joueurs | à vérifier |
| 8 | supabase-schema-v10-patch.sql | Capacité, date limite, réponses, places | à vérifier |
| 9 | supabase-schema-v11-patch.sql | Admin déjà membre peut rejoindre comme joueur | à vérifier |
| 10 | supabase-schema-v12-patch.sql | Rôles, quotas, assistants | à vérifier |
| 11 | supabase-schema-v13-patch.sql | Capitaine et assistant : droits | à vérifier |
| 12 | supabase-schema-v14-patch.sql | Liste des ligues (super admin) et correctif présence (coalesce) | rejouer |
| 13 | supabase-schema-v15-patch.sql | Équipes partagées par séance | à vérifier |
| 14 | supabase-schema-v16-patch.sql | Style de ligue (colonne `style_ligue`, « plusieurs » par défaut) | à vérifier |
| 15 | supabase-schema-v17-patch.sql | Pick-up par défaut et ligues existantes passées en pick-up | à exécuter |

Note : v14 est à rejouer même si déjà exécuté, car il contient le correctif `coalesce` de la présence (`null value in column "present"`). Il est idempotent.
