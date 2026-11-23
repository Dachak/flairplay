-- Patch v15 (à exécuter une seule fois dans le SQL Editor de Supabase, après le v14)
-- Les équipes de chaque séance sont enregistrées dans la base : tous les membres les voient,
-- seuls le capitaine, les assistants et le super admin les modifient (règle « seances : gérer si staff » déjà en place).
alter table public.seances add column if not exists equipes jsonb not null default '{"A": [], "B": []}'::jsonb;
