-- Patch v5 : un joueur voit ses propres demandes en attente (avec le nom de la ligue).
-- À exécuter une seule fois dans le SQL Editor de Supabase.

create or replace function public.my_pending_requests()
returns table (request_id uuid, league_name text, statut_demande text, created_at timestamptz)
language sql stable security definer set search_path = public as $$
  select r.id, l.name, r.statut_demande, r.created_at
  from public.join_requests r
  join public.leagues l on l.id = r.league_id
  where r.user_id = auth.uid() and r.etat = 'en_attente'
  order by r.created_at;
$$;

revoke execute on function public.my_pending_requests() from public, anon;
grant execute on function public.my_pending_requests() to authenticated;
