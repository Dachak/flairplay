-- =====================================================================
-- Flair Play : schéma v4
-- Lien multi-usage avec approbation de l'admin.
-- Évaluation (cotes, forces, faiblesses) propre à chaque ligue : copiée
-- depuis la fiche du joueur à l'approbation, puis modifiable par l'admin.
-- Remplace les versions précédentes. Sûr tant qu'aucune donnée réelle
-- n'est saisie dans Supabase.
-- À exécuter dans SQL Editor > New query > Run
-- =====================================================================

-- ---------- 1. Nettoyage des versions précédentes ----------
drop trigger if exists on_auth_user_created on auth.users;

drop table if exists public.match_events, public.matches, public.presences,
  public.league_players, public.join_requests, public.players, public.invitations,
  public.league_members, public.leagues, public.profiles cascade;

drop function if exists public.handle_new_user();
drop function if exists public.add_league_creator();
drop function if exists public.protect_player_owner();
drop function if exists public.is_super_admin();
drop function if exists public.can_create_league();
drop function if exists public.is_league_member(uuid);
drop function if exists public.is_league_admin(uuid);
drop function if exists public.is_admin_somewhere();
drop function if exists public.shares_league(uuid);
drop function if exists public.is_admin_of_player(uuid);
drop function if exists public.is_request_admin_of_player(uuid);
drop function if exists public.get_invitation(text);
drop function if exists public.accept_invitation(text);
drop function if exists public.accept_invitation(text, text, text, text, jsonb, text[], text[]);
drop function if exists public.request_join(text, text, text, text, jsonb, text[], text[]);
drop function if exists public.approve_request(uuid);
drop function if exists public.refuse_request(uuid);

-- ---------- 2. Tables ----------

-- Compte : un par utilisateur. Rôle global.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'user' check (role in ('super_admin', 'organisateur', 'user')),
  created_at timestamptz not null default now()
);

create table public.leagues (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  cible text not null,
  calibre_min text not null,
  calibre_max text not null,
  description text,
  logo text,
  created_by uuid not null default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- Qui gère (admin) ou joue (player) dans quelle ligue
create table public.league_members (
  league_id uuid not null references public.leagues(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('admin', 'player')),
  primary key (league_id, user_id)
);

-- Fiche de joueur : UNE par personne, partagée entre toutes ses ligues
create table public.players (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,  -- null = fiche créée par un admin, sans compte
  name text not null,
  sexe text check (sexe in ('Homme', 'Femme')),
  ratings jsonb not null default '{}'::jsonb,                        -- ex. {"Attaquant":"F+","Défenseur":"E-"}
  forces text[] not null default '{}',
  faiblesses text[] not null default '{}',
  created_at timestamptz not null default now()
);

-- Inscription d'une fiche dans une ligue, après approbation.
-- Contient l'évaluation propre à la ligue (copie de la fiche au moment de l'approbation),
-- modifiable par les admins de la ligue sans toucher à la fiche de base.
create table public.league_players (
  league_id uuid not null references public.leagues(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  statut text not null default 'Régulier' check (statut in ('Régulier', 'Remplaçant')),
  ratings jsonb not null default '{}'::jsonb,
  forces text[] not null default '{}',
  faiblesses text[] not null default '{}',
  primary key (league_id, player_id)
);

-- Demandes d'adhésion envoyées via le lien de la ligue
create table public.join_requests (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  player_id uuid references public.players(id) on delete set null,
  statut_demande text not null default 'Régulier' check (statut_demande in ('Régulier', 'Remplaçant')),
  etat text not null default 'en_attente' check (etat in ('en_attente', 'approuvee', 'refusee')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null,
  unique (league_id, user_id)
);

create table public.presences (
  league_id uuid not null references public.leagues(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  present boolean not null default false,
  primary key (league_id, player_id)
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  played_at timestamptz not null default now(),
  team_a text not null,
  team_b text not null,
  score_a int not null default 0,
  score_b int not null default 0,
  rosters jsonb not null default '{}'::jsonb
);

create table public.match_events (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null references public.matches(id) on delete cascade,
  team text not null check (team in ('A', 'B')),
  scorer_id uuid references public.players(id) on delete set null,
  assist_ids uuid[] not null default '{}',
  created_at timestamptz not null default now()
);

-- Invitations :
--  - 'organisateur' : une seule utilisation, envoyée par toi
--  - 'joueur'       : lien multi-usage par ligue, valide 7 jours, désactivable
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  token text not null unique default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  kind text not null check (kind in ('organisateur', 'joueur')),
  league_id uuid references public.leagues(id) on delete cascade,
  invited_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  revoked boolean not null default false,
  used_at timestamptz,
  used_by uuid references auth.users(id) on delete set null,
  check ((kind = 'organisateur' and league_id is null) or (kind = 'joueur' and league_id is not null))
);

-- ---------- 3. Automatismes ----------

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Le créateur d'une ligue en devient l'admin
create or replace function public.add_league_creator()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.league_members (league_id, user_id, role)
  values (new.id, new.created_by, 'admin');
  return new;
end $$;

create trigger on_league_created
  after insert on public.leagues
  for each row execute function public.add_league_creator();

-- Une fiche déjà liée à un compte ne peut pas changer de compte
create or replace function public.protect_player_owner()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if old.user_id is not null and new.user_id is distinct from old.user_id
     and not public.is_super_admin() then
    raise exception 'Le compte lié à cette fiche ne peut pas être changé';
  end if;
  return new;
end $$;

create trigger on_player_owner_change
  before update on public.players
  for each row execute function public.protect_player_owner();

-- ---------- 4. Fonctions d'aide pour les règles ----------

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'super_admin');
$$;

create or replace function public.can_create_league()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles
                 where id = auth.uid() and role in ('super_admin', 'organisateur'));
