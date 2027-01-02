# Flair Play : contexte du projet

Application web pour organisateurs de ligues de hockey amateur (ligues de garage, organisées ou pratiques). Elle sert à créer des fiches joueurs (cote /10 par position, forces, faiblesses), à générer deux équipes de force égale (modifiables à la main), à gérer les présences et la liste d'attente, à noter les matchs en direct (buts, passeurs) et à calculer les statistiques.

Langue de l'interface et des messages : français.
Propriétaire : David Chacon (david.chacon@dweb.ca).

## Stack

- Une application statique, HTML, CSS et JavaScript vanilles, sans outil de build pour l'instant.
- Supabase (Auth, base PostgreSQL, RLS, RPC) via `@supabase/supabase-js` v2.45.4, chargé depuis jsDelivr.
- Hébergement : GitHub Pages sur `https://flairplay.dweb.ca`, en ligne depuis le 2026-12-10.
- Thème : sombre par défaut, clair au choix (commutateur « Mode sombre » dans le menu, gardé sur l’appareil dans `localStorage`). Toute couleur de texte ou de bordure passe par une variable CSS définie pour les deux thèmes en haut de `styles.css`. L’image partagée des équipes suit le thème : en clair, fond blanc et bandeaux en contour, pour l’impression.
- Les clés publiques Supabase (URL et clé `sb_publishable_…`) des deux projets sont dans `app.js` (`SUPA_ENVS`). C'est voulu : elles sont publiques.

## Règles impératives

