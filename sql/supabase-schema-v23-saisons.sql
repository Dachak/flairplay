-- =====================================================================
-- v23 : saisons pour toute l'app
-- Chaque saison a son effectif (réguliers et remplaçants), ses matchs, ses statistiques et ses paiements.
-- Les cotes, forces et faiblesses restent propres à la ligue (league_players).
-- Un lien d'invitation vise une saison ; la demande d'un joueur aussi.
-- Les ligues existantes reçoivent une saison (leur saison de paiements, ou « Première saison »),
-- avec tous leurs joueurs, matchs, liens et demandes.
-- À exécuter d'abord dans le projet de développement, puis en production juste après la fusion
-- de la PR. À exécuter après v22.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

-- ---------- 1. Effectif d'une saison ----------
create table if not exists public.saison_membres (
  saison_id uuid not null references public.saisons(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  statut text not null default 'Régulier' check (statut in ('Régulier', 'Remplaçant')),
  created_at timestamptz not null default now(),
  primary key (saison_id, player_id)
);
create index if not exists saison_membres_player_idx on public.saison_membres(player_id);

-- ---------- 2. Saison des matchs, des liens et des demandes ----------
-- Sans « on delete » : une saison qui a des matchs ne se supprime pas (supprimer la ligue reste possible).
alter table public.seances add column if not exists saison_id uuid references public.saisons(id);
alter table public.matches add column if not exists saison_id uuid references public.saisons(id);
alter table public.invitations add column if not exists saison_id uuid references public.saisons(id) on delete cascade;
alter table public.join_requests add column if not exists saison_id uuid references public.saisons(id) on delete cascade;
create index if not exists seances_saison_idx on public.seances(saison_id);
create index if not exists matches_saison_idx on public.matches(saison_id);

-- ---------- 3. Fonctions d'aide ----------
create or replace function public.jour_local()
returns date language sql stable as $$ select (now() at time zone 'America/Toronto')::date $$;

-- Saison affichée par défaut : celle qui couvre aujourd'hui, sinon la prochaine qui commence, sinon la plus récente
create or replace function public.saison_par_defaut(lid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select s.id from public.saisons s where s.league_id = lid
  order by (public.jour_local() between s.date_debut and s.date_fin) desc,
           (s.date_debut > public.jour_local()) desc,
           case when s.date_debut > public.jour_local() then s.date_debut end asc,
           s.date_debut desc, s.created_at desc
  limit 1;
$$;
create or replace function public.ligue_de_saison(sid uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select league_id from public.saisons where id = sid;
$$;
create or replace function public.is_staff_of_saison(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.saisons s where s.id = sid and public.is_league_staff(s.league_id));
$$;
create or replace function public.is_member_of_saison(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.saisons s where s.id = sid and public.is_league_member(s.league_id));
$$;
create or replace function public.saison_terminee(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.saisons s where s.id = sid and s.date_fin < public.jour_local());
$$;
revoke all on function public.saison_par_defaut(uuid) from public, anon;
grant execute on function public.saison_par_defaut(uuid) to authenticated;
revoke all on function public.ligue_de_saison(uuid) from public, anon;
grant execute on function public.ligue_de_saison(uuid) to authenticated;
revoke all on function public.is_staff_of_saison(uuid) from public, anon;
grant execute on function public.is_staff_of_saison(uuid) to authenticated;
revoke all on function public.is_member_of_saison(uuid) from public, anon;
grant execute on function public.is_member_of_saison(uuid) to authenticated;
revoke all on function public.saison_terminee(uuid) from public, anon;
grant execute on function public.saison_terminee(uuid) to authenticated;

-- ---------- 4. Reprise des données existantes ----------
-- a) Une saison pour chaque ligue qui n'en a pas : début au premier match (ou aujourd'hui), fin un an plus tard
insert into public.saisons (league_id, nom, date_debut, date_fin)
select l.id, 'Première saison', d.debut, (d.debut + interval '1 year' - interval '1 day')::date
from public.leagues l
cross join lateral (select coalesce(min(se.date_seance), public.jour_local()) as debut
                    from public.seances se where se.league_id = l.id) d
where not exists (select 1 from public.saisons s where s.league_id = l.id);

-- b) Effectif et parts de paiement : une seule fois par ligue (ligue dont aucune saison n'a encore d'effectif).
--    Le trigger des parts (plus bas) est retiré le temps de la reprise : pas de date d'arrivée pour ces joueurs.
drop trigger if exists saison_membre_parts on public.saison_membres;
with ligues as (
  select l.id from public.leagues l
  where not exists (select 1 from public.saison_membres sm join public.saisons s on s.id = sm.saison_id
                    where s.league_id = l.id)
),
ins as (
  insert into public.saison_membres (saison_id, player_id, statut)
  select public.saison_par_defaut(lp.league_id), lp.player_id, lp.statut
  from public.league_players lp join ligues g on g.id = lp.league_id
  on conflict do nothing
  returning saison_id, player_id, statut
)
insert into public.saison_joueurs (saison_id, player_id)
select i.saison_id, i.player_id from ins i
where i.statut = 'Régulier'
on conflict do nothing;
-- b2) Autres saisons sans effectif, mais avec des parts de paiement (créées avant v23, où la saison comptait
--     tous les réguliers de la ligue) : leurs joueurs à part deviennent les réguliers de cette saison.
insert into public.saison_membres (saison_id, player_id, statut)
select j.saison_id, j.player_id, 'Régulier'
from public.saison_joueurs j
join public.saisons s on s.id = j.saison_id
join public.league_players lp on lp.league_id = s.league_id and lp.player_id = j.player_id
where not exists (select 1 from public.saison_membres sm where sm.saison_id = j.saison_id)
on conflict do nothing;