$$;

create or replace function public.is_league_member(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_members where league_id = lid and user_id = auth.uid());
$$;

create or replace function public.is_league_admin(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_members
                 where league_id = lid and user_id = auth.uid() and role = 'admin');
$$;

create or replace function public.is_admin_somewhere()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_members where user_id = auth.uid() and role = 'admin');
$$;

-- La fiche est-elle inscrite dans une ligue où je suis membre ?
create or replace function public.shares_league(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_players lp
                 join public.league_members lm on lm.league_id = lp.league_id
                 where lp.player_id = pid and lm.user_id = auth.uid());
$$;

-- Suis-je admin d'une ligue où cette fiche est inscrite ?
create or replace function public.is_admin_of_player(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_players lp
                 join public.league_members lm on lm.league_id = lp.league_id
                 where lp.player_id = pid and lm.user_id = auth.uid() and lm.role = 'admin');
$$;

-- Cette fiche attend-elle une approbation dans une ligue que j'administre ?
create or replace function public.is_request_admin_of_player(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.join_requests jr
                 where jr.player_id = pid and jr.etat = 'en_attente'
                   and public.is_league_admin(jr.league_id));
$$;

-- ---------- 5. Invitations et adhésions ----------

-- Infos publiques d'un lien, lisibles avant connexion
create or replace function public.get_invitation(p_token text)
returns table (kind text, league_name text, valid boolean, has_fiche boolean)
language sql stable security definer set search_path = public as $$
  select i.kind,
         l.name,
         (not i.revoked and i.used_at is null and i.expires_at > now()),
         exists (select 1 from public.players p where p.user_id = auth.uid())
  from public.invitations i
  left join public.leagues l on l.id = i.league_id
  where i.token = p_token;
$$;

-- Organisateur : accepte une invitation à usage unique
create or replace function public.accept_invitation(p_token text)
returns void language plpgsql security definer set search_path = public as $$
declare inv public.invitations%rowtype;
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;

  select * into inv from public.invitations where token = p_token for update;
  if not found or inv.kind <> 'organisateur' then
    raise exception 'Invitation invalide';
  end if;
  if inv.revoked or inv.used_at is not null or inv.expires_at <= now() then
    raise exception 'Cette invitation n''est plus valide';
  end if;

  update public.profiles set role = 'organisateur' where id = auth.uid() and role = 'user';
  update public.invitations set used_at = now(), used_by = auth.uid() where id = inv.id;
end $$;

