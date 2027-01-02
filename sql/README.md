# Scripts SQL de Flair Play

À exécuter dans Supabase : SQL Editor > New query > coller le contenu > Run.
Les fichiers sont à exécuter dans l'ordre ci-dessous. Chaque patch est à jouer une seule fois, sauf indication contraire.
Les fichiers antérieurs (`supabase-schema.sql` v1, v2, v3) sont remplacés par v4 : ne pas les rejouer.

| Ordre | Fichier | Rôle | Statut |
|---|---|---|---|
| 1 | supabase-schema-v4.sql | Schéma de base (remplace v1 à v3) | exécuté |
| 2 | supabase-schema-v5-patch.sql | Un joueur voit ses demandes en attente | exécuté |
| 3 | supabase-schema-v6-patch.sql | Retrait d'un joueur = retrait de l'accès à la ligue | exécuté |
| 4 | supabase-schema-v7-patch.sql | Nouvelle demande possible après retrait | exécuté |
| 5 | supabase-schema-v8-patch.sql | Séances, présences, matchs | exécuté |
| 6 | supabase-schema-v8b-grants.sql | Permissions de base (sans risque à rejouer) | exécuté |
| 7 | supabase-schema-v9-patch.sql | Coordonnées des joueurs | exécuté |
| 8 | supabase-schema-v10-patch.sql | Capacité, date limite, réponses, places | exécuté |
| 9 | supabase-schema-v11-patch.sql | Admin déjà membre peut rejoindre comme joueur | exécuté |
| 10 | supabase-schema-v12-patch.sql | Rôles, quotas, assistants | exécuté |
| 11 | supabase-schema-v13-patch.sql | Capitaine et assistant : droits | exécuté |
| 12 | supabase-schema-v14-patch.sql | Liste des ligues (super admin) et correctif présence (coalesce) | exécuté (idempotent, sans risque à rejouer) |
| 13 | supabase-schema-v15-patch.sql | Équipes partagées par séance | exécuté |
| 14 | supabase-schema-v16-patch.sql | Style de ligue (colonne `style_ligue`, « plusieurs » par défaut) | exécuté |
| 15 | supabase-schema-v17-patch.sql | Pick-up par défaut et ligues existantes passées en pick-up | exécuté (ne pas rejouer : remet toutes les ligues en pick-up) |
| 16 | supabase-schema-v18-securite.sql | Correctifs de sécurité : invitations, inscriptions, fiches, créateur de ligue, accès anonyme | exécuté (développement et production) |
| 17 | supabase-schema-v19-evaluations-privees.sql | Évaluations (cotes, forces, faiblesses) visibles par le staff seulement ; liste des joueurs sans cote pour les membres | exécuté (développement et production) |
| 18 | supabase-schema-v20-invitation-deja-membre.sql | Lien d’invitation : un joueur déjà dans la ligue y est amené directement ; demande déjà en attente signalée | exécuté (développement et production) |
| 19 | supabase-schema-v21-paiements.sql | Paiements : saisons, échéances, parts des joueurs, paiements reçus ; le capitaine gère, chaque joueur voit seulement les siens | exécuté (développement et production) |
| 20 | supabase-schema-v22-info-virement.sql | Paiements : information pour virement (courriel ou téléphone) de la saison, vue par les joueurs | exécuté (développement et production) |
| 21 | supabase-schema-v23-saisons.sql | Saisons pour toute l'app : effectif par saison (`saison_membres`), `saison_id` sur les matchs, liens et demandes ; reprise des données dans une première saison ; plusieurs saisons par ligue | exécuté (développement et production) |
| 22 | supabase-schema-v24-equipes-saison.sql | Équipes stables pour la saison : table `saison_equipes` (mode activé ou non, alignement et noms des équipes), lue par les membres, modifiée par le staff | exécuté (développement et production) |
| 23 | supabase-schema-v25-numero-chandail.sql | Numéro de chandail : colonne `league_players.numero` (0 à 99), modifiée par le staff ; ajoutée aux listes sans évaluation `joueurs_de_la_saison` et `joueurs_de_la_ligue` | à jouer en développement, puis en production après la fusion |
