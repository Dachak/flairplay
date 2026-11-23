-- Patch v9 (à exécuter une seule fois dans le SQL Editor de Supabase)
-- Coordonnées du joueur : téléphone, courriel, contact d'urgence.
-- Écriture : le joueur seulement. Lecture : le joueur, les admins des ligues où il est inscrit, et le super admin.

create table public.player_contacts (
  player_id uuid primary key references public.players(id) on delete cascade,
  telephone text,
  courriel text,
  urgence_nom text,
  urgence_tel text,
  updated_at timestamptz not null default now()
);

create or replace function public.is_player_owner(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.players where id = pid and user_id = auth.uid());
$$;

alter table public.player_contacts enable row level security;
grant select, insert, update, delete on public.player_contacts to authenticated;

create policy "contacts : voir (joueur, admins de ses ligues, super admin)" on public.player_contacts for select
  using (public.is_player_owner(player_id) or public.is_admin_of_player(player_id) or public.is_super_admin());

create policy "contacts : écrire seulement le joueur" on public.player_contacts for all
  using (public.is_player_owner(player_id))
  with check (public.is_player_owner(player_id));
