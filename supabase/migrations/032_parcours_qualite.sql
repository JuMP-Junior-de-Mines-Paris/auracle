-- supabase/migrations/032_parcours_qualite.sql
-- Le parcours qualité d'une mission : savoir où en est chaque étude, et
-- vérifier qu'on suit bien les étapes (une CE ne part pas sans relecture
-- qualité, on ne lance pas sans CE signée, etc.).
--
--   parcours_modeles / parcours_modele_etapes
--       le modèle, modifiable par la qualité (quality.manage_process).
--       Livré avec le parcours type d'une Junior-Entreprise.
--   mission_etapes
--       la copie du modèle pour une mission. Un modèle qui change ne
--       réécrit pas l'histoire des missions déjà lancées.
--   mission_etape_evenements
--       qui a fait, validé, refusé, annulé quoi, et quand : de quoi
--       vérifier après coup que la procédure a été suivie.
--
-- Une étape :
--   - est faite par son responsable (un rôle, ou à défaut le chef de
--     projet de la mission). Le chef de projet pilote sa mission et peut
--     cocher toutes ses étapes ; le bureau aussi (missions.edit_all) ;
--   - demande, si le modèle le dit, un lien vers le document (Drive…) ;
--   - est validée, si le modèle le dit, par un détenteur d'une permission
--     (quality.review : la qualité), jamais par la personne qui l'a faite ;
--   - peut être « sans objet » quand le modèle l'autorise, avec un motif ;
--   - n'est faisable qu'une fois ses prérequis terminés. C'est ainsi que
--     se posent les points de contrôle, et seulement là où le modèle en met.
--
-- Les écritures passent par des fonctions (etape_faire, etape_valider…) :
-- ces règles ne se contournent pas depuis le navigateur.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 0. Permission
-- ─────────────────────────────────────────────────────────────────────

insert into public.permissions (code, label, category) values
  ('quality.manage_process', 'Modifier le parcours qualité des missions', 'Qualité')
on conflict (code) do update set label = excluded.label, category = excluded.category;

insert into public.role_permissions (role_code, permission_code) values
  ('respo_qualite', 'quality.manage_process')
on conflict do nothing;


-- ─────────────────────────────────────────────────────────────────────
-- 1. Modèle
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.parcours_modeles (
  id          uuid        primary key default gen_random_uuid(),
  code        text        not null unique,
  nom         text        not null,
  description text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid        references public.profiles(id) on delete set null
);

create table if not exists public.parcours_modele_etapes (
  id                  uuid        primary key default gen_random_uuid(),
  modele_id           uuid        not null references public.parcours_modeles(id) on delete cascade,
  -- Stable : les prérequis s'y réfèrent, et les missions le recopient.
  code                text        not null default ('e_' || substr(md5(gen_random_uuid()::text), 1, 8)),
  position            int         not null,
  phase               text        not null,
  libelle             text        not null check (btrim(libelle) <> ''),
  aide                text,
  responsable_role    text        references public.roles(code) on delete set null,   -- null : le chef de projet
  validation          text        references public.permissions(code) on delete set null,
  preuve_requise      boolean     not null default false,
  sans_objet_possible boolean     not null default false,
  prerequis           text[]      not null default '{}',
  delai_jours         int         check (delai_jours is null or delai_jours between 0 and 365),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid        references public.profiles(id) on delete set null,
  unique (modele_id, code)
);

create index if not exists pme_modele_idx on public.parcours_modele_etapes (modele_id, position);

alter table public.parcours_modeles enable row level security;
alter table public.parcours_modele_etapes enable row level security;

drop policy if exists "parcours_modeles: select" on public.parcours_modeles;
drop policy if exists "parcours_modeles: write" on public.parcours_modeles;
drop policy if exists "parcours_modele_etapes: select" on public.parcours_modele_etapes;

create policy "parcours_modeles: select" on public.parcours_modeles
  for select to authenticated using (true);
