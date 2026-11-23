-- Patch v12 (à exécuter une seule fois dans le SQL Editor de Supabase)
-- Rôles : super admin (toi), admin (organisateur avec quota de ligues), sous-admin (par ligue), joueur.

-- 1) Quota de ligues par admin
alter table public.profiles add column if not exists max_ligues int not null default 0 check (max_ligues >= 0);
alter table public.invitations add column if not exists max_ligues int not null default 1 check (max_ligues >= 0);
-- Les organisateurs déjà en place gardent une ligue ; ajuste ensuite depuis l'écran Invitations admin
update public.profiles set max_ligues = 1 where role = 'organisateur' and max_ligues = 0;

-- Le quota ne peut être changé que par le super admin (ou par les fonctions autorisées ci-dessous)
create or replace function public.protect_quota()
returns trigger language plpgsql as $$
begin
  if new.max_ligues is distinct from old.max_ligues
     and current_setting('flair.quota_ok', true) is distinct from '1'
     and not public.is_super_admin() then
    raise exception 'Seul le super admin peut modifier le quota de ligues';
  end if;
  return new;
end $$;
drop trigger if exists profiles_protect_quota on public.profiles;
create trigger profiles_protect_quota before update on public.profiles
  for each row execute function public.protect_quota();

-- 2) Rôle sous-admin dans une ligue
do $$
declare c record;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.league_members'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%role%' loop
    execute format('alter table public.league_members drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.league_members add constraint league_members_role_check
  check (role in ('admin', 'sous_admin', 'player'));

create or replace function public.is_league_staff(lid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_members
                 where league_id = lid and user_id = auth.uid() and role in ('admin', 'sous_admin'));
$$;

-- Retirer un joueur de la ligue retire aussi son rôle de sous-admin
create or replace function public.cleanup_membership_on_unlink()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.league_members lm
  using public.players p
  where p.id = old.player_id
    and lm.league_id = old.league_id
    and lm.user_id = p.user_id
    and lm.role in ('player', 'sous_admin');
  return old;
end $$;

-- Nommer ou retirer un sous-admin (admin de la ligue ou super admin)
create or replace function public.set_sous_admin(p_league uuid, p_player uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
declare uid uuid;
begin
  if not (public.is_super_admin() or public.is_league_admin(p_league)) then
    raise exception 'Action réservée à l''admin de la ligue';
  end if;
  select p.user_id into uid from public.players p
    join public.league_players lp on lp.player_id = p.id
    where p.id = p_player and lp.league_id = p_league;
  if uid is null then raise exception 'Ce joueur doit avoir un compte pour devenir sous-admin'; end if;
  if p_on then
    update public.league_members set role = 'sous_admin'
      where league_id = p_league and user_id = uid and role = 'player';
  else
    update public.league_members set role = 'player'
      where league_id = p_league and user_id = uid and role = 'sous_admin';
  end if;
  if not found then raise exception 'Aucun changement : vérifie que le joueur est inscrit à la ligue'; end if;
end $$;

-- 3) Politiques : le staff (admin + sous-admin) gère séances, présences, matchs, buts et demandes
drop policy if exists "seances : gérer si admin" on public.seances;
create policy "seances : gérer si staff" on public.seances for all
  using (public.is_super_admin() or public.is_league_staff(league_id))
  with check (public.is_super_admin() or public.is_league_staff(league_id));

drop policy if exists "présences : gérer si admin" on public.presences;
create policy "présences : gérer si staff" on public.presences for all
  using (exists (select 1 from public.seances s where s.id = seance_id
                 and (public.is_super_admin() or public.is_league_staff(s.league_id))))
  with check (exists (select 1 from public.seances s where s.id = seance_id
                 and (public.is_super_admin() or public.is_league_staff(s.league_id))));

drop policy if exists "matchs : gérer si admin" on public.matches;
create policy "matchs : gérer si staff" on public.matches for all
  using (public.is_super_admin() or public.is_league_staff(league_id))
  with check (public.is_super_admin() or public.is_league_staff(league_id));

drop policy if exists "buts : gérer si admin" on public.match_events;
create policy "buts : gérer si staff" on public.match_events for all
  using (exists (select 1 from public.matches m where m.id = match_id
                 and (public.is_super_admin() or public.is_league_staff(m.league_id))))
  with check (exists (select 1 from public.matches m where m.id = match_id
                 and (public.is_super_admin() or public.is_league_staff(m.league_id))));

drop policy if exists "demandes : voir les siennes ou si admin" on public.join_requests;
create policy "demandes : voir les siennes ou si staff" on public.join_requests for select
  using (user_id = auth.uid() or public.is_super_admin() or public.is_league_staff(league_id));

drop policy if exists "invitation : voir" on public.invitations;
drop policy if exists "invitation : créer" on public.invitations;
drop policy if exists "invitation : modifier (désactiver)" on public.invitations;
drop policy if exists "invitation : supprimer" on public.invitations;
create policy "invitation : voir" on public.invitations for select
  using (invited_by = auth.uid() or public.is_super_admin()
         or (league_id is not null and public.is_league_staff(league_id)));
create policy "invitation : créer" on public.invitations for insert
  with check (invited_by = auth.uid()
              and (public.is_super_admin()
                   or (kind = 'joueur' and public.is_league_staff(league_id))));
create policy "invitation : modifier (désactiver)" on public.invitations for update
  using (invited_by = auth.uid() or public.is_super_admin()
         or (league_id is not null and public.is_league_staff(league_id)))
  with check (invited_by = auth.uid() or public.is_super_admin()
              or (league_id is not null and public.is_league_staff(league_id)));
create policy "invitation : supprimer" on public.invitations for delete
  using (invited_by = auth.uid() or public.is_super_admin()
         or (league_id is not null and public.is_league_staff(league_id)));

-- Approbation des demandes : le staff peut approuver ou refuser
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

  update public.join_requests
    set etat = 'approuvee', decided_at = now(), decided_by = auth.uid()
    where id = r.id;
end $$;

create or replace function public.refuse_request(p_request uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.join_requests%rowtype;
begin
  select * into r from public.join_requests where id = p_request for update;
  if not found then raise exception 'Demande introuvable'; end if;
  if not (public.is_super_admin() or public.is_league_staff(r.league_id)) then
    raise exception 'Action réservée à l''admin ou au sous-admin de la ligue';
  end if;
  if r.etat <> 'en_attente' then raise exception 'Cette demande a déjà été traitée'; end if;

  update public.join_requests
    set etat = 'refusee', decided_at = now(), decided_by = auth.uid()
    where id = r.id;
end $$;

-- 4) Création de ligues : selon le quota (le super admin n'a pas de limite)
create or replace function public.can_create_league()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles p
                 where p.id = auth.uid() and (
                   p.role = 'super_admin'
                   or (p.role = 'organisateur'
                       and (select count(*) from public.leagues l where l.created_by = p.id) < p.max_ligues)));
$$;

-- 5) Acceptation d'une invitation admin : reçoit le quota prévu par le super admin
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

  perform set_config('flair.quota_ok', '1', true);
  update public.profiles set role = 'organisateur', max_ligues = inv.max_ligues
    where id = auth.uid() and role = 'user';
  update public.invitations set used_at = now(), used_by = auth.uid() where id = inv.id;