-- Joueur : demande d'adhésion via le lien de la ligue.
-- Crée la fiche si le compte n'en a pas, puis met la demande en attente.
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

  -- Nouvelle demande, ou nouvelle tentative après un refus
  insert into public.join_requests (league_id, user_id, player_id, statut_demande, etat)
  values (inv.league_id, auth.uid(), mine, coalesce(p_statut, 'Régulier'), 'en_attente')
  on conflict (league_id, user_id) do update
    set etat = 'en_attente',
        player_id = excluded.player_id,
        statut_demande = excluded.statut_demande,
        created_at = now(),
        decided_at = null,
        decided_by = null
    where public.join_requests.etat = 'refusee'
  returning id into rid;

  if rid is null then raise exception 'Cette demande a déjà été traitée'; end if;
  return rid;
end $$;

-- Admin de la ligue : approuve une demande (inscrit la fiche à la ligue)
create or replace function public.approve_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.join_requests%rowtype;
begin
  select * into r from public.join_requests where id = p_request for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_super_admin() or public.is_league_admin(r.league_id)) then
    raise exception 'Action réservée à l''admin de la ligue';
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

  update public.join_requests
    set etat = 'approuvee', decided_at = now(), decided_by = auth.uid()
    where id = r.id;
end $$;

-- Admin de la ligue : refuse une demande (le joueur peut réessayer plus tard)
create or replace function public.refuse_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.join_requests%rowtype;
begin
  select * into r from public.join_requests where id = p_request for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_super_admin() or public.is_league_admin(r.league_id)) then
    raise exception 'Action réservée à l''admin de la ligue';
  end if;
  if r.etat <> 'en_attente' then raise exception 'Cette demande a déjà été traitée'; end if;

  update public.join_requests
    set etat = 'refusee', decided_at = now(), decided_by = auth.uid()
    where id = r.id;
end $$;

-- ---------- 6. Sécurité par ligne (RLS) ----------

alter table public.profiles       enable row level security;
alter table public.leagues        enable row level security;
alter table public.league_members enable row level security;
alter table public.players        enable row level security;
alter table public.league_players enable row level security;
alter table public.join_requests  enable row level security;
alter table public.presences      enable row level security;
alter table public.matches        enable row level security;
alter table public.match_events   enable row level security;
alter table public.invitations    enable row level security;

-- Comptes
create policy "compte : voir le sien" on public.profiles for select
  using (id = auth.uid() or public.is_super_admin());

create policy "compte : modifier le sien sans changer de rôle" on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid() and role = (select p.role from public.profiles p where p.id = auth.uid()));

-- Ligues
create policy "ligue : voir si membre" on public.leagues for select
  using (created_by = auth.uid() or public.is_super_admin() or public.is_league_member(id));

create policy "ligue : créer si organisateur" on public.leagues for insert
  with check (created_by = auth.uid() and public.can_create_league());

create policy "ligue : modifier si admin" on public.leagues for update
  using (public.is_super_admin() or public.is_league_admin(id))
  with check (public.is_super_admin() or public.is_league_admin(id));

create policy "ligue : supprimer si admin" on public.leagues for delete
  using (public.is_super_admin() or public.is_league_admin(id));

-- Membres
create policy "membres : voir si membre" on public.league_members for select
  using (user_id = auth.uid() or public.is_super_admin() or public.is_league_member(league_id));

create policy "membres : gérer si admin" on public.league_members for all
  using (public.is_super_admin() or public.is_league_admin(league_id))
  with check (public.is_super_admin() or public.is_league_admin(league_id));

-- Fiches : propriétaire, membres des ligues où la fiche est inscrite,
-- admins qui ont une demande en attente, et admins qui créent une fiche sans compte.
create policy "fiche : voir" on public.players for select
  using (user_id = auth.uid() or public.is_super_admin() or public.shares_league(id)
         or public.is_request_admin_of_player(id)
         or (user_id is null and public.is_admin_somewhere()));

create policy "fiche : admin crée une fiche sans compte" on public.players for insert
  with check (public.is_super_admin() or (user_id is null and public.is_admin_somewhere()));

create policy "fiche : modifier la sienne ou si admin" on public.players for update
  using (user_id = auth.uid() or public.is_super_admin() or public.is_admin_of_player(id))
  with check (user_id = auth.uid() or public.is_super_admin() or public.is_admin_of_player(id));