create policy "parcours_modeles: write" on public.parcours_modeles
  for update to authenticated
  using (public.has_perm('quality.manage_process'))
  with check (public.has_perm('quality.manage_process'));
-- Les étapes du modèle ne s'écrivent que par parcours_modele_enregistrer().
create policy "parcours_modele_etapes: select" on public.parcours_modele_etapes
  for select to authenticated using (true);

drop trigger if exists touch_updated on public.parcours_modeles;
create trigger touch_updated before update on public.parcours_modeles
  for each row execute function public.touch_updated();
drop trigger if exists touch_updated on public.parcours_modele_etapes;
create trigger touch_updated before update on public.parcours_modele_etapes
  for each row execute function public.touch_updated();


-- ─────────────────────────────────────────────────────────────────────
-- 2. Le parcours type d'une Junior-Entreprise
-- ─────────────────────────────────────────────────────────────────────

insert into public.parcours_modeles (code, nom, description) values
  ('mission', 'Parcours d''une mission',
   'De la première rencontre avec le client à l''archivage du dossier.')
on conflict (code) do nothing;

insert into public.parcours_modele_etapes
  (modele_id, code, position, phase, libelle, aide, responsable_role, validation,
   preuve_requise, sans_objet_possible, prerequis, delai_jours)
select m.id, e.code, e.pos, e.phase, e.libelle, e.aide, e.resp, e.valid, e.preuve, e.so, e.pre, e.delai
from public.parcours_modeles m
cross join (values
  -- Avant-vente
  ('premier_rdv', 10, 'Avant-vente', 'Premier rendez-vous client',
   'Comprendre le besoin, le contexte, le budget et les délais. Le compte rendu va dans les notes de la mission.',
   null, null, false, false, '{}'::text[], null),
  ('pc_redaction', 20, 'Avant-vente', 'Proposition commerciale rédigée et relue',
   'Rédigée par le chef de projet à partir du besoin, relue par la qualité avant tout envoi. Sans objet (avec l''accord de la qualité) si l''on passe directement à la CE.',
   null, 'quality.review', true, true, '{}', 7),
  ('pc_envoi', 30, 'Avant-vente', 'Proposition commerciale envoyée au client',
   'Seulement une fois relue par la qualité.',
   null, null, false, true, '{pc_redaction}', 2),
  ('pc_acceptee', 40, 'Avant-vente', 'Proposition acceptée par le client',
   'Le lien vers l''accord écrit du client (e-mail, bon pour accord).',
   null, null, true, true, '{pc_envoi}', 30),
  -- Contractualisation
  ('ce_redaction', 50, 'Contractualisation', 'Convention d''étude rédigée et relue',
   'La qualité relit l''objet, les phases, les livrables, le prix, les délais et les clauses. Aucune CE ne part sans cette relecture.',
   null, 'quality.review', true, false, '{pc_acceptee}', 7),
  ('ce_signature_client', 60, 'Contractualisation', 'CE signée par le client',
   'Le lien vers la CE signée (scan ou signature électronique).',
   null, null, true, false, '{ce_redaction}', 14),
  ('ce_signature_jump', 70, 'Contractualisation', 'CE signée par la JuMP',
   'Signée par le ou la président·e, seulement une fois la CE relue.',
   'president', null, true, false, '{ce_redaction}', 7),
  ('facture_acompte', 80, 'Contractualisation', 'Facture d''acompte émise',
   'Sans objet si la CE ne prévoit pas d''acompte.',
   'tresorier', null, true, true, '{ce_signature_client}', 7),
  ('acompte_recu', 90, 'Contractualisation', 'Acompte encaissé',
   null,
   'tresorier', null, false, true, '{facture_acompte}', 30),
  -- Lancement
  ('recrutement', 100, 'Lancement', 'Intervenant·es recruté·es',
   'Appel à candidatures diffusé, entretiens menés, choix motivé dans les notes de la mission.',
   null, null, false, false, '{}', null),
  ('adhesions', 110, 'Lancement', 'Intervenant·es adhérent·es, cotisation réglée',
   'Bulletin d''adhésion signé et cotisation payée : sans cela, pas de rétribution possible.',
   null, null, true, false, '{recrutement}', 7),
  ('rm_signes', 120, 'Lancement', 'Récapitulatifs de mission signés et relus',
   'Un récapitulatif par intervenant·e (missions, JEH, rétribution), relu par la qualité. Seulement une fois la CE signée des deux côtés.',
   null, 'quality.review', true, false, '{ce_signature_client,ce_signature_jump,adhesions}', 7),
  ('lancement', 130, 'Lancement', 'Réunion de lancement',
   'Avec le client et les intervenant·es. Pas de travail avant les récapitulatifs signés.',
   null, null, false, false, '{rm_signes}', 7),
  -- Réalisation
  ('suivi_client', 140, 'Réalisation', 'Points d''étape avec le client',
   'Au moins un point à mi-parcours ; sans objet pour une étude très courte.',
   null, null, false, true, '{lancement}', null),
  ('livrables', 150, 'Réalisation', 'Livrables finaux relus',
   'La qualité relit le livrable avant sa remise au client.',
   null, 'quality.review', true, false, '{lancement}', null),
  -- Clôture
  ('pv_recette', 160, 'Clôture', 'PV de recette signé par le client',
   'Le client atteste avoir reçu des livrables conformes.',
   null, null, true, false, '{livrables}', 14),
  ('facture_solde', 170, 'Clôture', 'Facture de solde émise',
   null,
   'tresorier', null, true, false, '{pv_recette}', 7),
  ('solde_recu', 180, 'Clôture', 'Solde encaissé',
   null,
   'tresorier', null, false, false, '{facture_solde}', 30),
  ('retribution', 190, 'Clôture', 'Intervenant·es rétribué·es',
   'Bulletins de versement et déclarations sociales.',
   'tresorier', null, true, false, '{pv_recette,rm_signes}', 30),
  ('satisfaction', 200, 'Clôture', 'Questionnaire de satisfaction',
   'Envoyé au client ; sans objet s''il refuse d''y répondre.',
   null, null, false, true, '{pv_recette}', 14),
  ('cloture', 210, 'Clôture', 'Dossier complet et archivé',
   'Tous les documents signés sont dans le dossier de la mission ; la qualité vérifie qu''il est complet.',
   null, 'quality.review', true, false, '{pv_recette,facture_solde,satisfaction}', 14)
) as e(code, pos, phase, libelle, aide, resp, valid, preuve, so, pre, delai)
where m.code = 'mission'
on conflict (modele_id, code) do nothing;


