-- =====================================================================
-- v21 : paiements (saisons, échéances, parts des joueurs, paiements reçus)
-- Le capitaine (et le super admin) règle chaque saison et confirme les paiements.
-- Un joueur voit seulement ses propres montants, et seulement dans une saison publiée.
-- À exécuter d'abord dans le projet de développement, puis en production
-- après la fusion de la PR. À exécuter après v20.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

-- ---------- 1. Tables ----------
create table if not exists public.saisons (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null references public.leagues(id) on delete cascade,
  nom text not null check (length(trim(nom)) between 1 and 60),
  date_debut date not null,
  date_fin date not null,
  total numeric(10,2) not null default 0 check (total >= 0),
  prix_remplacant numeric(8,2) not null default 0 check (prix_remplacant >= 0),
  publiee boolean not null default false,
  created_at timestamptz not null default now(),
  check (date_fin >= date_debut)
);
create index if not exists saisons_league_idx on public.saisons(league_id);

-- Montant de chaque échéance pour toute la ligue ; la somme doit égaler le total pour publier
create table if not exists public.echeances (
  id uuid primary key default gen_random_uuid(),
  saison_id uuid not null references public.saisons(id) on delete cascade,
  date_echeance date not null,
  montant numeric(10,2) not null check (montant > 0)
);
create index if not exists echeances_saison_idx on public.echeances(saison_id);

