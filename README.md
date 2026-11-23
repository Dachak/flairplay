# Flair Play

Application web pour les organisateurs de ligues de hockey amateur : ligues de garage, pick-up et pratiques.

En version bêta, sur invitation : [flairplay.dweb.ca](https://flairplay.dweb.ca)

## Ce que fait l'application

- Fiches joueurs : cote par position, forces et faiblesses
- Deux équipes de force égale, générées automatiquement et modifiables à la main
- Séances, présences avec date limite et liste d'attente
- Pointage des matchs en direct (buts et passes) et statistiques
- Rôles : capitaine, assistant et joueur

## Technique

- HTML, CSS et JavaScript, sans outil de build : `index.html`, `styles.css`, `app.js`
- [Supabase](https://supabase.com) pour l'authentification et la base de données. Les accès sont contrôlés dans la base, par des règles RLS.
- Hébergé sur GitHub Pages

Les scripts de la base de données sont dans [`sql/`](sql/README.md), avec leur ordre d'exécution.