-- ─────────────────────────────────────────────────────────────────────
-- 3. Les étapes d'une mission, et leur historique
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.mission_etapes (
  id                  uuid        primary key default gen_random_uuid(),
  mission_id          uuid        not null references public.missions(id) on delete cascade,
  modele_etape_id     uuid        references public.parcours_modele_etapes(id) on delete set null,
  code                text        not null,
  position            int         not null,
  phase               text        not null,
  libelle             text        not null,
  aide                text,
  responsable_role    text        references public.roles(code) on delete set null,
  validation          text        references public.permissions(code) on delete set null,
  preuve_requise      boolean     not null default false,
  sans_objet_possible boolean     not null default false,
  prerequis           text[]      not null default '{}',
  delai_jours         int,
  echeance            date,                 -- fixée à la main, prime sur le délai
  fait_par            uuid        references public.profiles(id) on delete set null,
  fait_at             timestamptz,
  sans_objet          boolean     not null default false,
  preuve_url          text,
  note                text,
  valide_par          uuid        references public.profiles(id) on delete set null,
  valide_at           timestamptz,
  refus_motif         text,                 -- le dernier refus, jusqu'à la validation
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  updated_by          uuid        references public.profiles(id) on delete set null,
  unique (mission_id, code)
);

create index if not exists me_mission_idx on public.mission_etapes (mission_id, position);