end $$;

-- 6) Lecture de son quota (pour l'app)
create or replace function public.mon_quota()
returns table (role text, max_ligues int, utilisees int)
language sql stable security definer set search_path = public as $$
  select p.role, p.max_ligues, (select count(*)::int from public.leagues l where l.created_by = p.id)
  from public.profiles p where p.id = auth.uid();
$$;

-- 7) Super admin : liste des admins et modification de leur quota
create or replace function public.liste_admins()
returns table (id uuid, courriel text, max_ligues int, utilisees int)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Réservé au super admin'; end if;
  return query
    select p.id, u.email::text, p.max_ligues,
           (select count(*)::int from public.leagues l where l.created_by = p.id)
    from public.profiles p
    join auth.users u on u.id = p.id
    where p.role = 'organisateur'
    order by u.email;
end $$;

create or replace function public.set_admin_quota(p_user uuid, p_max int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Réservé au super admin'; end if;
  if p_max < 0 then raise exception 'Quota invalide'; end if;
  perform set_config('flair.quota_ok', '1', true);
  update public.profiles set max_ligues = p_max where id = p_user and role = 'organisateur';
end $$;

-- Droits d'exécution
revoke all on function public.is_league_staff(uuid) from public, anon;
grant execute on function public.is_league_staff(uuid) to authenticated;
revoke all on function public.set_sous_admin(uuid, uuid, boolean) from public, anon;
grant execute on function public.set_sous_admin(uuid, uuid, boolean) to authenticated;
revoke all on function public.mon_quota() from public, anon;
grant execute on function public.mon_quota() to authenticated;
revoke all on function public.liste_admins() from public, anon;
grant execute on function public.liste_admins() to authenticated;
revoke all on function public.set_admin_quota(uuid, int) from public, anon;
grant execute on function public.set_admin_quota(uuid, int) to authenticated;
