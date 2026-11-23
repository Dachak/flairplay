-- Patch v8b (à exécuter dans le SQL Editor de Supabase, après le script v8)
-- Accorde les permissions de base sur les nouvelles tables aux utilisateurs connectés.
-- Sans risque à exécuter plusieurs fois. Les règles de sécurité (RLS) restent en place.

grant select, insert, update, delete on public.seances to authenticated;
grant select, insert, update, delete on public.presences to authenticated;
grant select, insert, update, delete on public.matches to authenticated;
grant select, insert, update, delete on public.match_events to authenticated;

-- Vérification : doit retourner les deux tables (sinon, exécute d'abord le script v8)
select to_regclass('public.seances') as seances, to_regclass('public.presences') as presences;