1. **Ne jamais mettre la clé secrète Supabase** (`sb_secret_…` ou service role) dans le code, dans le dépôt ou dans un message.
2. **Les courriels des utilisateurs** servent seulement à les identifier. Ne jamais les envoyer à un service externe sans accord explicite de David.
3. **Les coordonnées des joueurs** (téléphone, courriel, contact d'urgence) appartiennent au joueur : seul lui les modifie. Elles sont visibles par les admins (capitaine, assistant) des ligues où il est inscrit, et par le super admin. Elles ne sont pas incluses dans les exports.
4. **La sécurité est dans la base** (RLS et fonctions `security definer`), jamais seulement dans l'interface. Un bouton caché ne protège rien.
5. **Les changements de schéma sont des fichiers SQL versionnés** dans `sql/`. Ils ne se jouent pas automatiquement : David les exécute à la main dans le SQL Editor de Supabase, dans l'ordre.
6. Ne jamais supprimer de données de joueurs ou de ligues sans demande explicite.
7. Après chaque modification du HTML ou du JavaScript, vérifier la syntaxe (extraire le script inline et lancer `node --check`).

## Rôles

- **Super admin** (David) : voit toutes les ligues, choisit les admins et leur quota de ligues. Seul à voir la carte Sauvegarde (exports, import, restauration).
- **Admin** = **Capitaine** : gère la ligue, nomme les assistants, peut retirer tout le monde. Ne fait ni import ni export (réservés au super admin).
- **Sous-admin** = **Assistant** : gère les présences, les matchs, les équipes et les joueurs. Ne fait ni import ni export, ne voit pas « Modifier la ligue ». Ne peut pas retirer le capitaine ni un autre assistant.
- **Joueur** : voit Séance, Ma réponse et Confirmation des présences dans Présences ; ne peut pas modifier les équipes ni leur nom. Ne voit aucune cote, force ni faiblesse (ni celles des autres, ni la sienne dans la ligue) : seulement sa propre fiche dans « Ma fiche ». Imposé par la base (v19) ; dans l’app, `voitCotes()`.

## Modèle de données (tables principales)

`profiles`, `leagues` (dont `style_ligue`, v16), `league_members`, `league_players`, `players`, `player_contacts`, `join_requests`, `invitations`, `seances` (dont `equipes` jsonb, v15), `presences`, `matches`, `match_events`, `saisons`, `echeances`, `saison_joueurs`, `paiements` (v21), `saison_membres` (v23 : effectif et statut par saison ; `saison_id` sur `seances`, `matches`, `invitations`, `join_requests`), `saison_equipes` (v24 : équipes stables de la saison, mode activé ou non, alignement sans cote et noms ; `seances.equipes.perso` = équipes changées pour ce match seulement). Les cotes, forces et faiblesses restent dans `league_players` (gardées d'une saison à l'autre), comme le numéro de chandail (`league_players.numero`, v25 : 0 à 99, modifié par le staff, vu par tous les membres par `joueurs_de_la_saison` et `joueurs_de_la_ligue`) ; la colonne `league_players.statut` n'est plus lue.

Fonctions d'accès : `is_admin_of_saison(sid)`, `is_saison_visible(sid)` (v21), `is_super_admin()`, `is_league_member(lid)`, `is_league_admin(lid)`, `is_league_staff(lid)`, `is_admin_of_player(pid)`, `is_admin_somewhere()`, `is_request_admin_of_player(pid)`, `shares_league(pid)`, `is_player_owner(pid)`, `can_create_league()`, `saison_par_defaut(lid)`, `is_staff_of_saison(sid)`, `is_member_of_saison(sid)`, `saison_terminee(sid)` (v23).

## Ordre des fichiers SQL

Voir `sql/README.md` pour le statut d'exécution de chaque fichier.

## État actuel

- Fonctionnalités livrées : connexion, invitations (joueur et organisateur), demandes d'adhésion, séances et présences avec date limite, liste d'attente, équipes partagées, noms d'équipes (réservés au staff), matchs et statistiques, sauvegardes et restauration, rôles et quotas, liste des ligues pour le super admin, liens directs `#ligue=<id>&onglet=<tab>`, navigation (barre d'onglets en bas sur mobile, menu latéral sur grand écran ; Mes ligues, Ma fiche, Feuille de route et Déconnexion dans le menu), style de ligue (« Pick-up » seulement pour l'instant, « Plusieurs équipes » est réservé pour plus tard), paiements (v21 : saisons, échéances, part par joueur, suivi et rappels par le capitaine, alerte 2 semaines avant ; information pour virement vue par les joueurs (v22) ; Accès passe dans le menu ☰ sur téléphone), saisons pour toute l’app (v23 : plusieurs saisons par ligue, chacune avec son effectif, ses matchs, ses stats et ses paiements ; sélecteur dans l’encadré de la ligue, qui revient à la saison en cours à chaque ouverture ; « + Nouvelle saison » dans Gestion › Réglages avec reprise des joueurs ; lien d’invitation par saison ; « Retirer de la saison » absent d’une saison terminée ; « Retirer de la ligue » dans la fiche, capitaine seulement ; parts calculées en cents entiers, identiques dans l’app et dans `dus_saison`, avec un total ajusté proposé quand le montant ne se divise pas exactement, et un aperçu de ce que chaque joueur paie à chaque échéance dans Réglages), équipes stables pour la saison (v24, case « Garder les mêmes équipes toute la saison », décochée par défaut : vues « Équipes du jour » et « Équipes de la saison » dans Équipes ; chaque match part de la saison, un absent laisse sa place, les remplaçants confirmés sont placés automatiquement dans l’ordre de confirmation, sans cote (`equipesDuMatch`) ; changement pour un match seulement ; équipe dans Stats, Joueurs et Ma réponse, filtre et classement des équipes), numéro de chandail (v25 : champ « Numéro de chandail » dans la fiche, sous le statut, rempli par le capitaine ou un assistant ; « #33 » à droite du nom dans Joueurs, à gauche du nom dans le choix du buteur et des passeurs), menu Gestion pour le staff (onglets Accès, puis Réglages : Modifier la ligue et saison de paiements, capitaine seulement ; liens directs `onglet=gestion` pour Accès et `onglet=gestion-reglages` ; les anciens `onglet=acces` et `onglet=gestion-acces` mènent à Accès) : l’onglet Paiements du capitaine ne montre que le suivi.
- Page d'accueil non connecté : présentation bêta sur invitation, contact, connexion au-dessus.
- Connexion : courriel et mot de passe seulement pour la bêta. Session persistante. Pas d'Instagram ni de Facebook. Google possible plus tard.

## À faire

La liste de travail est dans `TODO.md` (avant la mise en ligne, décisions en attente, améliorations, fonctions futures). La tenir à jour : ajouter ce qui est reporté, cocher ce qui est fait.

## Décisions prises

- **Hébergement** : GitHub Pages, sur le sous-domaine `flairplay.dweb.ca` (enregistrement CNAME chez l'hébergeur de `dweb.ca`, vers `<compte>.github.io`). Le dépôt doit être public pour Pages gratuit.
- **Déploiement** : chaque fusion dans `main` (par pull request) met le site en ligne (GitHub Pages, quelques minutes après la fusion). GitHub Actions seulement pour une vérification de syntaxe, en option.
- **Fichiers de publication** : `CNAME` (contient `flairplay.dweb.ca`, lu par GitHub Pages) et `.nojekyll` (publie les fichiers tels quels) à la racine. Ne pas les supprimer. Tout fichier du dépôt est publié sur le site : ne rien y mettre qui ne doive pas être public. L'ancienne version d'une seule page (`archive/index-v1.2.html`) a été retirée ; elle reste dans l'historique Git (premier commit).
- **Environnements Supabase** : un projet de développement (`ifzsicsncdjfbsrshxef`, données de test) et un projet de production (`uwuewqmaouyhezhatsgh`, région Canada Central). L'app choisit la production seulement sur `flairplay.dweb.ca`, le développement partout ailleurs (pastille « DÉVELOPPEMENT » affichée). Un script SQL est joué d'abord en développement, puis en production après la fusion de sa PR. Ne jamais jouer `supabase-schema-v4.sql` sur une base contenant de vraies données : il supprime toutes les tables.
- **Connexion** : courriel et mot de passe seulement pour la bêta, session persistante. Pas d'Instagram ni de Facebook. Google possible plus tard.
- **Style de ligue** : « Pick-up » seulement pour l'instant. « Plusieurs équipes » est grisé avec la mention « bientôt disponible ».
- **Page d'accueil non connecté** : connexion en premier, puis présentation bêta sur invitation et contact david.chacon@dweb.ca. La présentation est masquée sur les pages d'invitation.
- **Branches et pull requests** : `main` est la version stable, celle qui ira en ligne. On ne fait jamais de commit directement sur `main`. Chaque travail part de `main` sur une branche nommée selon son but (`feature/…`, `fix/…`, `chore/…`). On crée la branche et on travaille quand David le décide. Une fois le travail testé et approuvé par David, on ouvre une pull request, puis on la fusionne dans `main` (« Squash and merge » de préférence) et on supprime la branche. Ne jamais pousser ni fusionner sans l'accord de David.
- **Migrations SQL** : fichiers numérotés dans `sql/`, un seul fichier par branche qui touche la base (p. ex. `sql/supabase-schema-v18-<sujet>.sql`). Tant que la branche n'est pas fusionnée, on corrige ce même fichier au lieu d'en créer un nouveau. Une fois fusionné dans `main` et exécuté en production, le fichier est gelé : un changement suivant devient un nouveau fichier, dans une autre branche. Le statut de chaque fichier est tenu dans `sql/README.md`. Plus tard, passage possible au Supabase CLI.
- **Vocabulaire** : dans l’interface, une séance s’appelle « Match » (« Nouveau match », « Modifier ce match »). Dans le code et la base, le nom reste `seances` / `currentSeance`. Ne pas réintroduire « séance » dans les textes visibles.
- **Inscriptions libres** : on ne les ferme pas dans Supabase, car les joueurs invités créent leur compte avec `auth.signUp`. Un compte sans invitation ne donne accès à rien (vérifié lors de la revue de sécurité v18).

## Tests prévus

- Tests unitaires sur l'algorithme d'équilibrage des équipes (fonction pure, c'est le cœur de l'app).
- Quelques tests de bout en bout (Playwright) sur : connexion, invitation, présences, création d'équipes.

## Exploitation prévue

- Suivi des erreurs (Sentry, palier gratuit) pour voir les bogues des joueurs.
- Sauvegardes : vérifier le plan Supabase, garder la fonction d'export comme filet de sécurité.
- Versions : tags Git et CHANGELOG, pour savoir ce qui était en ligne quand un bogue est apparu.
- Logos déplacés vers Supabase Storage avec une limite de taille.

## Limites connues

- Les listes ne se mettent pas à jour en temps réel : il faut recharger ou changer d'onglet.
- L'app n'envoie pas de messages Messenger : le texte de présence est copié à la main.
- Confirmation par courriel : désactivée en développement, activée en production. Après la confirmation, le lien du courriel ramène sur l'invitation (`emailRedirectTo` dans `signUp`).
- Envoi de courriels : en production, par Resend (SMTP configuré dans Supabase, expéditeur `no-reply@dweb.ca`, limite de 30 par heure, modèles en français). En développement, service intégré de Supabase, limité à quelques courriels par heure. La clé API de Resend est seulement dans Supabase : jamais dans le code ni dans un message.
