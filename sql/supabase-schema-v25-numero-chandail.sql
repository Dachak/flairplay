-- =====================================================================
-- v25 : numéro de chandail
-- Un numéro par joueur et par ligue (league_players.numero, de 0 à 99, vide au départ),
-- gardé d'une saison à l'autre comme les cotes. Le capitaine et les assistants le modifient
-- (règle « inscriptions : modifier si staff », v18). Tous les membres de la ligue le voient :
-- il passe par les listes sans évaluation (joueurs_de_la_saison, joueurs_de_la_ligue).
-- À exécuter d'abord dans le projet de développement, puis en production
-- après la fusion de la PR. À exécuter après v24.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

-- ---------- 1. Colonne numero ----------
alter table public.league_players add column if not exists numero smallint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'league_players_numero_check'
                 and conrelid = 'public.league_players'::regclass) then
    alter table public.league_players add constraint league_players_numero_check
      check (numero is null or numero between 0 and 99);
  end if;
end $$;

-- Droit de modifier la colonne (v18 limite la modification à certaines colonnes)
grant update (numero) on public.league_players to authenticated;

-- ---------- 2. Listes des joueurs sans évaluation : numéro ajouté ----------
-- Le type de retour change : les fonctions sont supprimées puis recréées.
drop function if exists public.joueurs_de_la_saison(uuid);
create function public.joueurs_de_la_saison(p_saison uuid)
returns table (player_id uuid, name text, sexe text, statut text, positions text[], role text, created_at timestamptz, numero smallint)
language sql stable security definer set search_path = public as $$
  select sm.player_id, p.name, p.sexe, sm.statut,
         array(select jsonb_object_keys(coalesce(lp.ratings, '{}'::jsonb))),
         coalesce(lm.role, 'player'),
         p.created_at,
         lp.numero
  from public.saison_membres sm
  join public.saisons s on s.id = sm.saison_id
  join public.league_players lp on lp.league_id = s.league_id and lp.player_id = sm.player_id
  join public.players p on p.id = sm.player_id
  left join public.league_members lm on lm.league_id = s.league_id and lm.user_id = p.user_id
  where sm.saison_id = p_saison and public.is_member_of_saison(p_saison);
$$;
revoke all on function public.joueurs_de_la_saison(uuid) from public, anon;
grant execute on function public.joueurs_de_la_saison(uuid) to authenticated;

drop function if exists public.joueurs_de_la_ligue(uuid);
create function public.joueurs_de_la_ligue(p_league uuid)
returns table (player_id uuid, name text, sexe text, statut text, positions text[], role text, created_at timestamptz, numero smallint)
language sql stable security definer set search_path = public as $$
  select lp.player_id, p.name, p.sexe, lp.statut,
         array(select jsonb_object_keys(coalesce(lp.ratings, '{}'::jsonb))),
         coalesce(lm.role, 'player'),
         p.created_at,
         lp.numero
  from public.league_players lp
  join public.players p on p.id = lp.player_id
  left join public.league_members lm on lm.league_id = lp.league_id and lm.user_id = p.user_id
  where lp.league_id = p_league
    and (public.is_super_admin() or public.is_league_member(p_league));
$$;
revoke all on function public.joueurs_de_la_ligue(uuid) from public, anon;
grant execute on function public.joueurs_de_la_ligue(uuid) to authenticated;

-- ---------- Vérification ----------
-- Doit afficher une ligne : numero | smallint | UPDATE
select c.column_name, c.data_type, p.privilege_type
from information_schema.columns c
join information_schema.column_privileges p
  on p.table_schema = c.table_schema and p.table_name = c.table_name and p.column_name = c.column_name
where c.table_schema = 'public' and c.table_name = 'league_players' and c.column_name = 'numero'
  and p.grantee = 'authenticated' and p.privilege_type = 'UPDATE';
