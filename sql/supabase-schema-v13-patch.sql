-- Patch v13 (à exécuter une seule fois dans le SQL Editor de Supabase)
-- Capitaine (admin de ligue) et Assistant (sous-admin) : mêmes droits sur les joueurs et les contacts.
-- Seul le capitaine peut nommer/retirer un assistant ou retirer un capitaine/assistant de la ligue.

-- 1) Fonctions d'accès aux fiches : capitaine ou assistant
create or replace function public.is_admin_of_player(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_players lp
                 join public.league_members lm on lm.league_id = lp.league_id
                 where lp.player_id = pid and lm.user_id = auth.uid()
                   and lm.role in ('admin', 'sous_admin'));
$$;

create or replace function public.is_admin_somewhere()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.league_members
                 where user_id = auth.uid() and role in ('admin', 'sous_admin'));
$$;

create or replace function public.is_request_admin_of_player(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.join_requests jr
                 where jr.player_id = pid and jr.etat = 'en_attente'
                   and public.is_league_staff(jr.league_id));
$$;

-- 2) Inscriptions : capitaine et assistants gèrent les joueurs de la ligue
drop policy if exists "inscriptions : gérer si admin" on public.league_players;
create policy "inscriptions : gérer si staff" on public.league_players for all
  using (public.is_super_admin() or public.is_league_staff(league_id))
  with check (public.is_super_admin() or public.is_league_staff(league_id));

-- 3) Protection : un assistant ne peut pas retirer un capitaine ou un assistant
create or replace function public.protect_staff_removal()
returns trigger language plpgsql security definer set search_path = public as $$
declare cible_role text;
begin
  select lm.role into cible_role
  from public.league_members lm
  join public.players p on p.user_id = lm.user_id
  where lm.league_id = old.league_id and p.id = old.player_id
  limit 1;
  if cible_role in ('admin', 'sous_admin')
     and not (public.is_super_admin() or public.is_league_admin(old.league_id)) then
    raise exception 'Seul le capitaine peut retirer un assistant ou un capitaine';
  end if;
  return old;
end $$;

drop trigger if exists league_players_protect_staff on public.league_players;
create trigger league_players_protect_staff before delete on public.league_players
  for each row execute function public.protect_staff_removal();
