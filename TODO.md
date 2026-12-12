# À faire : Flair Play

Liste de travail du projet. Cocher `[x]` une fois fait, puis retirer l'élément au prochain ménage.
Chaque élément devient une branche quand David décide de s'y mettre.

## Mise en ligne

Faite le 2026-12-10 : GitHub Pages sur `https://flairplay.dweb.ca` (HTTPS), DNS chez Nuagerie, courriels par Resend (SMTP de Supabase en production, `no-reply@dweb.ca`, 30 par heure), modèles en français (confirmation et mot de passe), confirmation par courriel activée. Parcours testés : mot de passe oublié, invitation complète, équipes partagées.

## Décisions en attente

- Aucune pour l’instant.

## Améliorations

- [ ] **Match en temps réel** : deux personnes (une par équipe) doivent pouvoir noter les buts en même temps et voir ceux de l'autre sans changer d'onglet (Supabase Realtime sur `match_events` et `matches`). Aujourd'hui, les buts de l'autre appareil n'apparaissent qu'en revenant sur l'onglet Match.
- [ ] **Places d'un match** : deux joueurs qui répondent « oui » au même instant peuvent dépasser le nombre de places de un (`repondre_presence` ne verrouille pas la séance). Correctif SQL simple (`for update`).
- [ ] Découper `app.js` en modules par fonctionnalité.
- [ ] **Mode clair** : retravailler les couleurs (contrastes, boutons, équipes, tableau de marque), puis le réactiver, soit selon l'appareil, soit par un choix dans le menu. En attendant, l'app est en mode sombre pour tous (palette claire gardée dans `styles.css`, sous `[data-theme="light"]`).

## Fonctions futures

- Page publique des équipes (lecture seule, sans connexion).
- Chanson de célébration et annonceur maison.
- Paiements (modèle dans le projet Claude « Flair play », doc `claude/modele-paiements.md`).
- Logos vers Supabase Storage, avec une limite de taille.
- Temps réel.
- Plusieurs équipes par séance.

Tests et exploitation prévus (Playwright, Sentry, CHANGELOG) : voir `CLAUDE.md`.
