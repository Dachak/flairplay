# À faire : Flair Play

Liste de travail du projet. Cocher `[x]` une fois fait, puis retirer l'élément au prochain ménage.
Chaque élément devient une branche quand David décide de s'y mettre.

## Avant la mise en ligne

- [ ] Exécuter `sql/supabase-schema-v18-securite.sql` en développement, tester, puis en production après la fusion de la PR.
- [ ] Supabase production : vérifier que la confirmation par courriel est activée.
- [ ] Supabase (développement et production) : longueur minimale du mot de passe à 8 (Authentication). Aujourd'hui, seule l'interface l'exige.
- [ ] GitHub Pages : rendre le dépôt public, activer Pages, ajouter le CNAME `flairplay.dweb.ca` chez l'hébergeur de `dweb.ca`.
- [ ] Tester la section Équipes partagées (v15) et les noms d'équipes.

## Décisions en attente

- Aucune pour l’instant.

## Améliorations

- [ ] **Formulaire des séances** (Présences) : séparer « Créer une séance » et « Modifier cette séance », et permettre de renommer une séance existante (le nom n'est pas enregistré par « Enregistrer les réglages »).
- [ ] **Places d'une séance** : deux joueurs qui répondent « oui » au même instant peuvent dépasser le nombre de places de un (`repondre_presence` ne verrouille pas la séance). Correctif SQL simple (`for update`).
- [ ] `sql/README.md` : retirer la note sur v14, qui ne sert plus.
- [ ] Découper `app.js` en modules par fonctionnalité.

## Fonctions futures

- Page publique des équipes (lecture seule, sans connexion).
- Chanson de célébration et annonceur maison.
- Paiements (modèle dans le projet Claude « Flair play », doc `claude/modele-paiements.md`).
- Logos vers Supabase Storage, avec une limite de taille.
- Temps réel.
- Plusieurs équipes par séance.

Tests et exploitation prévus (Playwright, Sentry, CHANGELOG) : voir `CLAUDE.md`.