create policy "fiche : supprimer si admin" on public.players for delete
  using (public.is_super_admin() or public.is_admin_of_player(id));

-- Inscriptions à une ligue
create policy "inscriptions : voir si membre" on public.league_players for select
  using (public.is_super_admin() or public.is_league_member(league_id));

create policy "inscriptions : gérer si admin" on public.league_players for all
  using (public.is_super_admin() or public.is_league_admin(league_id))
  with check (public.is_super_admin() or public.is_league_admin(league_id));

-- Demandes d'adhésion : le demandeur et les admins de la ligue les voient.
-- Aucune écriture directe : tout passe par request_join, approve_request, refuse_request.
create policy "demandes : voir les siennes ou si admin" on public.join_requests for select
  using (user_id = auth.uid() or public.is_super_admin() or public.is_league_admin(league_id));

-- Présences, matchs et buts
create policy "présences : voir si membre" on public.presences for select
  using (public.is_super_admin() or public.is_league_member(league_id));
create policy "présences : gérer si admin" on public.presences for all
  using (public.is_super_admin() or public.is_league_admin(league_id))
  with check (public.is_super_admin() or public.is_league_admin(league_id));

create policy "matchs : voir si membre" on public.matches for select
  using (public.is_super_admin() or public.is_league_member(league_id));
create policy "matchs : gérer si admin" on public.matches for all
  using (public.is_super_admin() or public.is_league_admin(league_id))
  with check (public.is_super_admin() or public.is_league_admin(league_id));

create policy "buts : voir si membre" on public.match_events for select
  using (exists (select 1 from public.matches m where m.id = match_id
                 and (public.is_super_admin() or public.is_league_member(m.league_id))));
create policy "buts : gérer si admin" on public.match_events for all
  using (exists (select 1 from public.matches m where m.id = match_id
                 and (public.is_super_admin() or public.is_league_admin(m.league_id))))
  with check (exists (select 1 from public.matches m where m.id = match_id
                 and (public.is_super_admin() or public.is_league_admin(m.league_id))));

-- Invitations : l'émetteur, le super admin et l'admin de la ligue les voient et les gèrent.
-- Toi : organisateurs et liens de ligue. Admin de ligue : liens de sa ligue seulement.
create policy "invitation : voir" on public.invitations for select
  using (invited_by = auth.uid() or public.is_super_admin()
         or (league_id is not null and public.is_league_admin(league_id)));

create policy "invitation : créer" on public.invitations for insert
  with check (invited_by = auth.uid()
              and (public.is_super_admin()
                   or (kind = 'joueur' and public.is_league_admin(league_id))));

create policy "invitation : modifier (désactiver)" on public.invitations for update
  using (invited_by = auth.uid() or public.is_super_admin()
         or (league_id is not null and public.is_league_admin(league_id)))
  with check (invited_by = auth.uid() or public.is_super_admin()
              or (league_id is not null and public.is_league_admin(league_id)));

create policy "invitation : supprimer" on public.invitations for delete
  using (invited_by = auth.uid() or public.is_super_admin()
         or (league_id is not null and public.is_league_admin(league_id)));

-- ---------- 7. Droits d'accès à l'API ----------
revoke all on all tables in schema public from anon;
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;

revoke execute on function public.get_invitation(text) from public;
grant execute on function public.get_invitation(text) to anon, authenticated;

revoke execute on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;

revoke execute on function public.request_join(text, text, text, text, jsonb, text[], text[]) from public, anon;
grant execute on function public.request_join(text, text, text, text, jsonb, text[], text[]) to authenticated;

revoke execute on function public.approve_request(uuid) from public, anon;
grant execute on function public.approve_request(uuid) to authenticated;

revoke execute on function public.refuse_request(uuid) from public, anon;
grant execute on function public.refuse_request(uuid) to authenticated;

-- ---------- 8. Toi, super admin ----------
-- Crée un profil pour les comptes existants
insert into public.profiles (id) select id from auth.users on conflict (id) do nothing;

-- Remplace TON-UUID-ICI par ton UUID (Authentication > Users), puis exécute cette ligne seule
update public.profiles set role = 'super_admin' where id = 'TON-UUID-ICI';
