-- supabase/migrations/029_annuaire_perf.sql
-- 028, en plus rapide.
--
-- Mesuré en production après 028 : une page d'annuaire filtrée prenait
-- ~0,6 s côté base, les compteurs ~1,6 s. Trop lent pour filtrer à la volée.
-- Trois causes :
--   1. « prospectable » refaisait, pour chaque fiche et à chaque requête,
--      une normalisation et une expression régulière sur le poste ;
--   2. « déjà client » reclassait les clients des missions à chaque appel ;
--   3. la clause « set search_path » empêche Postgres d'intégrer une petite
--      fonction SQL dans la requête appelante : il l'exécutait à part, ligne
--      à ligne. Ces fonctions qualifient déjà tous leurs objets (public.),
--      la clause n'apportait rien.
--
-- Ce qui ne dépend pas de la date passe dans une colonne calculée une fois
-- pour toutes ; le groupe du client est stocké sur la mission.

begin;

-- 1. La part de « prospectable » qui ne dépend pas de la date.
alter table public.contacts add column if not exists hors_cible boolean
  generated always as (
    coalesce(do_not_contact, false)
    or nullif(btrim(coalesce(entreprise_actuelle, '')), '') is null
    or coalesce(secteur, '') in ('ecole', 'independant', 'sans_activite')
    or public.immutable_unaccent(coalesce(titre_poste, '')) ~* '(retrait|retired)'
  ) stored;

create index if not exists contacts_cible_idx on public.contacts (nom, prenom) where not hors_cible;

create or replace function public.contact_prospectable(c public.contacts)
returns boolean
language sql
stable
as $$
  select not c.hors_cible
     and coalesce(c.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45
$$;

-- 2. Le groupe du client, rangé sur la mission.
alter table public.missions add column if not exists client_groupe text;

create or replace function public.classer_client_mission()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.client_name is distinct from old.client_name then
    select x.groupe into new.client_groupe from public.classer_entreprise(new.client_name) x;
  end if;
  return new;
end;
$$;

drop trigger if exists classer_client_mission on public.missions;
create trigger classer_client_mission before insert or update of client_name on public.missions
  for each row execute function public.classer_client_mission();

-- Remplissage sans horodater ni journaliser 35 missions pour rien.
alter table public.missions disable trigger touch_updated;
alter table public.missions disable trigger write_audit;
update public.missions m
   set client_groupe = x.groupe
  from public.missions m2
  cross join lateral public.classer_entreprise(m2.client_name) x
 where m.id = m2.id;
alter table public.missions enable trigger touch_updated;
alter table public.missions enable trigger write_audit;

create or replace function public.groupes_clients()
returns setof text
language sql
stable
as $$
  select distinct m.client_groupe from public.missions m where m.client_groupe is not null
$$;

-- 3. Le filtre, intégrable dans la requête appelante (pas de set search_path).
create or replace function public.annuaire_filtre(filtres jsonb)
returns setof public.contacts
language sql
stable
as $$
  select c.*
  from public.contacts c
  where (coalesce(filtres->>'q', '') = ''
         or c.search_blob like '%' || public.immutable_unaccent(lower(btrim(filtres->>'q'))) || '%')
    and (filtres->>'statut' is null
         or (filtres->>'statut' = '__aucun__' and c.status is null)
         or c.status = filtres->>'statut')
    and (filtres->>'demarche_par' is null
         or exists (select 1 from public.contact_interactions i
                    where i.contact_id = c.id and i.created_by = (filtres->>'demarche_par')::uuid))
    and (not coalesce((filtres->>'jamais_demarche')::boolean, false)
         or not exists (select 1 from public.contact_interactions i where i.contact_id = c.id))
    and (not coalesce((filtres->>'prospectables')::boolean, false)
         or (not c.hors_cible
             and coalesce(c.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45))
    and (not coalesce((filtres->>'deja_client')::boolean, false)
         or c.groupe in (select m.client_groupe from public.missions m where m.client_groupe is not null))
    and (filtres->>'secteur' is null
         or (filtres->>'secteur' = '__inconnu__' and c.secteur is null)
         or c.secteur = filtres->>'secteur')
    and (filtres->>'niveau' is null
         or (filtres->>'niveau' = 'decideurs' and c.niveau in ('dirigeant', 'directeur'))
         or c.niveau = filtres->>'niveau')
    and (filtres->>'groupe' is null or c.groupe = filtres->>'groupe')
    and (filtres->>'promo_min' is null or c.annee_obtention_diplome >= (filtres->>'promo_min')::int)
    and (filtres->>'promo_max' is null or c.annee_obtention_diplome <= (filtres->>'promo_max')::int)
    and (filtres->>'zone' is null
         or (filtres->>'zone' = 'france' and c.pays = 'France')
         or (filtres->>'zone' = 'etranger' and c.pays is not null and c.pays <> 'France'))
    and (filtres->'ids' is null
         or c.id in (select jsonb_array_elements_text(filtres->'ids')::uuid))
$$;

-- Les compteurs en une seule lecture par facette, sans relire pour le total.
create or replace function public.annuaire_facettes(filtres jsonb default '{}')
returns jsonb
language sql
stable
as $$
  with sans_secteur as (select x.secteur, x.hors_cible, x.annee_obtention_diplome from public.annuaire_filtre(filtres - 'secteur') x),
       sans_niveau  as (select x.niveau from public.annuaire_filtre(filtres - 'niveau') x)
  select jsonb_build_object(
    'total', (select count(*) from public.annuaire_filtre(filtres)),
    'secteurs', coalesce((select jsonb_object_agg(k, n) from (
        select coalesce(secteur, '__inconnu__') as k, count(*) as n from sans_secteur group by 1) s), '{}'::jsonb),
    'niveaux', coalesce((select jsonb_object_agg(k, n) from (
        select coalesce(niveau, '__inconnu__') as k, count(*) as n from sans_niveau group by 1) s), '{}'::jsonb)
  );
$$;

commit;
