-- v16 : style de ligue (Pick-up ou Plusieurs équipes)
alter table public.leagues
  add column if not exists style_ligue text not null default 'plusieurs';

alter table public.leagues drop constraint if exists leagues_style_ligue_check;
alter table public.leagues
  add constraint leagues_style_ligue_check check (style_ligue in ('pickup', 'plusieurs'));
