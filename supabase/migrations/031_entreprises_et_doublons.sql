-- supabase/migrations/031_entreprises_et_doublons.sql
-- Deux outils pour que la prospection se coordonne d'elle-même.
--
-- 1. La vue Entreprises. On démarche un compte, pas une personne isolée :
--    combien d'anciens chez EDF, combien de décideurs, déjà client ou non,
--    qui leur a écrit en dernier. annuaire_entreprises() regroupe les fiches
--    filtrées par groupe (028) ; entreprise_fiche() raconte un groupe.
--
-- 2. L'alerte de doublon. Avant de mettre des fiches dans une campagne,
--    quatre raisons de s'arrêter :
--      approche  quelqu'un leur a écrit il y a moins de 90 jours ;
--      suivi     elles sont attribuées à un autre membre ;
--      campagne  elles sont déjà dans une autre campagne en cours ;
--      mission   leur entreprise a une mission en cours ou en préparation.
--    conflits_campagne() les liste ; annuaire_vers_liste() sait les écarter.
--
-- Les campagnes sont privées (can_read_list). Ces fonctions disent qui tient
-- une campagne et combien de fiches elle compte, mais n'en donnent le nom
-- qu'à qui peut la lire. Le reste (approches, attributions, missions) est
-- déjà lisible par tous les membres.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Doublons
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.conflits_campagne(filtres jsonb default '{}', p_list uuid default null)
returns table (
  contact_id uuid,
  prenom     text,
  nom        text,
  groupe     text,
  motif      text,          -- approche | suivi | campagne | mission
  par_id     uuid,          -- qui a écrit, suit, tient la campagne, dirige la mission
  par_nom    text,
  quand      timestamptz,
  detail     text           -- canal, nom de la campagne (si lisible), titre de la mission
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  -- plpgsql et non sql : la requête est planifiée avec les filtres réels.
  -- Une fonction sql la planifierait sans les connaître, croirait à une
  -- seule fiche visée et referait la recherche de conflits pour chacune
  -- (mesuré : plus de deux minutes sur l'annuaire entier, contre 25 ms).
  return query
  with vises as materialized (
    select x.id, x.prenom, x.nom, x.groupe from public.annuaire_filtre(filtres) x
  ),
  k as (
    (select distinct on (i.contact_id)
            i.contact_id, 'approche'::text as motif, i.created_by as par_id, i.occurred_at as quand, i.channel as detail
     from public.contact_interactions i
     where i.occurred_at > now() - interval '90 days'
       and i.contact_id in (select v.id from vises v)
     order by i.contact_id, i.occurred_at desc)
    union all
    select a.contact_id, 'suivi', a.assigned_to, a.assigned_at, null
    from public.contact_assignments a
    where a.released_at is null
      and a.assigned_to is distinct from auth.uid()
      and a.contact_id in (select v.id from vises v)
    union all
    select plc.contact_id, 'campagne', l.created_by, plc.added_at,
           case when public.can_read_list(l.id) then l.name end
    from public.prospecting_list_contacts plc
    join public.prospecting_lists l on l.id = plc.list_id
    left join public.prospect_statuses s on s.code = plc.status
    where plc.list_id is distinct from p_list
      and coalesce(s.is_open, true)
      and plc.contact_id in (select v.id from vises v)
    union all
    select v.id, 'mission', m.chef_de_projet, null::timestamptz,
           m.title || case when m.status = 'draft' then ' (en préparation)' else '' end
    from vises v
    join public.missions m on m.client_groupe = v.groupe and m.status in ('draft', 'active')
  )
  select k.contact_id, v.prenom, v.nom, v.groupe, k.motif, k.par_id,
         nullif(btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), ''),
         k.quand, k.detail
  from k
  join vises v on v.id = k.contact_id
  left join public.profiles p on p.id = k.par_id
  order by v.nom, v.prenom, k.motif;
end;
$$;

revoke all on function public.conflits_campagne(jsonb, uuid) from public, anon;
grant execute on function public.conflits_campagne(jsonb, uuid) to authenticated;

-- 030, avec la possibilité d'écarter les doublons avant le plafond : on
-- verse alors les 1 000 meilleures fiches sans conflit, pas 1 000 moins
-- les conflits. L'ancienne signature disparaît ; les appels nommés de 030
-- ({ filtres, p_list }) restent valides grâce aux valeurs par défaut.
drop function if exists public.annuaire_vers_liste(jsonb, uuid, int);

create or replace function public.annuaire_vers_liste(
  filtres jsonb, p_list uuid, plafond int default 1000, sans_conflits boolean default false)
returns int
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  n int;
begin
  with ecartes as (
    select distinct k.contact_id from public.conflits_campagne(filtres, p_list) k where sans_conflits
  ),
  choisis as (
    select f.id
    from public.annuaire_filtre(filtres) f
    where f.id not in (select e.contact_id from ecartes e)
    order by (not f.hors_cible and coalesce(f.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45) desc,
             (f.groupe in (select public.groupes_clients())) desc,
             case f.niveau when 'dirigeant' then 1 when 'directeur' then 2 when 'manager' then 3 when 'expert' then 4 else 5 end,
             f.nom, f.prenom
    limit least(greatest(coalesce(plafond, 1000), 1), 1000)
  ),
  ajoutes as (
    insert into public.prospecting_list_contacts (list_id, contact_id, added_by, status)
    select p_list, c.id, auth.uid(), 'a_contacter' from choisis c
    on conflict (list_id, contact_id) do nothing
    returning 1
  )
  select count(*) into n from ajoutes;
  return n;
end;
$$;

grant execute on function public.annuaire_vers_liste(jsonb, uuid, int, boolean) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 2. Entreprises
--    Mêmes filtres que l'annuaire : « énergie, décideurs » donne les
--    entreprises où travaillent des décideurs de l'énergie, et combien.
--    tri : decideurs (défaut) | fiches | recentes | nom
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.annuaire_entreprises(
  filtres jsonb default '{}', tri text default 'decideurs', lim int default 50, off int default 0)
returns table (
  groupe                text,
  secteur               text,
  nb                    bigint,
  nb_decideurs          bigint,
  deja_client           boolean,
  nb_missions           bigint,
  mission_en_cours      boolean,
  derniere_approche     timestamptz,
  derniere_approche_par text,
  approches_90j         bigint,
  total                 bigint
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  -- plpgsql pour la même raison que conflits_campagne.
  return query
  with agg as (
    select x.groupe,
           mode() within group (order by x.secteur) as secteur,
           count(*) as nb,
           count(*) filter (where x.niveau in ('dirigeant', 'directeur')) as nb_decideurs
    from public.annuaire_filtre(filtres) x
    where x.groupe is not null
    group by x.groupe
  ),
  mi as (
    select m.client_groupe as g, count(*) as n, bool_or(m.status in ('draft', 'active')) as en_cours
    from public.missions m
    where m.client_groupe is not null
    group by 1
  ),
  ap as (
    select c.groupe as g,
           max(i.occurred_at) as derniere,
           count(*) filter (where i.occurred_at > now() - interval '90 days') as n90
    from public.contact_interactions i
    join public.contacts c on c.id = i.contact_id
    where c.groupe is not null
    group by 1
  ),
  classe as (
    select a.groupe, a.secteur, a.nb, a.nb_decideurs,
           coalesce(mi.n, 0) as nb_missions, coalesce(mi.en_cours, false) as en_cours,
           ap.derniere, coalesce(ap.n90, 0) as n90,
           count(*) over () as total,
           row_number() over (order by
             case when tri = 'nom' then a.groupe end,
             case when tri = 'recentes' then ap.derniere end desc nulls last,
             case when tri = 'fiches' then a.nb end desc,
             a.nb_decideurs desc, a.nb desc, a.groupe) as rang
    from agg a
    left join mi on mi.g = a.groupe
    left join ap on ap.g = a.groupe
  )
  select p.groupe, p.secteur, p.nb, p.nb_decideurs, p.nb_missions > 0, p.nb_missions, p.en_cours,
         p.derniere,
         (select nullif(btrim(coalesce(pr.prenom, '') || ' ' || coalesce(pr.nom, '')), '')
          from public.contact_interactions i
          join public.contacts c on c.id = i.contact_id
          left join public.profiles pr on pr.id = i.created_by
          where c.groupe = p.groupe
          order by i.occurred_at desc
          limit 1),
         p.n90, p.total
  from classe p
  where p.rang > greatest(off, 0) and p.rang <= greatest(off, 0) + least(greatest(lim, 1), 200)
  order by p.rang;
end;
$$;

grant execute on function public.annuaire_entreprises(jsonb, text, int, int) to authenticated;

-- La fiche d'un groupe. security definer pour la seule partie
-- « campagnes » : leur nom n'apparaît qu'à qui peut les lire.
create or replace function public.entreprise_fiche(p_groupe text)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with gens as materialized (
    select c.id, c.prenom, c.nom, c.titre_poste, c.niveau, c.secteur, c.annee_obtention_diplome,
           c.linkedin, c.ville, c.entreprise_actuelle,
           (not c.hors_cible
            and coalesce(c.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45) as prospectable
    from public.contacts c
    where c.groupe = p_groupe
  )
  select jsonb_build_object(
    'groupe',           p_groupe,
    'secteur',          (select mode() within group (order by g.secteur) from gens g),
    'nb_fiches',        (select count(*) from gens),
    'nb_prospectables', (select count(*) from gens g where g.prospectable),
    'nb_decideurs',     (select count(*) from gens g where g.prospectable and g.niveau in ('dirigeant', 'directeur')),
    'nb_approches',     (select count(*) from public.contact_interactions i where i.contact_id in (select id from gens)),
    -- Ce que le groupe rassemble : « EDF R&D », « EDF TRADING »…
    'libelles', coalesce((
      select jsonb_agg(jsonb_build_object('nom', l.e, 'nb', l.n) order by l.n desc, l.e)
      from (select g.entreprise_actuelle as e, count(*) as n
            from gens g where g.entreprise_actuelle is not null
            group by 1 order by 2 desc, 1 limit 6) l), '[]'::jsonb),
    'missions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', m.id, 'titre', m.title, 'statut', m.status, 'client', m.client_name,
               'debut', m.start_date, 'fin', m.end_date, 'creee', m.created_at,
               'chef', nullif(btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), ''))
             order by m.created_at desc)
      from public.missions m
      left join public.profiles p on p.id = m.chef_de_projet
      where m.client_groupe = p_groupe), '[]'::jsonb),
    'approches', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.quand desc)
      from (select i.occurred_at as quand, i.channel as canal, i.outcome as issue, i.created_by as par_id,
                   nullif(btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), '') as par,
                   g.id as contact_id, g.prenom, g.nom
            from public.contact_interactions i
            join gens g on g.id = i.contact_id
            left join public.profiles p on p.id = i.created_by
            order by i.occurred_at desc
            limit 8) x), '[]'::jsonb),
    -- Les personnes à qui écrire d'abord : décideurs, puis les plus récents.
    'personnes', coalesce((
      select jsonb_agg(to_jsonb(x) order by x.rang, x.annee desc nulls last, x.nom)
      from (select g.id, g.prenom, g.nom, g.titre_poste, g.niveau, g.annee_obtention_diplome as annee,
                   g.linkedin, g.ville,
                   case g.niveau when 'dirigeant' then 1 when 'directeur' then 2 when 'manager' then 3
                                 when 'expert' then 4 else 5 end as rang
            from gens g
            where g.prospectable
            order by rang, g.annee_obtention_diplome desc nulls last, g.nom
            limit 12) x), '[]'::jsonb),
    'suivis', coalesce((
      select jsonb_agg(jsonb_build_object('par_id', s.par_id, 'par', s.par, 'nb', s.n) order by s.n desc)
      from (select a.assigned_to as par_id,
                   nullif(btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), '') as par,
                   count(*) as n
            from public.contact_assignments a
            left join public.profiles p on p.id = a.assigned_to
            where a.released_at is null and a.contact_id in (select id from gens)
            group by 1, 2) s), '[]'::jsonb),
    -- Les campagnes qu'on ne peut pas lire, anonymes, se fondent par membre
    -- (« 3 campagnes de Tiago ») ; on compte des personnes distinctes, une
    -- même fiche pouvant être dans plusieurs d'entre elles.
    'campagnes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'nom', c.nom, 'par_id', c.par_id, 'par', c.par,
                                          'nb', c.n, 'nb_campagnes', c.k)
                       order by c.n desc)
      from (select v.id, v.nom, v.par_id,
                   nullif(btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), '') as par,
                   count(distinct v.contact_id) as n,
                   count(distinct v.list_id) as k
            from (select case when public.can_read_list(l.id) then l.id end as id,
                         case when public.can_read_list(l.id) then l.name end as nom,
                         l.created_by as par_id, l.id as list_id, plc.contact_id
                  from public.prospecting_list_contacts plc
                  join public.prospecting_lists l on l.id = plc.list_id
                  left join public.prospect_statuses s on s.code = plc.status
                  where coalesce(s.is_open, true) and plc.contact_id in (select id from gens)) v
            left join public.profiles p on p.id = v.par_id
            group by v.id, v.nom, v.par_id, p.prenom, p.nom) c), '[]'::jsonb)
  );
$$;

revoke all on function public.entreprise_fiche(text) from public, anon;
grant execute on function public.entreprise_fiche(text) to authenticated;

commit;
