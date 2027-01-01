-- =====================================================================
-- v24 : équipes stables pour la saison
-- Une ligne par saison : le mode « Garder les mêmes équipes toute la saison » (désactivé par défaut)
-- et l'alignement de la saison (joueurs, poste et place de chaque équipe, noms des équipes).
-- Aucune cote dans l'alignement : il est lisible par tous les membres de la ligue.
-- À exécuter d'abord dans le projet de développement, puis en production juste après la fusion
-- de la PR. À exécuter après v23.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

create table if not exists public.saison_equipes (
  saison_id uuid primary key references public.saisons(id) on delete cascade,
  actif boolean not null default false,
  actif_depuis timestamptz,
  equipes jsonb not null default '{"A": [], "B": [], "names": {"A": "Équipe A", "B": "Équipe B"}}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

-- Date de mise à jour, auteur, et date d'activation (pour le classement des équipes)
create or replace function public.saison_equipes_maj()
returns trigger language plpgsql set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  -- Fixée par la base : au moment où le mode est activé ; gardée tant qu'il reste actif
  if not new.actif then
    new.actif_depuis := case when TG_OP = 'UPDATE' then old.actif_depuis end;
  elsif TG_OP = 'UPDATE' and old.actif then
    new.actif_depuis := coalesce(old.actif_depuis, now());
  else
    new.actif_depuis := now();
  end if;
  if jsonb_typeof(new.equipes) is distinct from 'object' then
    raise exception 'Alignement invalide';
  end if;
  return new;
end $$;
drop trigger if exists saison_equipes_maj on public.saison_equipes;
create trigger saison_equipes_maj before insert or update on public.saison_equipes
  for each row execute function public.saison_equipes_maj();

-- Règles d'accès : lu par les membres de la ligue, géré par le staff (capitaine, assistants) ou le super admin
alter table public.saison_equipes enable row level security;
revoke all on public.saison_equipes from anon, authenticated;
grant select, insert, update on public.saison_equipes to authenticated;
drop policy if exists "équipes de la saison : voir" on public.saison_equipes;
create policy "équipes de la saison : voir" on public.saison_equipes for select
  using (public.is_member_of_saison(saison_id));
drop policy if exists "équipes de la saison : créer si staff" on public.saison_equipes;
create policy "équipes de la saison : créer si staff" on public.saison_equipes for insert
  with check (public.is_staff_of_saison(saison_id));
drop policy if exists "équipes de la saison : modifier si staff" on public.saison_equipes;
create policy "équipes de la saison : modifier si staff" on public.saison_equipes for update
  using (public.is_staff_of_saison(saison_id)) with check (public.is_staff_of_saison(saison_id));

-- ---------- Vérification ----------
-- Doit afficher 3 règles sur saison_equipes
select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'saison_equipes' order by policyname;
