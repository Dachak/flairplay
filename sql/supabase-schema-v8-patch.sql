-- Patch v8 (à exécuter une seule fois dans le SQL Editor de Supabase)
-- Séances, présences par séance, et matchs rattachés à une séance (avec statut).

-- 1) Séances
create table public.seances (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  nom text,
  date_seance date not null default current_date,
  created_by uuid not null default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.seances enable row level security;
create policy "seances : voir si membre" on public.seances for select
  using (public.is_super_admin() or public.is_league_member(league_id));
create policy "seances : gérer si admin" on public.seances for all
  using (public.is_super_admin() or public.is_league_admin(league_id))
  with check (public.is_super_admin() or public.is_league_admin(league_id));

-- 2) Présences par séance (remplace l'ancienne table présences, qui était vide)
drop table if exists public.presences;
create table public.presences (
  seance_id uuid not null references public.seances(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  present boolean not null default false,
  primary key (seance_id, player_id)
);
alter table public.presences enable row level security;
create policy "présences : voir si membre" on public.presences for select
  using (exists (select 1 from public.seances s where s.id = seance_id
                 and (public.is_super_admin() or public.is_league_member(s.league_id))));
create policy "présences : gérer si admin" on public.presences for all
  using (exists (select 1 from public.seances s where s.id = seance_id
                 and (public.is_super_admin() or public.is_league_admin(s.league_id))))
  with check (exists (select 1 from public.seances s where s.id = seance_id
                 and (public.is_super_admin() or public.is_league_admin(s.league_id))));

-- 3) Matchs rattachés à une séance, avec statut (en cours ou terminé)
alter table public.matches add column if not exists seance_id uuid references public.seances(id) on delete set null;
alter table public.matches add column if not exists status text not null default 'termine'
  check (status in ('en_cours', 'termine'));