-- c) Matchs, liens et demandes rattachés à la saison de leur ligue
update public.seances set saison_id = public.saison_par_defaut(league_id) where saison_id is null;
update public.matches m set saison_id = coalesce((select se.saison_id from public.seances se where se.id = m.seance_id),
                                                 public.saison_par_defaut(m.league_id))
where m.saison_id is null;
update public.invitations set saison_id = public.saison_par_defaut(league_id) where kind = 'joueur' and saison_id is null;
update public.join_requests set saison_id = public.saison_par_defaut(league_id) where saison_id is null;

alter table public.seances alter column saison_id set not null;
alter table public.matches alter column saison_id set not null;
alter table public.join_requests alter column saison_id set not null;
alter table public.invitations drop constraint if exists invitations_saison_check;
alter table public.invitations add constraint invitations_saison_check check (kind <> 'joueur' or saison_id is not null);

-- Une demande par saison (avant : une par ligue)
alter table public.join_requests drop constraint if exists join_requests_league_id_user_id_key;
create unique index if not exists join_requests_saison_user_uniq on public.join_requests(saison_id, user_id);

-- ---------- 5. Automatismes ----------
-- Saison manquante (p. ex. ancienne page encore ouverte) : la saison par défaut de la ligue.
-- La saison doit toujours appartenir à la même ligue.
create or replace function public.remplir_saison()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.saison_id is null and new.league_id is not null then
    new.saison_id := public.saison_par_defaut(new.league_id);
  end if;
  if new.saison_id is not null and public.ligue_de_saison(new.saison_id) is distinct from new.league_id then
    raise exception 'Cette saison n''appartient pas à cette ligue';
  end if;
  return new;
end $$;
drop trigger if exists seances_saison on public.seances;
create trigger seances_saison before insert or update of saison_id, league_id on public.seances
  for each row execute function public.remplir_saison();
