# À faire : Flair Play

Liste de travail du projet. Cocher `[x]` une fois fait, puis retirer l'élément au prochain ménage.
Chaque élément devient une branche quand David décide de s'y mettre.

## Avant la mise en ligne

- [ ] **Service d'envoi de courriels (SMTP)** pour la production : le service intégré de Supabase n'envoie que quelques courriels par heure. Créer un compte (Resend, Brevo…), vérifier le domaine `dweb.ca` (enregistrements DNS), puis renseigner Authentication → Emails → SMTP Settings. À faire avant d'inviter une vraie ligue.
- [ ] **Courriel de confirmation en français** (production) : Authentication → Emails → Templates → Confirm signup.
- [ ] Supabase production : vérifier que la confirmation par courriel est activée.
- [ ] Supabase développement : longueur minimale du mot de passe à 8 (Authentication → Sign In / Providers → Email). Production : fait le 2026-12-08.
- [ ] GitHub Pages : rendre le dépôt public (Settings → General), activer Pages (Settings → Pages : branche `main`, dossier `/ (root)`, domaine `flairplay.dweb.ca`, Enforce HTTPS). Fichiers `CNAME` et `.nojekyll` déjà dans le dépôt.
- [ ] DNS chez l'hébergeur de `dweb.ca` : enregistrement CNAME `flairplay` → `dachak.github.io`.
- [ ] Vérifier `https://flairplay.dweb.ca` : pas de pastille DÉVELOPPEMENT (projet de production), connexion avec le compte de production.
- [ ] Tester la section Équipes partagées (v15) et les noms d'équipes.

## Décisions en attente

- Aucune pour l’instant.

## Améliorations

- [ ] **Match en temps réel** : deux personnes (une par équipe) doivent pouvoir noter les buts en même temps et voir ceux de l'autre sans changer d'onglet (Supabase Realtime sur `match_events` et `matches`). Aujourd'hui, les buts de l'autre appareil n'apparaissent qu'en revenant sur l'onglet Match.
- [ ] **Places d'un match** : deux joueurs qui répondent « oui » au même instant peuvent dépasser le nombre de places de un (`repondre_presence` ne verrouille pas la séance). Correctif SQL simple (`for update`).
- [ ] Découper `app.js` en modules par fonctionnalité.

## Fonctions futures

- Page publique des équipes (lecture seule, sans connexion).
- Chanson de célébration et annonceur maison.
- Paiements (modèle dans le projet Claude « Flair play », doc `claude/modele-paiements.md`).
- Logos vers Supabase Storage, avec une limite de taille.
- Temps réel.
- Plusieurs équipes par séance.

Tests et exploitation prévus (Playwright, Sentry, CHANGELOG) : voir `CLAUDE.md`.
