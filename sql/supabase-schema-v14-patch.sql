-- Patch v14 (à exécuter une seule fois dans le SQL Editor de Supabase, après le v13)
-- Liste de toutes les ligues avec le courriel de leur créateur, réservée au super admin.

create or replace function public.toutes_les_ligues()
returns table (id uuid, nom text, cible text, courriel text, nb_joueurs int, cree_par uuid, cree_le timestamptz)
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_super_admin() then raise exception 'Réservé au super admin'; end if;
  return query
    select l.id, l.name::text, l.cible::text, u.email::text,
           (select count(*)::int from public.league_players lp where lp.league_id = l.id),
           l.created_by, l.created_at
    from public.leagues l
    left join auth.users u on u.id = l.created_by
    order by l.created_at desc;
end $$;

revoke all on function public.toutes_les_ligues() from public, anon;
grant execute on function public.toutes_les_ligues() to authenticated;

-- Correctif v10 : une présence sans place (ex. réponse « non ») ne doit pas donner present = null
create or replace function public.sync_presence_present()
returns trigger language plpgsql as $$
begin
  new.present := coalesce(new.place = 'confirme', false);
  return new;
end $$;
drop trigger if exists presence_sync on public.presences;
create trigger presence_sync before insert or update on public.presences
  for each row execute function public.sync_presence_present();
