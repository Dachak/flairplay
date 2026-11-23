-- Patch v10 (à exécuter une seule fois dans le SQL Editor de Supabase)
-- Séances : capacité, début du match, date limite de réponse.
-- Présences : réponse du joueur (oui/non), heure de réponse (ordre d'arrivée), place (confirmée / en attente).

-- 1) Séances
alter table public.seances add column if not exists capacite int not null default 22 check (capacite > 0);
alter table public.seances add column if not exists debut timestamptz;
alter table public.seances add column if not exists date_limite timestamptz;

-- 2) Présences
alter table public.presences add column if not exists reponse text check (reponse in ('oui', 'non'));
alter table public.presences add column if not exists repondu_at timestamptz;
alter table public.presences add column if not exists place text check (place in ('confirme', 'attente'));

-- Données existantes : les présences déjà cochées deviennent des places confirmées
update public.presences set place = 'confirme' where present = true and place is null;

-- « present » reste vrai seulement pour une place confirmée (utilisé par les équipes)
create or replace function public.sync_presence_present()
returns trigger language plpgsql as $$
begin
  new.present := (new.place = 'confirme');
  return new;
end $$;
drop trigger if exists presence_sync on public.presences;
create trigger presence_sync before insert or update on public.presences
  for each row execute function public.sync_presence_present();

-- 3) Réponse d'un joueur (fonction sécurisée : le joueur ne peut répondre que pour lui-même)
create or replace function public.repondre_presence(p_seance uuid, p_reponse text)
returns void language plpgsql security definer set search_path = public as $$
declare
  s record;
  pid uuid;
  statut_joueur text;
  existant record;
  nb_confirmes int;
  deadline_passee boolean;
  nouvelle_place text;
begin
  if p_reponse not in ('oui', 'non') then raise exception 'Réponse invalide'; end if;

  select * into s from public.seances where id = p_seance;
  if not found then raise exception 'Séance introuvable'; end if;

  select p.id, lp.statut into pid, statut_joueur
  from public.players p
  join public.league_players lp on lp.player_id = p.id
  where p.user_id = auth.uid() and lp.league_id = s.league_id
  limit 1;
  if pid is null then raise exception 'Tu n''es pas joueur de cette ligue'; end if;

  select * into existant from public.presences where seance_id = p_seance and player_id = pid;
  deadline_passee := s.date_limite is not null and now() > s.date_limite;

  if p_reponse = 'non' then
    nouvelle_place := null;
  elsif existant.place = 'confirme' then
    nouvelle_place := 'confirme';           -- déjà confirmé : on ne le fait pas redescendre
  elsif statut_joueur = 'Régulier' and not deadline_passee then
    select count(*) into nb_confirmes from public.presences
      where seance_id = p_seance and place = 'confirme' and player_id <> pid;
    nouvelle_place := case when nb_confirmes < s.capacite then 'confirme' else 'attente' end;
  else
    nouvelle_place := 'attente';            -- remplaçant, ou régulier en retard : file d'attente
  end if;

  insert into public.presences (seance_id, player_id, reponse, repondu_at, place)
  values (p_seance, pid, p_reponse, now(), nouvelle_place)
  on conflict (seance_id, player_id) do update set
    reponse = excluded.reponse,
    repondu_at = case when public.presences.reponse = excluded.reponse then public.presences.repondu_at else now() end,
    place = excluded.place;
end $$;

revoke all on function public.repondre_presence(uuid, text) from public, anon;
grant execute on function public.repondre_presence(uuid, text) to authenticated;