create table if not exists public.mission_etape_evenements (
  id          uuid        primary key default gen_random_uuid(),
  etape_id    uuid        not null references public.mission_etapes(id) on delete cascade,
  mission_id  uuid        not null references public.missions(id) on delete cascade,
  action      text        not null check (action in ('fait', 'sans_objet', 'valide', 'refuse', 'annule', 'echeance')),
  par         uuid        references public.profiles(id) on delete set null,
  at          timestamptz not null default now(),
  preuve_url  text,
  note        text
);

create index if not exists mee_mission_idx on public.mission_etape_evenements (mission_id, at desc);

alter table public.mission_etapes enable row level security;
alter table public.mission_etape_evenements enable row level security;

drop policy if exists "mission_etapes: select" on public.mission_etapes;
drop policy if exists "mission_etape_evenements: select" on public.mission_etape_evenements;
-- Lisibles par tous les membres, comme les missions ; écrites seulement
-- par les fonctions ci-dessous.
create policy "mission_etapes: select" on public.mission_etapes
  for select to authenticated using (true);
create policy "mission_etape_evenements: select" on public.mission_etape_evenements
  for select to authenticated using (true);

drop trigger if exists touch_updated on public.mission_etapes;
create trigger touch_updated before update on public.mission_etapes
  for each row execute function public.touch_updated();


-- ─────────────────────────────────────────────────────────────────────
-- 4. Qui peut quoi
-- ─────────────────────────────────────────────────────────────────────

-- Faire une étape : son responsable, le chef de projet (ou le créateur)
-- de la mission, le bureau.
create or replace function public.peut_faire_etape(p_mission uuid, p_role text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_perm('missions.edit_all')
      or exists (select 1 from public.missions m
                 where m.id = p_mission and auth.uid() in (m.chef_de_projet, m.created_by))
      or (p_role is not null
          and exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = p_role))
$$;

