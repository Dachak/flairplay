-- Patch v7 (à exécuter une seule fois dans le SQL Editor de Supabase)
-- Permet de refaire une demande après un retrait de la ligue
-- (la demande précédente est alors encore marquée « approuvee »).
-- Les membres actuels restent bloqués par le contrôle de league_members.

create or replace function public.request_join(
  p_token text,
  p_name text default null,
  p_sexe text default null,
  p_statut text default 'Régulier',
  p_ratings jsonb default '{}'::jsonb,
  p_forces text[] default '{}',
  p_faiblesses text[] default '{}'
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  inv public.invitations%rowtype;
  mine uuid;
  etat_actuel text;
  rid uuid;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;

  select * into inv from public.invitations where token = p_token;
  if not found or inv.kind <> 'joueur' then
    raise exception 'Lien d''invitation invalide';
  end if;
  if inv.revoked then raise exception 'Ce lien n''est plus actif'; end if;
  if inv.expires_at <= now() then raise exception 'Ce lien a expiré'; end if;

  if exists (select 1 from public.league_members
             where league_id = inv.league_id and user_id = auth.uid()) then
    raise exception 'Tu fais déjà partie de cette ligue';
  end if;

  select etat into etat_actuel from public.join_requests
    where league_id = inv.league_id and user_id = auth.uid();
  if etat_actuel = 'en_attente' then
    raise exception 'Ta demande est déjà en attente d''approbation';
  end if;

  -- Une seule fiche par compte, réutilisée si elle existe déjà
  select id into mine from public.players where user_id = auth.uid();
  if mine is null then
    if p_name is null or btrim(p_name) = '' then
      raise exception 'Crée ta fiche de joueur pour continuer';
    end if;
    insert into public.players (user_id, name, sexe, ratings, forces, faiblesses)
    values (auth.uid(), btrim(p_name), p_sexe,
            coalesce(p_ratings, '{}'::jsonb), coalesce(p_forces, '{}'), coalesce(p_faiblesses, '{}'))
    returning id into mine;
  end if;

  -- Nouvelle demande, nouvelle tentative après un refus, ou après un retrait de la ligue
  insert into public.join_requests (league_id, user_id, player_id, statut_demande, etat)
  values (inv.league_id, auth.uid(), mine, coalesce(p_statut, 'Régulier'), 'en_attente')
  on conflict (league_id, user_id) do update
    set etat = 'en_attente',
        player_id = excluded.player_id,
        statut_demande = excluded.statut_demande,
        created_at = now(),
        decided_at = null,
        decided_by = null
    where public.join_requests.etat in ('refusee', 'approuvee')
  returning id into rid;

  if rid is null then raise exception 'Cette demande a déjà été traitée'; end if;
  return rid;
end $$;
