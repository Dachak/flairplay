-- =====================================================================
-- v22 : information pour virement d'une saison de paiements
-- Le capitaine indique où envoyer les virements (courriel ou téléphone) ;
-- les joueurs la voient dans Paiements, avec le montant de la saison.
-- À exécuter d'abord dans le projet de développement, puis en production
-- après la fusion de la PR. À exécuter après v21.
-- Ne supprime aucune donnée. Peut être rejoué sans risque.
-- =====================================================================

-- ---------- 1. Colonne ----------
-- Lisible par les mêmes personnes que la saison : le capitaine, et les membres une fois la saison publiée (RLS de v21)
alter table public.saisons add column if not exists info_virement text;
alter table public.saisons drop constraint if exists saisons_info_virement_check;
alter table public.saisons add constraint saisons_info_virement_check
  check (info_virement is null or length(info_virement) <= 200);

-- ---------- 2. Enregistrer la saison : nouveau paramètre p_info_virement ----------
-- Même fonction que v21, avec p_info_virement (null = inchangé, texte vide = effacé).
-- L'ancienne version à 8 paramètres est remplacée.
drop function if exists public.enregistrer_saison(uuid, text, date, date, numeric, numeric, jsonb, jsonb);
create or replace function public.enregistrer_saison(p_saison uuid, p_nom text, p_debut date, p_fin date,
  p_total numeric, p_prix_remplacant numeric, p_echeances jsonb, p_joueurs jsonb default null,
  p_info_virement text default null)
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
         total = p_total, prix_remplacant = coalesce(p_prix_remplacant, 0),
         -- null = inchangé ; texte vide = effacé
         info_virement = case when p_info_virement is null then info_virement else nullif(trim(p_info_virement), '') end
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
revoke all on function public.enregistrer_saison(uuid, text, date, date, numeric, numeric, jsonb, jsonb, text) from public, anon;
grant execute on function public.enregistrer_saison(uuid, text, date, date, numeric, numeric, jsonb, jsonb, text) to authenticated;


-- ---------- Vérification ----------
-- a) Doit afficher une seule version, avec 9 paramètres (dont p_info_virement text)
select oid::regprocedure from pg_proc where proname = 'enregistrer_saison';
-- b) Doit afficher la colonne info_virement (text)
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'saisons' and column_name = 'info_virement';
