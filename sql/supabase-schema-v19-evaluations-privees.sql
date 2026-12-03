-- =====================================================================
-- v19 : évaluations visibles par le staff seulement
-- Un joueur qui n'est ni capitaine ni assistant ne voit aucune cote, force ou faiblesse :
-- ni celles des autres, ni la sienne dans la ligue. Il voit seulement sa propre fiche (« Ma fiche »).
-- À exécuter d'abord dans le projet de développement, puis en production
-- après la fusion de la PR. À exécuter après v18.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

-- ---------- 1. Évaluations de la ligue (league_players) : staff seulement ----------
-- Avant : tout membre de la ligue lisait les cotes, forces et faiblesses de tous les joueurs.
drop policy if exists "inscriptions : voir si membre" on public.league_players;
drop policy if exists "inscriptions : voir si staff" on public.league_players;
create policy "inscriptions : voir si staff" on public.league_players for select
  using (public.is_super_admin() or public.is_league_staff(league_id));

-- ---------- 2. Fiches de base (players) : le joueur, le staff de ses ligues, le super admin ----------
-- Avant : les membres d'une ligue lisaient la fiche de base (auto-évaluation comprise) des autres joueurs.
-- is_admin_of_player couvre le capitaine et les assistants des ligues où la fiche est inscrite (v13).
drop policy if exists "fiche : voir" on public.players;
create policy "fiche : voir" on public.players for select
  using (user_id = auth.uid() or public.is_super_admin() or public.is_admin_of_player(id)
         or public.is_request_admin_of_player(id));

-- ---------- 3. Liste des joueurs pour les membres, sans aucune évaluation ----------
-- Nom, sexe, statut, positions (sans la cote), rôle dans la ligue et date d'ajout.
-- Réservée aux membres de la ligue (et au super admin).
create or replace function public.joueurs_de_la_ligue(p_league uuid)
returns table (player_id uuid, name text, sexe text, statut text, positions text[], role text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select lp.player_id, p.name, p.sexe, lp.statut,
         array(select jsonb_object_keys(coalesce(lp.ratings, '{}'::jsonb))),
         coalesce(lm.role, 'player'),
         p.created_at
  from public.league_players lp
  join public.players p on p.id = lp.player_id
  left join public.league_members lm on lm.league_id = lp.league_id and lm.user_id = p.user_id
  where lp.league_id = p_league
    and (public.is_super_admin() or public.is_league_member(p_league));
$$;
revoke all on function public.joueurs_de_la_ligue(uuid) from public, anon;
grant execute on function public.joueurs_de_la_ligue(uuid) to authenticated;

-- ---------- Vérification ----------
-- Doit afficher les deux règles de lecture : « fiche : voir » et « inscriptions : voir si staff »
select tablename, policyname from pg_policies
where schemaname = 'public' and cmd = 'SELECT' and tablename in ('players', 'league_players')
order by tablename;