-- Joueurs qui paient la saison, avec leur part (1 = 100 %, 0,5 = 50 %)
create table if not exists public.saison_joueurs (
  saison_id uuid not null references public.saisons(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  part numeric(4,2) not null default 1 check (part >= 0 and part <= 5),
  note text check (note is null or length(note) <= 200),
  primary key (saison_id, player_id)
);
-- Arrivée et départ en cours de saison (ajout sans risque si la table existe déjà).
-- Un joueur doit les échéances datées à partir de son arrivée et avant son départ.
-- Après un départ, sa part est soit répartie entre les autres (repartir), soit encaissée
-- par la ligue (ligue : les autres ne paient pas plus), soit reprise par un nouveau joueur
-- (ligne de ce joueur avec remplace = le joueur parti).
alter table public.saison_joueurs add column if not exists date_arrivee date;
alter table public.saison_joueurs add column if not exists date_depart date;
alter table public.saison_joueurs add column if not exists depart_mode text not null default 'repartir';
alter table public.saison_joueurs add column if not exists remplace uuid;
alter table public.saison_joueurs drop constraint if exists saison_joueurs_depart_mode_check;
alter table public.saison_joueurs add constraint saison_joueurs_depart_mode_check check (depart_mode in ('repartir', 'ligue'));
alter table public.saison_joueurs drop constraint if exists saison_joueurs_dates_check;
alter table public.saison_joueurs add constraint saison_joueurs_dates_check
  check (date_arrivee is null or date_depart is null or date_depart > date_arrivee);
alter table public.saison_joueurs drop constraint if exists saison_joueurs_remplace_check;
alter table public.saison_joueurs add constraint saison_joueurs_remplace_check check (remplace is null or remplace <> player_id);
-- Si le joueur remplacé est retiré de la saison, le remplaçant devient un joueur ordinaire
alter table public.saison_joueurs drop constraint if exists saison_joueurs_remplace_fkey;
alter table public.saison_joueurs add constraint saison_joueurs_remplace_fkey foreign key (saison_id, remplace)
  references public.saison_joueurs(saison_id, player_id) on delete set null (remplace);
create unique index if not exists saison_joueurs_remplace_uniq on public.saison_joueurs(saison_id, remplace) where remplace is not null;

-- Paiements reçus : pour une échéance (régulier) ou pour un match (remplaçant)
create table if not exists public.paiements (
  id uuid primary key default gen_random_uuid(),
  saison_id uuid not null references public.saisons(id) on delete cascade,
  player_id uuid not null references public.players(id) on delete cascade,
  echeance_id uuid references public.echeances(id) on delete cascade,  -- retrait refusé par enregistrer_saison si payé
  seance_id uuid references public.seances(id) on delete cascade,
  montant_recu numeric(10,2) not null check (montant_recu > 0),
  recu_le date not null default current_date,
  confirme_par uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check ((echeance_id is null) <> (seance_id is null))
);
create unique index if not exists paiements_echeance_uniq on public.paiements(player_id, echeance_id) where echeance_id is not null;
create unique index if not exists paiements_seance_uniq on public.paiements(player_id, seance_id) where seance_id is not null;
create index if not exists paiements_saison_idx on public.paiements(saison_id);

-- ---------- 2. Fonctions d'accès ----------
-- Capitaine de la ligue de cette saison, ou super admin
create or replace function public.is_admin_of_saison(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin() or exists (
    select 1 from public.saisons s where s.id = sid and public.is_league_admin(s.league_id));
$$;
-- Saison publiée d'une ligue dont la personne est membre
create or replace function public.is_saison_visible(sid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.saisons s
                 where s.id = sid and s.publiee and public.is_league_member(s.league_id));
$$;
revoke all on function public.is_admin_of_saison(uuid) from public, anon;
grant execute on function public.is_admin_of_saison(uuid) to authenticated;
revoke all on function public.is_saison_visible(uuid) from public, anon;
grant execute on function public.is_saison_visible(uuid) to authenticated;

-- ---------- 3. Règles d'accès (RLS) ----------
alter table public.saisons enable row level security;
alter table public.echeances enable row level security;
alter table public.saison_joueurs enable row level security;
alter table public.paiements enable row level security;

revoke all on public.saisons, public.echeances, public.saison_joueurs, public.paiements from anon, authenticated;
-- Saisons et échéances : écrites seulement par les fonctions plus bas (validation des montants)
grant select, delete on public.saisons to authenticated;
grant select on public.echeances to authenticated;
grant select, insert, update, delete on public.saison_joueurs to authenticated;
grant select, insert, update, delete on public.paiements to authenticated;

drop policy if exists "saisons : voir" on public.saisons;
create policy "saisons : voir" on public.saisons for select
  using (public.is_super_admin() or public.is_league_admin(league_id)
         or (publiee and public.is_league_member(league_id)));
-- Suppression : un brouillon seulement, sans aucun paiement
drop policy if exists "saisons : supprimer un brouillon" on public.saisons;
create policy "saisons : supprimer un brouillon" on public.saisons for delete
  using ((public.is_super_admin() or public.is_league_admin(league_id)) and not publiee
         and not exists (select 1 from public.paiements pa where pa.saison_id = saisons.id));

drop policy if exists "échéances : voir" on public.echeances;
create policy "échéances : voir" on public.echeances for select
  using (public.is_admin_of_saison(saison_id) or public.is_saison_visible(saison_id));

-- Parts et paiements : le capitaine voit tout ; un joueur, seulement les siens (saison publiée)
drop policy if exists "parts : voir" on public.saison_joueurs;
create policy "parts : voir" on public.saison_joueurs for select
  using (public.is_admin_of_saison(saison_id)
         or (public.is_saison_visible(saison_id) and public.is_player_owner(player_id)));
drop policy if exists "parts : gérer si capitaine" on public.saison_joueurs;
drop policy if exists "parts : ajouter si capitaine" on public.saison_joueurs;
create policy "parts : ajouter si capitaine" on public.saison_joueurs for insert
  with check (public.is_admin_of_saison(saison_id) and exists (
    select 1 from public.saisons s join public.league_players lp on lp.league_id = s.league_id
    where s.id = saison_id and lp.player_id = saison_joueurs.player_id));
drop policy if exists "parts : modifier si capitaine" on public.saison_joueurs;
create policy "parts : modifier si capitaine" on public.saison_joueurs for update
  using (public.is_admin_of_saison(saison_id))
  with check (public.is_admin_of_saison(saison_id));
-- Retrait : seulement un joueur qui n'a payé aucune échéance (sinon, on inscrit son départ)
drop policy if exists "parts : retirer si capitaine" on public.saison_joueurs;
create policy "parts : retirer si capitaine" on public.saison_joueurs for delete
  using (public.is_admin_of_saison(saison_id) and not exists (
    select 1 from public.paiements pa where pa.saison_id = saison_joueurs.saison_id
      and pa.player_id = saison_joueurs.player_id and pa.echeance_id is not null));

-- Cohérence d'un départ ou d'un remplacement
create or replace function public.verifier_part()
returns trigger language plpgsql security definer set search_path = public as $$
declare cible public.saison_joueurs%rowtype;
begin
  if exists (select 1 from public.saison_joueurs r where r.saison_id = new.saison_id and r.remplace = new.player_id) then
    if new.date_depart is null then raise exception 'Ce joueur a un remplaçant : retire d''abord le remplaçant de la saison'; end if;
    if new.remplace is not null then raise exception 'Un joueur remplacé ne peut pas remplacer quelqu''un'; end if;
  end if;
  if new.remplace is not null then
    select * into cible from public.saison_joueurs where saison_id = new.saison_id and player_id = new.remplace;
    if not found or cible.date_depart is null then raise exception 'Le joueur remplacé doit avoir une date de départ'; end if;
    if cible.remplace is not null then raise exception 'On ne peut pas remplacer un remplaçant'; end if;
    new.date_arrivee := coalesce(new.date_arrivee, cible.date_depart);
    new.part := cible.part;  -- il reprend la part du joueur parti
  end if;
  return new;
end $$;
drop trigger if exists part_verif on public.saison_joueurs;
create trigger part_verif before insert or update on public.saison_joueurs
  for each row execute function public.verifier_part();

drop policy if exists "paiements : voir" on public.paiements;
create policy "paiements : voir" on public.paiements for select
  using (public.is_admin_of_saison(saison_id)
         or (public.is_saison_visible(saison_id) and public.is_player_owner(player_id)));
drop policy if exists "paiements : gérer si capitaine" on public.paiements;
create policy "paiements : gérer si capitaine" on public.paiements for all
  using (public.is_admin_of_saison(saison_id))
  with check (public.is_admin_of_saison(saison_id));

-- Cohérence d'un paiement : l'échéance appartient à la saison, le match à la ligue de la saison.
-- confirme_par est toujours la personne connectée.
create or replace function public.verifier_paiement()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.echeance_id is not null and not exists (
      select 1 from public.echeances e where e.id = new.echeance_id and e.saison_id = new.saison_id) then
    raise exception 'Échéance hors de cette saison';
  end if;
  if new.seance_id is not null and not exists (
      select 1 from public.seances se join public.saisons s on s.league_id = se.league_id
      where se.id = new.seance_id and s.id = new.saison_id) then
    raise exception 'Match hors de cette ligue';
  end if;
  new.confirme_par := auth.uid();
  return new;
end $$;
drop trigger if exists paiement_verif on public.paiements;
create trigger paiement_verif before insert or update on public.paiements
  for each row execute function public.verifier_paiement();

-- ---------- 4. Montants dus (calcul interne, non accessible directement) ----------
-- Réguliers : chaque échéance est partagée, au cent près (méthode du plus fort reste), entre les
-- places présentes à sa date, selon leur part. Une place = un joueur de la saison et son remplaçant éventuel.
--   - avant l'arrivée du joueur : la place ne compte pas ;
--   - avant son départ : il paie sa part ;
--   - après son départ : son remplaçant paie la part à partir de son arrivée ; sans remplaçant (ou
--     avant son arrivée), la part est répartie entre les autres (repartir) ou encaissée par la ligue
--     (ligue : personne ne la paie, les autres ne paient pas plus).
-- Remplaçants : prix par match, pour chaque match de la saison où ils ont une place confirmée
-- et où ils ne sont pas joueurs de la saison à cette date.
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
  base as (
    select t.*, ek.k, floor(t.montant * 100 * t.part / w.tot) as c,
           t.montant * 100 * t.part / w.tot - floor(t.montant * 100 * t.part / w.tot) as r,
           dense_rank() over (partition by t.id order by t.place) - 1 as pr,
           count(*) over (partition by t.id) as np
    from etat t join (select id, sum(part) as tot from etat where qui <> 'hors' group by id) w on w.id = t.id
    join ek on ek.id = t.id
    where t.qui <> 'hors' and w.tot > 0),
  -- À reste égal, le cent de plus tourne d'une place à l'autre d'une échéance à la suivante
  rang as (
    select b.*, row_number() over (partition by b.id order by b.r desc, (b.pr + b.np - b.k % b.np) % b.np) as rn,
           round(b.montant * 100) - sum(b.c) over (partition by b.id) as n
    from base b)
  select case r.qui when 'a' then r.place else r.b_id end, 'regulier'::text, r.id, null::uuid, r.d,
         ((r.c + case when r.rn <= r.n then 1 else 0 end) / 100.0)::numeric(10,2)
  from rang r where r.qui in ('a', 'b')
  union all
  select pr.player_id, 'remplacant'::text, null::uuid, se.id, m.jour, s.prix_remplacant
  from s
  join public.seances se on se.league_id = s.league_id
  cross join lateral (select coalesce((se.debut at time zone 'America/Toronto')::date, se.date_seance) as jour) m
  join public.presences pr on pr.seance_id = se.id and pr.place = 'confirme'
  where s.prix_remplacant > 0
    and m.jour between s.date_debut and s.date_fin
    and not exists (select 1 from sj where sj.player_id = pr.player_id
                    and (sj.date_arrivee is null or m.jour >= sj.date_arrivee)
                    and (sj.date_depart is null or m.jour < sj.date_depart));
$$;
revoke all on function public.dus_saison(uuid) from public, anon, authenticated;

-- Montants dus, plus les paiements reçus qui ne sont plus dus (p. ex. échéance payée d'avance
-- par un joueur parti) : dû 0, pour que le capitaine le rembourse et annule le paiement.
create or replace function public.lignes_saison(p_saison uuid)
returns table (player_id uuid, genre text, echeance_id uuid, seance_id uuid, date_due date, du numeric,
               paiement_id uuid, recu numeric, recu_le date)
language sql stable security definer set search_path = public as $$
  with d as (select * from public.dus_saison(p_saison))
  select d.player_id, d.genre, d.echeance_id, d.seance_id, d.date_due, d.du, pa.id, pa.montant_recu, pa.recu_le
  from d
  left join public.paiements pa on pa.saison_id = p_saison and pa.player_id = d.player_id
       and (pa.echeance_id = d.echeance_id or pa.seance_id = d.seance_id)
  union all
  select pa.player_id, case when pa.echeance_id is not null then 'regulier' else 'remplacant' end,
         pa.echeance_id, pa.seance_id,
         coalesce(e.date_echeance, (se.debut at time zone 'America/Toronto')::date, se.date_seance),
         0::numeric(10,2), pa.id, pa.montant_recu, pa.recu_le
  from public.paiements pa
  left join public.echeances e on e.id = pa.echeance_id
  left join public.seances se on se.id = pa.seance_id
  where pa.saison_id = p_saison
    and not exists (select 1 from d where d.player_id = pa.player_id
                    and (d.echeance_id = pa.echeance_id or d.seance_id = pa.seance_id));
$$;
revoke all on function public.lignes_saison(uuid) from public, anon, authenticated;

-- ---------- 5. Lecture ----------
-- Le joueur connecté : ses montants dans les saisons publiées de la ligue
create or replace function public.mes_paiements(p_league uuid)
returns table (saison_id uuid, saison_nom text, date_debut date, date_fin date, genre text,
               echeance_id uuid, seance_id uuid, seance_nom text, date_due date, du numeric,
               recu numeric, recu_le date)
language sql stable security definer set search_path = public as $$
  select s.id, s.nom, s.date_debut, s.date_fin, l.genre, l.echeance_id, l.seance_id, se.nom,
         l.date_due, l.du, l.recu, l.recu_le
  from public.saisons s
  cross join lateral public.lignes_saison(s.id) l
  join public.players p on p.id = l.player_id and p.user_id = auth.uid()
  left join public.seances se on se.id = l.seance_id
  where s.league_id = p_league and s.publiee and public.is_league_member(p_league)
  order by s.date_debut desc, l.date_due;
$$;
revoke all on function public.mes_paiements(uuid) from public, anon;
grant execute on function public.mes_paiements(uuid) to authenticated;

-- Le capitaine : tous les montants d'une saison, avec les paiements reçus
create or replace function public.suivi_paiements(p_saison uuid)
returns table (player_id uuid, name text, genre text, echeance_id uuid, seance_id uuid, seance_nom text,
               date_due date, du numeric, paiement_id uuid, recu numeric, recu_le date)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin_of_saison(p_saison) then raise exception 'Réservé au capitaine'; end if;
  return query
  select l.player_id, p.name, l.genre, l.echeance_id, l.seance_id, se.nom, l.date_due, l.du,
         l.paiement_id, l.recu, l.recu_le
  from public.lignes_saison(p_saison) l
  join public.players p on p.id = l.player_id
  left join public.seances se on se.id = l.seance_id
  order by p.name, l.date_due;
end $$;
revoke all on function public.suivi_paiements(uuid) from public, anon;
grant execute on function public.suivi_paiements(uuid) to authenticated;

-- Alertes (badge de l'onglet) : paiements non reçus en retard, ou dus dans les 14 jours.
-- Capitaine : toute la ligue. Joueur : les siens.
create or replace function public.alertes_paiements(p_league uuid)
returns table (en_retard int, bientot int)
language sql stable security definer set search_path = public as $$
  with auj as (select (now() at time zone 'America/Toronto')::date as j),
  items as (
    select d.date_due
    from public.saisons s
    cross join lateral public.dus_saison(s.id) d
    left join public.players p on p.id = d.player_id
    left join public.paiements pa on pa.saison_id = s.id and pa.player_id = d.player_id
         and (pa.echeance_id = d.echeance_id or pa.seance_id = d.seance_id)
    where s.league_id = p_league and s.publiee and d.du > 0
      and coalesce(pa.montant_recu, 0) < d.du
      and (public.is_super_admin() or public.is_league_admin(p_league)
           or (p.user_id = auth.uid() and public.is_league_member(p_league))))
  select count(*) filter (where date_due < (select j from auj))::int,
         count(*) filter (where date_due between (select j from auj) and (select j from auj) + 14)::int
  from items;
$$;
revoke all on function public.alertes_paiements(uuid) from public, anon;
grant execute on function public.alertes_paiements(uuid) to authenticated;

-- ---------- 6. Écriture (capitaine) ----------
-- Nouvelle saison (brouillon) : les réguliers de la ligue y sont inscrits avec une part de 1.
-- Une seule saison par ligue pour l'instant.
create or replace function public.creer_saison(p_league uuid, p_nom text, p_debut date, p_fin date)
returns uuid language plpgsql security definer set search_path = public as $$
declare sid uuid;
begin
  if not (public.is_super_admin() or public.is_league_admin(p_league)) then raise exception 'Réservé au capitaine'; end if;
  -- Une seule saison par ligue pour l'instant (les saisons pour toute l'app viendront plus tard)
  if exists (select 1 from public.saisons where league_id = p_league) then
    raise exception 'Cette ligue a déjà une saison : une seule saison par ligue pour l''instant';
  end if;
  insert into public.saisons (league_id, nom, date_debut, date_fin)
  values (p_league, trim(p_nom), p_debut, p_fin) returning id into sid;
  insert into public.saison_joueurs (saison_id, player_id)
  select sid, lp.player_id from public.league_players lp
  where lp.league_id = p_league and lp.statut = 'Régulier';
  return sid;
end $$;
revoke all on function public.creer_saison(uuid, text, date, date) from public, anon;
grant execute on function public.creer_saison(uuid, text, date, date) to authenticated;

-- Enregistrer la saison : nom, dates, total, prix des remplaçants, échéances et joueurs, en une fois.
-- Tout ou rien : une erreur annule tout l'enregistrement.
-- p_echeances : [{ "id": "…" (facultatif), "date": "2027-01-15", "montant": 1100 }, …]
--   Une échéance déjà payée par quelqu'un ne peut pas être retirée.
-- p_joueurs (facultatif ; null = joueurs inchangés) :
--   [{ "player_id": "…", "part": 1, "arrivee": null, "depart": "2027-02-01", "mode": "ligue", "remplace": null }, …]
--   Un joueur absent de la liste est retiré de la saison, seulement s'il n'a payé aucune échéance.
drop function if exists public.enregistrer_saison(uuid, text, date, date, numeric, numeric, jsonb);
create or replace function public.enregistrer_saison(p_saison uuid, p_nom text, p_debut date, p_fin date,
  p_total numeric, p_prix_remplacant numeric, p_echeances jsonb, p_joueurs jsonb default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  s public.saisons%rowtype;
  item jsonb;
  ids uuid[];
  somme numeric;
  nom_paye text;
  nom_hors text;
begin
  if not public.is_admin_of_saison(p_saison) then raise exception 'Réservé au capitaine'; end if;
  select * into s from public.saisons where id = p_saison for update;
  update public.saisons set nom = trim(p_nom), date_debut = p_debut, date_fin = p_fin,
         total = p_total, prix_remplacant = coalesce(p_prix_remplacant, 0)
  where id = p_saison;

  ids := array(select (x->>'id')::uuid from jsonb_array_elements(coalesce(p_echeances, '[]'::jsonb)) x
               where coalesce(x->>'id', '') <> '');
  if exists (select 1 from public.paiements pa join public.echeances e on e.id = pa.echeance_id
             where e.saison_id = p_saison and not (e.id = any(ids))) then
    raise exception 'Une échéance déjà payée par un joueur ne peut pas être retirée';
  end if;
  delete from public.echeances where saison_id = p_saison and not (id = any(ids));

  for item in select * from jsonb_array_elements(coalesce(p_echeances, '[]'::jsonb)) loop
    if coalesce(item->>'id', '') <> '' then
      update public.echeances set date_echeance = (item->>'date')::date, montant = (item->>'montant')::numeric
      where id = (item->>'id')::uuid and saison_id = p_saison;
    else
      insert into public.echeances (saison_id, date_echeance, montant)
      values (p_saison, (item->>'date')::date, (item->>'montant')::numeric);
    end if;
  end loop;

  if p_joueurs is not null then
    -- Seulement des joueurs de la ligue
    select p.name into nom_hors from jsonb_array_elements(p_joueurs) x
      left join public.players p on p.id = (x->>'player_id')::uuid
    where not exists (select 1 from public.league_players lp
                      where lp.league_id = s.league_id and lp.player_id = (x->>'player_id')::uuid)
    limit 1;
    if found then raise exception '% n''est pas inscrit dans la ligue', coalesce(nom_hors, 'Un joueur'); end if;
    -- Retraits : refusés pour un joueur qui a payé une échéance
    select p.name into nom_paye from public.saison_joueurs j join public.players p on p.id = j.player_id
    where j.saison_id = p_saison
      and not exists (select 1 from jsonb_array_elements(p_joueurs) x where (x->>'player_id')::uuid = j.player_id)
      and exists (select 1 from public.paiements pa where pa.saison_id = p_saison
                  and pa.player_id = j.player_id and pa.echeance_id is not null)
    limit 1;
    if found then raise exception '% a déjà payé une échéance : inscris son départ au lieu de le retirer', nom_paye; end if;
    delete from public.saison_joueurs j where j.saison_id = p_saison
      and not exists (select 1 from jsonb_array_elements(p_joueurs) x where (x->>'player_id')::uuid = j.player_id);
    -- Joueurs ordinaires d'abord (un départ doit exister avant son remplacement), puis les remplaçants
    for item in select x from jsonb_array_elements(p_joueurs) x order by (coalesce(x->>'remplace', '') <> '') loop
      insert into public.saison_joueurs as j (saison_id, player_id, part, date_arrivee, date_depart, depart_mode, remplace)
      values (p_saison, (item->>'player_id')::uuid, coalesce((item->>'part')::numeric, 1),
              nullif(item->>'arrivee', '')::date, nullif(item->>'depart', '')::date,
              coalesce(nullif(item->>'mode', ''), 'repartir'), nullif(item->>'remplace', '')::uuid)
      on conflict (saison_id, player_id) do update
        set part = excluded.part, date_arrivee = excluded.date_arrivee, date_depart = excluded.date_depart,
            depart_mode = excluded.depart_mode, remplace = excluded.remplace;
    end loop;
  end if;

  if s.publiee then
    select coalesce(sum(montant), 0) into somme from public.echeances where saison_id = p_saison;
    if somme <> p_total then raise exception 'La somme des échéances doit égaler le total de la saison'; end if;
  end if;
end $$;
revoke all on function public.enregistrer_saison(uuid, text, date, date, numeric, numeric, jsonb, jsonb) from public, anon;
grant execute on function public.enregistrer_saison(uuid, text, date, date, numeric, numeric, jsonb, jsonb) to authenticated;

-- Publier (visible des joueurs) ou retirer la publication
create or replace function public.publier_saison(p_saison uuid, p_publiee boolean)
returns void language plpgsql security definer set search_path = public as $$
declare s public.saisons%rowtype; somme numeric;
begin
  if not public.is_admin_of_saison(p_saison) then raise exception 'Réservé au capitaine'; end if;
  select * into s from public.saisons where id = p_saison;
  if p_publiee then
    select coalesce(sum(montant), 0) into somme from public.echeances where saison_id = p_saison;
    if s.total <= 0 then raise exception 'Entre le total de la saison avant de la publier'; end if;
    if somme <> s.total then raise exception 'La somme des échéances doit égaler le total de la saison'; end if;
  end if;
  update public.saisons set publiee = p_publiee where id = p_saison;
end $$;
revoke all on function public.publier_saison(uuid, boolean) from public, anon;
grant execute on function public.publier_saison(uuid, boolean) to authenticated;

-- ---------- Vérification ----------
-- a) Doit afficher 9 règles sur les 4 tables
select tablename, policyname, cmd from pg_policies
where schemaname = 'public' and tablename in ('saisons', 'echeances', 'saison_joueurs', 'paiements')
order by tablename, policyname;

-- b) Répartition au cent près : 4 400 $ entre 20 parts de 1 et 2 parts de 0,5 (doit afficher 4400.00 et 4400.00)
with parts as (select 1.0 as part from generate_series(1, 20) union all select 0.5 from generate_series(1, 2)),
w as (select sum(part) as tot from parts),
b as (select part, floor(4400 * 100 * part / tot) as c,
             4400 * 100 * part / tot - floor(4400 * 100 * part / tot) as r,
             row_number() over (order by 4400 * 100 * part / tot - floor(4400 * 100 * part / tot) desc) as rn
      from parts, w),
e as (select 440000 - sum(c) as n from b)
select 4400.00 as attendu, sum(c + case when rn <= (select n from e) then 1 else 0 end) / 100.0 as reparti from b;
