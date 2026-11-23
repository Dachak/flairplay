-- Patch v6 (à exécuter une seule fois dans le SQL Editor de Supabase)

-- 1) Retirer un joueur d'une ligue retire aussi son accès à cette ligue
create or replace function public.cleanup_membership_on_unlink()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.league_members lm
  using public.players p
  where p.id = old.player_id
    and lm.league_id = old.league_id
    and lm.user_id = p.user_id
    and lm.role = 'player';
  return old;
end $$;

drop trigger if exists on_league_player_removed on public.league_players;
create trigger on_league_player_removed
  after delete on public.league_players
  for each row execute function public.cleanup_membership_on_unlink();

-- Nettoyage des retraits déjà faits avant ce patch
delete from public.league_members lm
where lm.role = 'player'
  and not exists (
    select 1 from public.league_players lp
    join public.players p on p.id = lp.player_id
    where lp.league_id = lm.league_id and p.user_id = lm.user_id
  );

-- 2) Un joueur peut créer sa propre fiche, sans invitation
create policy "fiche : créer la sienne" on public.players for insert
  with check (user_id = auth.uid());