-- Match noté : la saison de son match prévu (séance), sinon la saison par défaut
create or replace function public.remplir_saison_match()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.seance_id is not null and (TG_OP = 'INSERT' or new.seance_id is distinct from old.seance_id) then
    select saison_id into new.saison_id from public.seances where id = new.seance_id;
  end if;
  if new.saison_id is null and new.league_id is not null then
    new.saison_id := public.saison_par_defaut(new.league_id);
  end if;
  if new.saison_id is not null and public.ligue_de_saison(new.saison_id) is distinct from new.league_id then
    raise exception 'Cette saison n''appartient pas à cette ligue';
  end if;
  return new;
end $$;
drop trigger if exists matches_saison on public.matches;
create trigger matches_saison before insert or update of saison_id, league_id, seance_id on public.matches
  for each row execute function public.remplir_saison_match();
drop trigger if exists invitations_saison on public.invitations;
create trigger invitations_saison before insert on public.invitations
  for each row when (new.kind = 'joueur') execute function public.remplir_saison();
drop trigger if exists join_requests_saison on public.join_requests;
create trigger join_requests_saison before insert or update of saison_id on public.join_requests
  for each row execute function public.remplir_saison();

-- Nouvelle ligue : une première saison (début aujourd'hui, un an)
create or replace function public.saison_initiale()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.saisons (league_id, nom, date_debut, date_fin)
  values (new.id, 'Première saison', public.jour_local(), (public.jour_local() + interval '1 year' - interval '1 day')::date);
  return new;
end $$;
drop trigger if exists on_league_saison on public.leagues;
create trigger on_league_saison after insert on public.leagues
  for each row execute function public.saison_initiale();

-- Un régulier ajouté à une saison entre dans les parts de paiement (arrivée aujourd'hui si la saison a commencé).
-- Les départs restent gérés par le capitaine (Gestion › Réglages).
create or replace function public.parts_du_membre()
returns trigger language plpgsql security definer set search_path = public as $$
declare d date;
begin
  if new.statut = 'Régulier' then
    select date_debut into d from public.saisons where id = new.saison_id;
    insert into public.saison_joueurs (saison_id, player_id, date_arrivee)
    values (new.saison_id, new.player_id, case when public.jour_local() > d then public.jour_local() end)
    on conflict do nothing;
  end if;
  return new;
end $$;
create trigger saison_membre_parts after insert or update of statut on public.saison_membres
  for each row execute function public.parts_du_membre();

-- Retrait d'une saison : jamais dans une saison terminée ; un assistant ne retire ni le capitaine ni un assistant.
-- (Un retrait de la ligue passe par league_players et n'est pas bloqué ici.)
create or replace function public.protect_retrait_saison()
returns trigger language plpgsql security definer set search_path = public as $$
declare lid uuid; cible_role text;
begin
  if pg_trigger_depth() > 1 then return old; end if;
  if public.saison_terminee(old.saison_id) then
    raise exception 'Cette saison est terminée : son effectif ne change plus';
  end if;
  lid := public.ligue_de_saison(old.saison_id);
  select lm.role into cible_role from public.league_members lm join public.players p on p.user_id = lm.user_id
  where lm.league_id = lid and p.id = old.player_id limit 1;
  if cible_role in ('admin', 'sous_admin') and not (public.is_super_admin() or public.is_league_admin(lid)) then
    raise exception 'Seul le capitaine peut retirer un assistant ou un capitaine';
  end if;
  return old;
end $$;
drop trigger if exists saison_membre_retrait on public.saison_membres;
create trigger saison_membre_retrait before delete on public.saison_membres
  for each row execute function public.protect_retrait_saison();

-- Retrait de la ligue : le joueur quitte aussi les saisons de la ligue (ses paiements restent)
create or replace function public.retrait_saisons_on_unlink()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.saison_membres sm using public.saisons s
  where s.id = sm.saison_id and s.league_id = old.league_id and sm.player_id = old.player_id;
  return old;
end $$;
drop trigger if exists league_players_saisons on public.league_players;
create trigger league_players_saisons after delete on public.league_players
  for each row execute function public.retrait_saisons_on_unlink();

-- ---------- 6. Règles d'accès ----------
-- Saisons : visibles par tous les membres de la ligue ; « publiee » ne concerne que les paiements
drop policy if exists "saisons : voir" on public.saisons;
create policy "saisons : voir" on public.saisons for select
  using (public.is_super_admin() or public.is_league_member(league_id));
-- Suppression : un brouillon sans match ni paiement
drop policy if exists "saisons : supprimer un brouillon" on public.saisons;
create policy "saisons : supprimer un brouillon" on public.saisons for delete
  using ((public.is_super_admin() or public.is_league_admin(league_id)) and not publiee
         and not exists (select 1 from public.paiements pa where pa.saison_id = saisons.id)
         and not exists (select 1 from public.seances se where se.saison_id = saisons.id)
         and not exists (select 1 from public.matches m where m.saison_id = saisons.id));

-- Effectif : lu par les membres de la ligue, géré par le staff (joueurs de la ligue seulement)
alter table public.saison_membres enable row level security;
revoke all on public.saison_membres from anon, authenticated;
grant select, insert, delete on public.saison_membres to authenticated;
grant update (statut) on public.saison_membres to authenticated;
drop policy if exists "effectif : voir" on public.saison_membres;
create policy "effectif : voir" on public.saison_membres for select
  using (public.is_member_of_saison(saison_id));
drop policy if exists "effectif : ajouter si staff" on public.saison_membres;
create policy "effectif : ajouter si staff" on public.saison_membres for insert
  with check (public.is_staff_of_saison(saison_id) and exists (
    select 1 from public.league_players lp
    where lp.league_id = public.ligue_de_saison(saison_id) and lp.player_id = saison_membres.player_id));
drop policy if exists "effectif : modifier si staff" on public.saison_membres;
create policy "effectif : modifier si staff" on public.saison_membres for update
  using (public.is_staff_of_saison(saison_id)) with check (public.is_staff_of_saison(saison_id));
drop policy if exists "effectif : retirer si staff" on public.saison_membres;
create policy "effectif : retirer si staff" on public.saison_membres for delete
  using (public.is_staff_of_saison(saison_id));

-- ---------- 7. Joueurs d'une saison, sans évaluation (pour les membres, comme v19) ----------
create or replace function public.joueurs_de_la_saison(p_saison uuid)
returns table (player_id uuid, name text, sexe text, statut text, positions text[], role text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select sm.player_id, p.name, p.sexe, sm.statut,
         array(select jsonb_object_keys(coalesce(lp.ratings, '{}'::jsonb))),
         coalesce(lm.role, 'player'),
         p.created_at
  from public.saison_membres sm
  join public.saisons s on s.id = sm.saison_id
  join public.league_players lp on lp.league_id = s.league_id and lp.player_id = sm.player_id
  join public.players p on p.id = sm.player_id
  left join public.league_members lm on lm.league_id = s.league_id and lm.user_id = p.user_id
  where sm.saison_id = p_saison and public.is_member_of_saison(p_saison);
$$;
revoke all on function public.joueurs_de_la_saison(uuid) from public, anon;
grant execute on function public.joueurs_de_la_saison(uuid) to authenticated;

-- ---------- 8. Présences : inscription et statut selon la saison du match ----------
create or replace function public.repondre_presence(p_seance uuid, p_reponse text)
returns void language plpgsql security definer set search_path = public as $$
declare
  s record;
  pid uuid;
  statut_joueur text;
  existant record;
  nb_confirmes int;
  deadline_passee boolean;
  nouvelle_place text;
begin
  if p_reponse not in ('oui', 'non') then raise exception 'Réponse invalide'; end if;

  select * into s from public.seances where id = p_seance;
  if not found then raise exception 'Séance introuvable'; end if;

  select p.id into pid
  from public.players p
  join public.league_players lp on lp.player_id = p.id
  where p.user_id = auth.uid() and lp.league_id = s.league_id
  limit 1;
  if pid is null then raise exception 'Tu n''es pas joueur de cette ligue'; end if;
  select sm.statut into statut_joueur from public.saison_membres sm
  where sm.saison_id = s.saison_id and sm.player_id = pid;
  if statut_joueur is null then raise exception 'Tu n''es pas inscrit à cette saison'; end if;

  select * into existant from public.presences where seance_id = p_seance and player_id = pid;
  deadline_passee := s.date_limite is not null and now() > s.date_limite;

  if p_reponse = 'non' then
    nouvelle_place := null;
  elsif existant.place = 'confirme' then
    nouvelle_place := 'confirme';           -- déjà confirmé : on ne le fait pas redescendre
  elsif statut_joueur = 'Régulier' and not deadline_passee then
    select count(*) into nb_confirmes from public.presences
      where seance_id = p_seance and place = 'confirme' and player_id <> pid;
    nouvelle_place := case when nb_confirmes < s.capacite then 'confirme' else 'attente' end;
  else
    nouvelle_place := 'attente';            -- remplaçant, ou régulier en retard : file d'attente
  end if;

  insert into public.presences (seance_id, player_id, reponse, repondu_at, place)
  values (p_seance, pid, p_reponse, now(), nouvelle_place)
  on conflict (seance_id, player_id) do update set
    reponse = excluded.reponse,
    repondu_at = case when public.presences.reponse = excluded.reponse then public.presences.repondu_at else now() end,
    place = excluded.place;
end $$;
revoke all on function public.repondre_presence(uuid, text) from public, anon;
grant execute on function public.repondre_presence(uuid, text) to authenticated;

-- ---------- 9. Invitations et demandes : une saison ----------
drop function if exists public.get_invitation(text);
create function public.get_invitation(p_token text)
returns table (
  kind text,
  league_name text,
  valid boolean,
  has_fiche boolean,
  deja_membre boolean,
  demande_en_attente boolean,
  league_id uuid,
  saison_id uuid,
  saison_nom text,
  membre_ligue boolean
)
language sql stable security definer set search_path = public as $$
  with i as (
    select inv.*, l.name as nom_ligue, sa.nom as nom_saison,
           -- Déjà dans cette saison (ou membre sans fiche dans la ligue, sans être capitaine) : request_join refuserait
           (auth.uid() is not null and (
              exists (select 1 from public.saison_membres sm
                      join public.players p on p.id = sm.player_id
                      where sm.saison_id = inv.saison_id and p.user_id = auth.uid())
              or (exists (select 1 from public.league_members m
                          where m.league_id = inv.league_id and m.user_id = auth.uid() and m.role <> 'admin')
                  and not exists (select 1 from public.league_players lp join public.players p on p.id = lp.player_id
                                  where lp.league_id = inv.league_id and p.user_id = auth.uid()))
           )) as membre,
           (auth.uid() is not null and exists (
              select 1 from public.league_players lp join public.players p on p.id = lp.player_id
              where lp.league_id = inv.league_id and p.user_id = auth.uid())) as joueur_ligue
    from public.invitations inv
    left join public.leagues l on l.id = inv.league_id
    left join public.saisons sa on sa.id = inv.saison_id
    where inv.token = p_token
  )
  select i.kind,
         i.nom_ligue,
         (not i.revoked and i.used_at is null and i.expires_at > now()),
         exists (select 1 from public.players p where p.user_id = auth.uid()),
         coalesce(i.membre, false),
         (auth.uid() is not null and exists (
            select 1 from public.join_requests r
            where r.saison_id = i.saison_id and r.user_id = auth.uid() and r.etat = 'en_attente')),
         case when i.membre then i.league_id end,
         i.saison_id,
         i.nom_saison,
         coalesce(i.joueur_ligue, false)
  from i;
$$;
revoke all on function public.get_invitation(text) from public;
grant execute on function public.get_invitation(text) to anon, authenticated;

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
  est_membre boolean;
  est_admin boolean;
  est_joueur boolean;
  dans_saison boolean;
  st text := case when p_statut = 'Remplaçant' then 'Remplaçant' else 'Régulier' end;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;

  select * into inv from public.invitations where token = p_token;
  if not found or inv.kind <> 'joueur' then
    raise exception 'Lien d''invitation invalide';
  end if;
  if inv.revoked then raise exception 'Ce lien n''est plus actif'; end if;
  if inv.expires_at <= now() then raise exception 'Ce lien a expiré'; end if;

  select exists (select 1 from public.league_members
                 where league_id = inv.league_id and user_id = auth.uid()),
         exists (select 1 from public.league_members
                 where league_id = inv.league_id and user_id = auth.uid() and role = 'admin')
    into est_membre, est_admin;
  select exists (select 1 from public.league_players lp join public.players p on p.id = lp.player_id
                 where lp.league_id = inv.league_id and p.user_id = auth.uid()),
         exists (select 1 from public.saison_membres sm join public.players p on p.id = sm.player_id
                 where sm.saison_id = inv.saison_id and p.user_id = auth.uid())
    into est_joueur, dans_saison;

  if dans_saison then raise exception 'Tu fais déjà partie de cette saison'; end if;
  -- Membre sans fiche dans la ligue qui n'est pas capitaine : cas anormal
  if est_membre and not est_admin and not est_joueur then raise exception 'Tu fais déjà partie de cette ligue'; end if;

  if not est_admin then
    select etat into etat_actuel from public.join_requests
      where saison_id = inv.saison_id and user_id = auth.uid();
    if etat_actuel = 'en_attente' then
      raise exception 'Ta demande est déjà en attente d''approbation';
    end if;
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

  -- Capitaine de la ligue : ajout direct comme joueur de la saison
  if est_admin then
    insert into public.league_players (league_id, player_id, statut, ratings, forces, faiblesses)
    select inv.league_id, p.id, st, p.ratings, p.forces, p.faiblesses
    from public.players p where p.id = mine
    on conflict (league_id, player_id) do nothing;
    insert into public.saison_membres (saison_id, player_id, statut) values (inv.saison_id, mine, st)
    on conflict (saison_id, player_id) do nothing;
    return null;
  end if;

  -- Nouvelle demande, nouvelle tentative après un refus, ou après un retrait
  insert into public.join_requests (league_id, saison_id, user_id, player_id, statut_demande, etat)
  values (inv.league_id, inv.saison_id, auth.uid(), mine, st, 'en_attente')
  on conflict (saison_id, user_id) do update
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
revoke all on function public.request_join(text, text, text, text, jsonb, text[], text[]) from public, anon;
grant execute on function public.request_join(text, text, text, text, jsonb, text[], text[]) to authenticated;

-- Approbation : membre de la ligue, fiche dans la ligue (cotes gardées si elle y est déjà), puis la saison
create or replace function public.approve_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.join_requests%rowtype;
begin
  select * into r from public.join_requests where id = p_request for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_super_admin() or public.is_league_staff(r.league_id)) then
    raise exception 'Action réservée à l''admin ou au sous-admin de la ligue';
  end if;
  if r.etat <> 'en_attente' then raise exception 'Cette demande a déjà été traitée'; end if;

  insert into public.league_members (league_id, user_id, role)
  values (r.league_id, r.user_id, 'player')
  on conflict (league_id, user_id) do nothing;

  insert into public.league_players (league_id, player_id, statut, ratings, forces, faiblesses)
  select r.league_id, p.id, r.statut_demande, p.ratings, p.forces, p.faiblesses
  from public.players p
  where p.id = r.player_id
  on conflict (league_id, player_id) do nothing;

  insert into public.saison_membres (saison_id, player_id, statut)
  values (r.saison_id, r.player_id, r.statut_demande)
  on conflict (saison_id, player_id) do update set statut = excluded.statut;

  update public.join_requests
    set etat = 'approuvee', decided_at = now(), decided_by = auth.uid()
    where id = r.id;
end $$;
revoke all on function public.approve_request(uuid) from public, anon;
grant execute on function public.approve_request(uuid) to authenticated;

-- ---------- 10. Créer une saison (capitaine ou super admin), avec reprise de joueurs ----------
-- p_reprendre : [{ "player_id": "…", "statut": "Régulier" | "Remplaçant" }, …] (joueurs de la ligue seulement).
-- Les réguliers repris entrent dans les parts de paiement (trigger plus haut).
drop function if exists public.creer_saison(uuid, text, date, date);
create or replace function public.creer_saison(p_league uuid, p_nom text, p_debut date, p_fin date,
  p_reprendre jsonb default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid; item jsonb;
begin
  if not (public.is_super_admin() or public.is_league_admin(p_league)) then raise exception 'Réservé au capitaine'; end if;
  if p_nom is null or btrim(p_nom) = '' then raise exception 'Donne un nom à la saison'; end if;
  insert into public.saisons (league_id, nom, date_debut, date_fin)
  values (p_league, btrim(p_nom), p_debut, p_fin) returning id into sid;
  for item in select * from jsonb_array_elements(coalesce(p_reprendre, '[]'::jsonb)) loop
    insert into public.saison_membres (saison_id, player_id, statut)
    select sid, lp.player_id, case when item->>'statut' = 'Remplaçant' then 'Remplaçant' else 'Régulier' end
    from public.league_players lp
    where lp.league_id = p_league and lp.player_id = (item->>'player_id')::uuid
    on conflict do nothing;
  end loop;
  return sid;
end $$;
revoke all on function public.creer_saison(uuid, text, date, date, jsonb) from public, anon;
grant execute on function public.creer_saison(uuid, text, date, date, jsonb) to authenticated;

-- ---------- 11. Montants dus : un remplaçant paie les matchs de la saison ----------
-- Même calcul que v21, avec une correction : les cents de plus tournent équitablement d'une échéance à l'autre.
-- Un match de remplaçant compte s'il appartient à la saison et tombe dans ses dates.
create or replace function public.dus_saison(p_saison uuid)
returns table (player_id uuid, genre text, echeance_id uuid, seance_id uuid, date_due date, du numeric)
language sql stable security definer set search_path = public as $$
  with s as (select * from public.saisons where id = p_saison),
  sj as (select j.* from public.saison_joueurs j where j.saison_id = p_saison),
  pl as (select a.player_id as place, a.part, a.date_arrivee as a_arr, a.date_depart as a_dep, a.depart_mode as a_mode,
                b.player_id as b_id, b.date_arrivee as b_arr, b.date_depart as b_dep, b.depart_mode as b_mode
         from sj a left join sj b on b.remplace = a.player_id
         where a.remplace is null),
  etat as (
    select e.id, e.date_echeance as d, e.montant, pl.place, pl.part, pl.b_id,
      case
        when pl.a_arr is not null and e.date_echeance < pl.a_arr then 'hors'
        when pl.a_dep is null or e.date_echeance < pl.a_dep then 'a'
        when pl.b_id is not null and e.date_echeance >= coalesce(pl.b_arr, pl.a_dep) then
          case when pl.b_dep is null or e.date_echeance < pl.b_dep then 'b'
               when pl.b_mode = 'ligue' then 'ligue' else 'hors' end
        when pl.a_mode = 'ligue' then 'ligue'
        else 'hors' end as qui
    from public.echeances e cross join pl
    where e.saison_id = p_saison),
  ek as (select id, row_number() over (order by date_echeance, id) - 1 as k
         from public.echeances where saison_id = p_saison),
  -- En nombres entiers (cents, parts en centièmes) : aucun arrondi, même calcul que l'aperçu de l'app (v23)
  base as (
    select t.*, ek.k,
           (round(t.montant * 100)::bigint * round(t.part * 100)::bigint) / w.tot as c,
           (round(t.montant * 100)::bigint * round(t.part * 100)::bigint) % w.tot as r,
           dense_rank() over (partition by t.id order by t.place) - 1 as pr,
           count(*) over (partition by t.id) as np
    from etat t join (select id, sum(round(part * 100))::bigint as tot from etat where qui <> 'hors' group by id) w on w.id = t.id
    join ek on ek.id = t.id
    where t.qui <> 'hors' and w.tot > 0),
  -- Cents de plus de chaque échéance (n). Les places de même part (q) ont le même reste : un groupe.
  -- Dans chaque groupe, les cents de plus tournent : chaque échéance commence là où la précédente s'est arrêtée (v23).
  nb as (select id, k, round(montant * 100) - sum(c) as n from base group by id, k, montant),
  b2 as (select b.*, round(b.part * 100)::bigint as q,
                row_number() over (partition by b.id, round(b.part * 100) order by b.place) - 1 as gi
         from base b),
  gr as (select id, k, q, r, count(*) as gs from b2 group by id, k, q, r),
  gx as (select g.*, greatest(0, least(g.gs, nb.n - coalesce((select sum(g2.gs) from gr g2
                  where g2.id = g.id and (g2.r > g.r or (g2.r = g.r and g2.q > g.q))), 0))) as extra
         from gr g join nb on nb.id = g.id),
  gd as (select gx.*, coalesce(sum(extra) over (partition by q order by k rows between unbounded preceding and 1 preceding), 0)::bigint as off
         from gx),
  rang as (
    select b2.*, row_number() over (partition by b2.id order by b2.r desc, b2.q desc, (b2.gi + gd.gs - gd.off % gd.gs) % gd.gs) as rn,
           nb.n
    from b2 join gd on gd.id = b2.id and gd.q = b2.q join nb on nb.id = b2.id)
  select case r.qui when 'a' then r.place else r.b_id end, 'regulier'::text, r.id, null::uuid, r.d,
         ((r.c + case when r.rn <= r.n then 1 else 0 end) / 100.0)::numeric(10,2)
  from rang r where r.qui in ('a', 'b')
  union all
  select pr.player_id, 'remplacant'::text, null::uuid, se.id, m.jour, s.prix_remplacant
  from s
  join public.seances se on se.league_id = s.league_id and se.saison_id = s.id
  cross join lateral (select coalesce((se.debut at time zone 'America/Toronto')::date, se.date_seance) as jour) m
  join public.presences pr on pr.seance_id = se.id and pr.place = 'confirme'
  where s.prix_remplacant > 0
    and m.jour between s.date_debut and s.date_fin
    and not exists (select 1 from sj where sj.player_id = pr.player_id
                    and (sj.date_arrivee is null or m.jour >= sj.date_arrivee)
                    and (sj.date_depart is null or m.jour < sj.date_depart));
$$;
revoke all on function public.dus_saison(uuid) from public, anon, authenticated;

-- ---------- Vérification ----------
-- a) Doit afficher 0 : matchs, liens de joueur et demandes sans saison
select (select count(*) from public.seances where saison_id is null)
     + (select count(*) from public.matches where saison_id is null)
     + (select count(*) from public.invitations where kind = 'joueur' and saison_id is null)
     + (select count(*) from public.join_requests where saison_id is null) as sans_saison;
-- b) Une ligne par ligue : nombre de saisons, de joueurs dans la ligue et dans ses saisons
select l.name, (select count(*) from public.saisons s where s.league_id = l.id) as saisons,
       (select count(*) from public.league_players lp where lp.league_id = l.id) as joueurs_ligue,
       (select count(*) from public.saison_membres sm join public.saisons s on s.id = sm.saison_id
        where s.league_id = l.id) as joueurs_saisons
from public.leagues l order by l.name;
-- c) Doit afficher 4 règles sur saison_membres
select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'saison_membres' order by policyname;
