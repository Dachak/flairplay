-- =====================================================================
-- v18 : correctifs de sécurité (revue avant la mise en ligne)
-- À exécuter d'abord dans le projet de développement, puis en production
-- après la fusion de la PR.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

-- ---------- 1. Invitations : seul « revoked » se modifie ----------
-- Avant : un capitaine ou un assistant pouvait modifier toutes les colonnes de son lien de joueur
-- (kind = 'organisateur', league_id = null, max_ligues = 99), puis s'en servir pour faire
-- d'un compte quelconque un organisateur avec le quota de son choix.
-- L'app ne modifie que « revoked » (désactiver un lien).
revoke update on public.invitations from authenticated;
grant update (revoked) on public.invitations to authenticated;

-- ---------- 2. Inscriptions : le staff n'inscrit que des fiches sans compte ----------
-- Avant : un capitaine ou un assistant pouvait inscrire dans sa ligue la fiche de n'importe quel joueur
-- (par exemple un joueur vu dans une autre ligue), ou changer le player_id d'une inscription.
-- Il devenait alors « admin » de ce joueur : lecture de ses coordonnées, modification et suppression de sa fiche.
-- Les joueurs avec un compte passent par request_join et approve_request (fonctions sécurisées, non touchées).
create or replace function public.is_fiche_sans_compte(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.players where id = pid and user_id is null);
$$;
revoke all on function public.is_fiche_sans_compte(uuid) from public, anon;
grant execute on function public.is_fiche_sans_compte(uuid) to authenticated;

drop policy if exists "inscriptions : gérer si staff" on public.league_players;
drop policy if exists "inscriptions : ajouter si staff (fiche sans compte)" on public.league_players;
drop policy if exists "inscriptions : modifier si staff" on public.league_players;
drop policy if exists "inscriptions : retirer si staff" on public.league_players;

create policy "inscriptions : ajouter si staff (fiche sans compte)" on public.league_players for insert
  with check (public.is_super_admin()
              or (public.is_league_staff(league_id) and public.is_fiche_sans_compte(player_id)));
create policy "inscriptions : modifier si staff" on public.league_players for update
  using (public.is_super_admin() or public.is_league_staff(league_id))
  with check (public.is_super_admin() or public.is_league_staff(league_id));
create policy "inscriptions : retirer si staff" on public.league_players for delete
  using (public.is_super_admin() or public.is_league_staff(league_id));
-- La lecture reste couverte par « inscriptions : voir si membre » (v4).

-- Une inscription ne change ni de ligue ni de joueur : seule l'évaluation se modifie.
revoke update on public.league_players from authenticated;
grant update (statut, ratings, forces, faiblesses) on public.league_players to authenticated;

-- ---------- 3. Fiches de joueurs ----------
-- a) Suppression : le super admin, ou le staff pour une fiche sans compte seulement.
--    Avant : le staff d'une ligue pouvait supprimer la fiche d'un joueur avec compte,
--    ce qui l'effaçait de toutes ses ligues (présences, coordonnées comprises).
--    L'app ne supprime jamais de fiche : « retirer de la ligue » supprime l'inscription.
drop policy if exists "fiche : supprimer si admin" on public.players;
drop policy if exists "fiche : supprimer (super admin, ou staff si sans compte)" on public.players;
create policy "fiche : supprimer (super admin, ou staff si sans compte)" on public.players for delete
  using (public.is_super_admin() or (user_id is null and public.is_admin_of_player(id)));

-- b) Lecture : les fiches sans compte ne sont plus visibles par le staff de toutes les ligues,
--    seulement par les membres des ligues où elles sont inscrites.
drop policy if exists "fiche : voir" on public.players;
create policy "fiche : voir" on public.players for select
  using (user_id = auth.uid() or public.is_super_admin() or public.shares_league(id)
         or public.is_request_admin_of_player(id));

-- c) Modification : la fiche de base d'un joueur avec compte appartient au joueur.
--    Le staff ne modifie que les fiches sans compte ; pour un joueur avec compte, il modifie
--    seulement l'évaluation propre à sa ligue (league_players).
--    Avant : le staff d'une ligue pouvait changer le nom, le sexe et les cotes de base
--    d'un joueur avec compte, ce qui touchait toutes ses ligues.
drop policy if exists "fiche : modifier la sienne ou si admin" on public.players;
drop policy if exists "fiche : modifier (le joueur, ou staff si sans compte)" on public.players;
create policy "fiche : modifier (le joueur, ou staff si sans compte)" on public.players for update
  using (user_id = auth.uid() or public.is_super_admin()
         or (user_id is null and public.is_admin_of_player(id)))
  with check (user_id = auth.uid() or public.is_super_admin()
              or (user_id is null and public.is_admin_of_player(id)));

-- d) Le compte lié à une fiche ne change pas par l'API (sauf super admin).
--    Avant : le staff pouvait lier une fiche sans compte à un compte quelconque.
--    Les opérations faites dans le tableau de bord Supabase (auth.uid() vide) restent permises,
--    par exemple la suppression d'un compte, qui remet user_id à null.
create or replace function public.protect_player_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.user_id is distinct from old.user_id
     and auth.uid() is not null
     and not public.is_super_admin() then
    raise exception 'Le compte lié à cette fiche ne peut pas être changé';
  end if;
  return new;
end $$;

-- ---------- 4. Ligues : le créateur ne change pas ----------
-- Avant : un capitaine pouvait remplacer created_by par un autre compte
-- et ainsi dépasser son quota de ligues (le quota compte les ligues dont il est le créateur).
create or replace function public.protect_league_creator()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.created_by is distinct from old.created_by
     and auth.uid() is not null
     and not public.is_super_admin() then
    raise exception 'Le créateur de la ligue ne peut pas être changé';
  end if;
  return new;
end $$;
drop trigger if exists leagues_protect_creator on public.leagues;
create trigger leagues_protect_creator before update on public.leagues
  for each row execute function public.protect_league_creator();

-- ---------- 5. Visiteurs anonymes : aucun accès direct aux tables ----------
-- v4 l'avait fait pour les tables existantes ; les tables créées ensuite (séances, présences,
-- coordonnées) ont pu recevoir des droits automatiques. La RLS les bloquait déjà : ceci est une seconde barrière.
-- get_invitation (fonction) reste accessible avant connexion.
revoke all on all tables in schema public from anon;

-- ---------- Vérification ----------
-- Doit afficher : invitations -> revoked ; league_players -> statut, ratings, forces, faiblesses
select table_name, string_agg(column_name, ', ' order by column_name) as colonnes_modifiables
from information_schema.column_privileges
where grantee = 'authenticated' and privilege_type = 'UPDATE'
  and table_schema = 'public' and table_name in ('invitations', 'league_players')
group by table_name;
