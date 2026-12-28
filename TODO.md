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

## Fonctions futures

- **Équipes régulières** (priorité 2 de la feuille de route) : garder les mêmes équipes toutes les semaines (mêmes joueurs, même nom), et ne les ajuster que selon les absences et les remplaçants confirmés, au lieu de les générer à chaque match. À penser avec le chantier des saisons (équipes propres à chaque saison).
- Page publique des équipes (lecture seule, sans connexion).
- Chanson de célébration et annonceur maison.
- **Saisons pour toute l'app** (prochain gros changement, dans sa propre PR) : une ligue a plusieurs saisons (p. ex. hiver, été), et chaque saison a ses propres données : joueurs réguliers et remplaçants, matchs et présences, statistiques, paiements. Il faudra choisir la saison affichée, passer d'une saison à l'autre, et prévoir le passage des données actuelles vers une première saison. En attendant, Paiements ne permet qu'une saison par ligue (« Nouvelle saison » est grisé, « Fonction à venir », et la base refuse une deuxième saison).
- **Paiements, suite** (la section Paiements v21 est livrée) :
  - inclure saisons, échéances, parts et paiements dans l'export et la restauration du super admin ;
  - rappel automatique par courriel (Resend, Edge Function) : à faire seulement avec l'accord de David, car le courriel du joueur passerait par un service externe (règle 2) ;
  - notification Web Push 2 semaines avant une échéance (avec les notifications ci-dessous) ;
  - donner aux assistants le suivi des paiements, si David le souhaite ;
  - plusieurs saisons de paiements par ligue (avec le chantier « Saisons pour toute l'app »).
- Logos vers Supabase Storage, avec une limite de taille.
- Temps réel.
- Plusieurs équipes par séance.
- **Aide à l'installation de l'app** (sans SQL) : sur iPhone, Safari ne propose jamais d'installer un site. Afficher un encadré seulement aux visiteurs sur iPhone qui n'ont pas encore installé l'app (« Touche Partager ⬆️, puis Sur l'écran d'accueil »), avec « Plus tard » qui le masque quelques semaines. Sur Android, Chrome propose déjà l'installation (manifeste en place depuis la PR #17) ; ajouter un bouton « Installer l'app » dans le menu, au cas où le joueur aurait fermé la proposition. À faire avant les notifications.
- **Notifications (Web Push)** : nouveau match, rappel avant la date limite, place libérée (« tu es confirmé »), équipes prêtes. Android : possible même sans installer l'app. iPhone : seulement si l'app est installée sur l'écran d'accueil (iOS 16.4 ou plus récent), d'où l'aide à l'installation. À construire : service worker ; bouton « Activer les notifications » (dans « Ma fiche ») ; table des abonnements avec RLS (nouveau fichier SQL) ; Edge Function Supabase pour l'envoi (clé privée VAPID seulement dans les secrets de Supabase, jamais dans le code) ; choix des notifications par joueur. Aucune coordonnée de joueur dans le contenu. Garder le texte Messenger comme canal principal au début.

Tests et exploitation prévus (Playwright, Sentry, CHANGELOG) : voir `CLAUDE.md`.
