-- v17 : pick-up par défaut (seule option offerte pour l'instant)
-- « plusieurs » reste réservé pour une version future.
alter table public.leagues alter column style_ligue set default 'pickup';

-- Les ligues existantes sont des pick-up
update public.leagues set style_ligue = 'pickup';
