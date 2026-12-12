-- Flair Play : v20, lien d'invitation ouvert par un joueur déjà dans la ligue
-- À exécuter dans le SQL Editor de Supabase, d'abord en développement, puis en production
-- après la fusion de la PR. Sans risque à rejouer.
--
-- get_invitation renvoie trois colonnes de plus :
--   deja_membre        : la personne connectée fait déjà partie de la ligue (même règle que request_join)
--   demande_en_attente : sa demande d'adhésion attend l'approbation du capitaine
--   league_id          : l'identifiant de la ligue, donné seulement si deja_membre (pour l'y ramener)
-- Un visiteur non connecté reçoit false, false et null : rien de plus qu'avant.
-- Le type de retour change : il faut supprimer la fonction avant de la recréer.

drop function if exists public.get_invitation(text);

create function public.get_invitation(p_token text)
returns table (
  kind text,
  league_name text,
  valid boolean,
  has_fiche boolean,
  deja_membre boolean,
  demande_en_attente boolean,
  league_id uuid
)
language sql stable security definer set search_path = public as $$
  with i as (
    select inv.*, l.name as nom_ligue,
           -- Déjà joueur de la ligue, ou membre sans être capitaine : request_join refuserait
           (auth.uid() is not null and (
              exists (select 1 from public.league_players lp
                      join public.players p on p.id = lp.player_id
                      where lp.league_id = inv.league_id and p.user_id = auth.uid())
              or exists (select 1 from public.league_members m
                         where m.league_id = inv.league_id and m.user_id = auth.uid()
                           and m.role <> 'admin')
           )) as membre
    from public.invitations inv
    left join public.leagues l on l.id = inv.league_id
    where inv.token = p_token
  )
  select i.kind,
         i.nom_ligue,
         (not i.revoked and i.used_at is null and i.expires_at > now()),
         exists (select 1 from public.players p where p.user_id = auth.uid()),
         coalesce(i.membre, false),
         (auth.uid() is not null and exists (
            select 1 from public.join_requests r
            where r.league_id = i.league_id and r.user_id = auth.uid() and r.etat = 'en_attente')),
         case when i.membre then i.league_id end
  from i;
$$;

revoke all on function public.get_invitation(text) from public;
grant execute on function public.get_invitation(text) to anon, authenticated;

-- Vérification : doit afficher 7 colonnes, dont deja_membre, demande_en_attente et league_id
select proname, pg_get_function_result(oid) from pg_proc where proname = 'get_invitation';