-- Valider : détenir la permission demandée, et ne pas avoir fait l'étape.
create or replace function public.peut_valider_etape(p_validation text, p_fait_par uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select p_validation is not null
     and public.has_perm(p_validation)
     and p_fait_par is distinct from auth.uid()
$$;

revoke all on function public.peut_faire_etape(uuid, text) from public, anon;
revoke all on function public.peut_valider_etape(text, uuid) from public, anon;
grant execute on function public.peut_faire_etape(uuid, text), public.peut_valider_etape(text, uuid) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 5. Où en est chaque étape
--    statut : terminee | sans_objet | a_valider | a_faire | bloquee
--    echeance_effective : l'échéance fixée, sinon le délai du modèle
--    compté depuis la fin des prérequis (ou le démarrage du parcours).
--    en_retard : échéance dépassée ; ou, pour une étape à valider,
--    faite depuis plus de 3 jours sans relecture.
-- ─────────────────────────────────────────────────────────────────────

create or replace view public.mission_etapes_etat
with (security_invoker = true) as
with base as (
  select e.*,
         (e.fait_at is not null and (e.validation is null or e.valide_at is not null)) as terminee
  from public.mission_etapes e
),
etat as (
  select b.*,
         pre.manquants,
         pre.finis_at,
         case
           when b.terminee and b.sans_objet then 'sans_objet'
           when b.terminee then 'terminee'
           when b.fait_at is not null then 'a_valider'
           when cardinality(pre.manquants) > 0 then 'bloquee'
           else 'a_faire'
         end as statut
  from base b
  left join lateral (
    select coalesce(array_agg(p.libelle order by p.position) filter (where not p.terminee), '{}') as manquants,
           max(coalesce(p.valide_at, p.fait_at)) as finis_at
    from base p
    where p.mission_id = b.mission_id and p.code = any(b.prerequis)
  ) pre on true
)
select
  e.id, e.mission_id, e.code, e.position, e.phase, e.libelle, e.aide,
  e.responsable_role, r.label as responsable_label,
  e.validation, pv.label as validation_label,
  e.preuve_requise, e.sans_objet_possible, e.prerequis, e.delai_jours, e.echeance,
  e.fait_par, nullif(btrim(coalesce(pf.prenom, '') || ' ' || coalesce(pf.nom, '')), '') as fait_par_nom, e.fait_at,
  e.sans_objet, e.preuve_url, e.note,
  e.valide_par, nullif(btrim(coalesce(pa.prenom, '') || ' ' || coalesce(pa.nom, '')), '') as valide_par_nom, e.valide_at,
  e.refus_motif, e.terminee, e.manquants, e.statut,
  coalesce(e.echeance,
           case when e.delai_jours is not null and e.statut = 'a_faire'
                then (coalesce(e.finis_at, e.created_at) + make_interval(days => e.delai_jours))::date end)
    as echeance_effective,
  coalesce(case
    when e.statut = 'a_faire' then
      coalesce(e.echeance,
               case when e.delai_jours is not null
                    then (coalesce(e.finis_at, e.created_at) + make_interval(days => e.delai_jours))::date end)
      < current_date
    when e.statut = 'a_valider' then e.fait_at < now() - interval '3 days'
  end, false) as en_retard,
  public.peut_faire_etape(e.mission_id, e.responsable_role) as je_peux_faire,
  public.peut_valider_etape(e.validation, e.fait_par) as je_peux_valider
from etat e
left join public.roles r on r.code = e.responsable_role
left join public.permissions pv on pv.code = e.validation
left join public.profiles pf on pf.id = e.fait_par
left join public.profiles pa on pa.id = e.valide_par;

-- Une ligne par mission qui a un parcours : le tableau de bord qualité.
create or replace view public.parcours_missions
with (security_invoker = true) as
select
  m.id as mission_id, m.title, m.client_name, m.status, m.chef_de_projet,
  nullif(btrim(coalesce(c.prenom, '') || ' ' || coalesce(c.nom, '')), '') as chef_nom,
  count(*) as nb_etapes,
  count(*) filter (where e.terminee) as nb_terminees,
  count(*) filter (where e.statut = 'a_valider') as nb_a_valider,
  count(*) filter (where e.en_retard) as nb_en_retard,
  (array_agg(e.libelle order by e.position) filter (where e.statut in ('a_faire', 'a_valider')))[1] as prochaine,
  (array_agg(e.statut order by e.position) filter (where e.statut in ('a_faire', 'a_valider')))[1] as prochaine_statut,
  (array_agg(e.phase order by e.position) filter (where not e.terminee))[1] as phase,
  max(greatest(e.fait_at, e.valide_at)) as derniere_activite
from public.missions m
join public.mission_etapes_etat e on e.mission_id = m.id
left join public.profiles c on c.id = m.chef_de_projet
group by m.id, m.title, m.client_name, m.status, m.chef_de_projet, c.prenom, c.nom;

-- Ce qui attend la personne connectée : les étapes à relire si elle tient
-- la permission (au sens strict : le bureau, qui a tout, n'est pas noyé
-- sous les relectures de la qualité), et celles dont elle est responsable.
create or replace view public.mes_etapes_parcours
with (security_invoker = true) as
select e.*, m.title as mission_titre,
       case when e.statut = 'a_valider' then 'valider' else 'faire' end as action
from public.mission_etapes_etat e
join public.missions m on m.id = e.mission_id
where m.status <> 'archived'
  and (
    (e.statut = 'a_valider'
     and e.fait_par is distinct from auth.uid()
     and exists (select 1 from public.role_permissions rp
                 join public.profiles p on p.role = rp.role_code
                 where p.id = auth.uid() and rp.permission_code = e.validation))
    or (e.statut = 'a_faire'
        and ((e.responsable_role is null and m.chef_de_projet = auth.uid())
             or e.responsable_role = (select p.role from public.profiles p where p.id = auth.uid())))
  );


-- ─────────────────────────────────────────────────────────────────────
-- 6. Démarrer un parcours
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.parcours_instancier(p_mission uuid, p_modele text default 'mission')
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  n int;
begin
  insert into public.mission_etapes
    (mission_id, modele_etape_id, code, position, phase, libelle, aide, responsable_role, validation,
     preuve_requise, sans_objet_possible, prerequis, delai_jours)
  select p_mission, e.id, e.code, e.position, e.phase, e.libelle, e.aide, e.responsable_role, e.validation,
         e.preuve_requise, e.sans_objet_possible, e.prerequis, e.delai_jours
  from public.parcours_modele_etapes e
  join public.parcours_modeles m on m.id = e.modele_id
  where m.code = p_modele
  on conflict (mission_id, code) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.parcours_instancier(uuid, text) from public, anon, authenticated;

create or replace function public.parcours_demarrer(p_mission uuid)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not (public.can_edit_mission(p_mission) or public.has_perm('quality.manage_process')) then
    raise exception 'Seuls le chef de projet, la qualité et le bureau démarrent un parcours' using errcode = '42501';
  end if;
  if exists (select 1 from public.mission_etapes where mission_id = p_mission) then
    raise exception 'Le parcours de cette mission est déjà en place' using errcode = '23505';
  end if;
  return public.parcours_instancier(p_mission);
end;
$$;

grant execute on function public.parcours_demarrer(uuid) to authenticated;

-- Une mission créée en brouillon ou en cours part avec son parcours. Les
-- études archivées (import des anciennes CE) n'en ont pas besoin.
create or replace function public.parcours_a_la_creation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status in ('draft', 'active') then
    perform public.parcours_instancier(new.id);
  end if;
  return new;
end;
$$;

drop trigger if exists parcours_a_la_creation on public.missions;
create trigger parcours_a_la_creation after insert on public.missions
  for each row execute function public.parcours_a_la_creation();


-- ─────────────────────────────────────────────────────────────────────
-- 7. Faire, valider, annuler
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.etape_faire(
  p_etape uuid, p_preuve text default null, p_note text default null, p_sans_objet boolean default false)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.mission_etapes;
  manquants text;
  v_preuve text := nullif(btrim(coalesce(p_preuve, '')), '');
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into e from public.mission_etapes where id = p_etape for update;
  if not found then
    raise exception 'Étape introuvable' using errcode = 'P0002';
  end if;
  if not public.peut_faire_etape(e.mission_id, e.responsable_role) then
    raise exception 'Cette étape revient à son responsable, au chef de projet ou au bureau' using errcode = '42501';
  end if;
  if e.fait_at is not null then
    raise exception 'Étape déjà faite : annulez-la d''abord pour la refaire' using errcode = '22023';
  end if;

  select string_agg('« ' || p.libelle || ' »', ', ' order by p.position) into manquants
  from public.mission_etapes p
  where p.mission_id = e.mission_id and p.code = any(e.prerequis)
    and not (p.fait_at is not null and (p.validation is null or p.valide_at is not null));
  if manquants is not null then
    raise exception 'Étape bloquée : il faut d''abord %', manquants using errcode = '22023';
  end if;

  if p_sans_objet then
    if not e.sans_objet_possible then
      raise exception 'Cette étape ne peut pas être déclarée sans objet' using errcode = '22023';
    end if;
    if v_note is null then
      raise exception 'Dites pourquoi l''étape est sans objet' using errcode = '22023';
    end if;
  elsif e.preuve_requise and (v_preuve is null or v_preuve !~* '^https?://\S+$') then
    raise exception 'Il faut un lien vers le document (https://…)' using errcode = '22023';
  end if;

  update public.mission_etapes
  set fait_par = auth.uid(), fait_at = now(), sans_objet = coalesce(p_sans_objet, false),
      preuve_url = case when p_sans_objet then null else v_preuve end, note = v_note,
      valide_par = null, valide_at = null
  where id = e.id;

  insert into public.mission_etape_evenements (etape_id, mission_id, action, par, preuve_url, note)
  values (e.id, e.mission_id, case when p_sans_objet then 'sans_objet' else 'fait' end, auth.uid(),
          case when p_sans_objet then null else v_preuve end, v_note);
end;
$$;

create or replace function public.etape_valider(p_etape uuid, p_ok boolean, p_motif text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.mission_etapes;
  v_motif text := nullif(btrim(coalesce(p_motif, '')), '');
begin
  select * into e from public.mission_etapes where id = p_etape for update;
  if not found then
    raise exception 'Étape introuvable' using errcode = 'P0002';
  end if;
  if e.validation is null then
    raise exception 'Cette étape ne demande pas de validation' using errcode = '22023';
  end if;
  if e.fait_at is null then
    raise exception 'Rien à valider : l''étape n''est pas encore faite' using errcode = '22023';
  end if;
  if e.valide_at is not null then
    raise exception 'Étape déjà validée' using errcode = '22023';
  end if;
  if e.fait_par = auth.uid() then
    raise exception 'Quelqu''un d''autre que la personne qui l''a faite doit la valider' using errcode = '42501';
  end if;
  if not public.has_perm(e.validation) then
    raise exception 'Il faut la permission « % » pour valider cette étape',
      coalesce((select label from public.permissions where code = e.validation), e.validation)
      using errcode = '42501';
  end if;

  if p_ok then
    update public.mission_etapes
    set valide_par = auth.uid(), valide_at = now(), refus_motif = null
    where id = e.id;
    insert into public.mission_etape_evenements (etape_id, mission_id, action, par, note)
    values (e.id, e.mission_id, 'valide', auth.uid(), v_motif);
  else
    if v_motif is null then
      raise exception 'Dites ce qui doit être corrigé' using errcode = '22023';
    end if;
    -- L'étape revient à faire ; le lien reste, pour corriger le même document.
    update public.mission_etapes
    set fait_par = null, fait_at = null, sans_objet = false, refus_motif = v_motif
    where id = e.id;
    insert into public.mission_etape_evenements (etape_id, mission_id, action, par, note)
    values (e.id, e.mission_id, 'refuse', auth.uid(), v_motif);
  end if;
end;
$$;

create or replace function public.etape_annuler(p_etape uuid, p_motif text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.mission_etapes;
  suivantes text;
begin
  select * into e from public.mission_etapes where id = p_etape for update;
  if not found then
    raise exception 'Étape introuvable' using errcode = 'P0002';
  end if;
  if e.fait_at is null then
    raise exception 'Cette étape n''est pas faite' using errcode = '22023';
  end if;
  -- Avant validation : qui l'a faite, ou le bureau. Après : qui peut valider.
  if not (public.has_perm('missions.edit_all')
          or (e.valide_at is null and e.fait_par = auth.uid())
          or (e.valide_at is not null and e.validation is not null and public.has_perm(e.validation))) then
    raise exception 'Seuls la personne qui l''a faite, la qualité ou le bureau annulent une étape' using errcode = '42501';
  end if;

  select string_agg('« ' || s.libelle || ' »', ', ' order by s.position) into suivantes
  from public.mission_etapes s
  where s.mission_id = e.mission_id and e.code = any(s.prerequis) and s.fait_at is not null;
  if suivantes is not null then
    raise exception 'Des étapes faites en dépendent (%) : annulez-les d''abord', suivantes using errcode = '22023';
  end if;

  update public.mission_etapes
  set fait_par = null, fait_at = null, sans_objet = false, valide_par = null, valide_at = null
  where id = e.id;
  insert into public.mission_etape_evenements (etape_id, mission_id, action, par, note)
  values (e.id, e.mission_id, 'annule', auth.uid(), nullif(btrim(coalesce(p_motif, '')), ''));
end;
$$;

create or replace function public.etape_echeance(p_etape uuid, p_date date)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  e public.mission_etapes;
begin
  select * into e from public.mission_etapes where id = p_etape for update;
  if not found then
    raise exception 'Étape introuvable' using errcode = 'P0002';
  end if;
  if not public.can_edit_mission(e.mission_id) then
    raise exception 'Seuls le chef de projet et le bureau fixent les échéances' using errcode = '42501';
  end if;
  update public.mission_etapes set echeance = p_date where id = e.id;
  insert into public.mission_etape_evenements (etape_id, mission_id, action, par, note)
  values (e.id, e.mission_id, 'echeance', auth.uid(), coalesce(to_char(p_date, 'DD/MM/YYYY'), 'retirée'));
end;
$$;

grant execute on function public.etape_faire(uuid, text, text, boolean),
                          public.etape_valider(uuid, boolean, text),
                          public.etape_annuler(uuid, text),
                          public.etape_echeance(uuid, date)
  to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 8. Modifier le modèle
--    p_etapes : le modèle entier, dans l'ordre. Une étape sans code est
--    nouvelle ; une étape absente est retirée. Les missions en cours
--    gardent leur copie.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.parcours_modele_enregistrer(p_modele text, p_etapes jsonb)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  mid uuid;
  x jsonb;
  i int := 0;
  codes text[] := '{}';
  c text;
  p text;
begin
  if not public.has_perm('quality.manage_process') then
    raise exception 'Seule la qualité modifie le parcours' using errcode = '42501';
  end if;
  select id into mid from public.parcours_modeles where code = p_modele;
  if mid is null then
    raise exception 'Parcours inconnu : %', p_modele using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_etapes) <> 'array' or jsonb_array_length(p_etapes) = 0 then
    raise exception 'Un parcours compte au moins une étape' using errcode = '22023';
  end if;

  -- Les codes manquants sont fabriqués d'avance : les prérequis ne
  -- peuvent viser que des étapes placées avant, donc déjà connues.
  for x in select * from jsonb_array_elements(p_etapes) loop
    i := i + 1;
    c := coalesce(nullif(x->>'code', ''), 'e_' || substr(md5(gen_random_uuid()::text), 1, 8));
    if c = any(codes) then
      raise exception 'Deux étapes ont le même code : %', c using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(x->>'libelle', '')), '') is null then
      raise exception 'L''étape n° % n''a pas de libellé', i using errcode = '22023';
    end if;
    if nullif(btrim(coalesce(x->>'phase', '')), '') is null then
      raise exception 'L''étape « % » n''a pas de phase', x->>'libelle' using errcode = '22023';
    end if;
    for p in select jsonb_array_elements_text(coalesce(x->'prerequis', '[]')) loop
      if not p = any(codes) then
        raise exception 'L''étape « % » dépend d''une étape qui n''est pas placée avant elle', x->>'libelle'
          using errcode = '22023';
      end if;
    end loop;
    codes := codes || c;

    insert into public.parcours_modele_etapes
      (modele_id, code, position, phase, libelle, aide, responsable_role, validation,
       preuve_requise, sans_objet_possible, prerequis, delai_jours)
    values (mid, c, i * 10, btrim(x->>'phase'), btrim(x->>'libelle'), nullif(btrim(coalesce(x->>'aide', '')), ''),
            nullif(x->>'responsable_role', ''), nullif(x->>'validation', ''),
            coalesce((x->>'preuve_requise')::boolean, false), coalesce((x->>'sans_objet_possible')::boolean, false),
            array(select jsonb_array_elements_text(coalesce(x->'prerequis', '[]'))),
            nullif(x->>'delai_jours', '')::int)
    on conflict (modele_id, code) do update set
      position = excluded.position, phase = excluded.phase, libelle = excluded.libelle, aide = excluded.aide,
      responsable_role = excluded.responsable_role, validation = excluded.validation,
      preuve_requise = excluded.preuve_requise, sans_objet_possible = excluded.sans_objet_possible,
      prerequis = excluded.prerequis, delai_jours = excluded.delai_jours;
  end loop;

  delete from public.parcours_modele_etapes where modele_id = mid and not (code = any(codes));
  update public.parcours_modeles set updated_at = now() where id = mid;
  return i;
end;
$$;

grant execute on function public.parcours_modele_enregistrer(text, jsonb) to authenticated;

commit;
