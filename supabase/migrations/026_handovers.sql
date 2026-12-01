-- supabase/migrations/026_handovers.sql
-- Passation guidée : la checklist qui transmet les accès d'un poste.
--
-- Le bureau (ou le titulaire sortant) désigne l'entrant d'un poste. Une
-- checklist est tirée du registre des services (025) : pour chaque service,
-- quoi faire selon la façon dont l'accès se transmet — inviter, retirer,
-- changer le mot de passe, remettre la carte, basculer la double
-- authentification.
--
-- Chaque ligne se valide À DEUX : le sortant coche « fait », l'entrant
-- confirme que ça marche de son côté. C'est ce qui évite le « je croyais te
-- l'avoir donné ». Le sortant ne peut jamais confirmer à la place de
-- l'entrant, même s'il détient tous les droits : sinon la double
-- validation ne vaudrait rien.
--
-- Une confirmation met le registre à jour d'elle-même : l'entrant devient
-- titulaire du service, le sortant en est retiré. Le registre reste vrai
-- sans que personne n'ait à le ressaisir.
--
-- Toutes les écritures passent par des fonctions : les règles ci-dessus
-- portent sur QUI coche QUELLE colonne, ce qu'une policy RLS exprime mal.

begin;

create table if not exists public.handovers (
  id                 uuid        primary key default gen_random_uuid(),
  role_code          text        not null references public.roles(code) on update cascade,
  sortant_id         uuid        references public.profiles(id) on delete set null,
  entrant_id         uuid        not null references public.profiles(id) on delete cascade,
  date_prise_fonction date,
  statut             text        not null default 'en_cours'
                     check (statut in ('en_cours', 'terminee', 'annulee')),
  guide_url          text,                 -- page de passation (carnet, OneDrive…)
  created_by         uuid        references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  cloturee_at        timestamptz,
  cloturee_by        uuid        references public.profiles(id) on delete set null,
  check (sortant_id is distinct from entrant_id)
);

-- Une seule passation en cours par poste.
create unique index if not exists handovers_un_en_cours
  on public.handovers (role_code) where statut = 'en_cours';
create index if not exists handovers_personnes_idx on public.handovers (entrant_id, sortant_id) where statut = 'en_cours';

create table if not exists public.handover_items (
  id           uuid        primary key default gen_random_uuid(),
  handover_id  uuid        not null references public.handovers(id) on delete cascade,
  service_id   uuid        references public.services(id) on delete set null,
  --   donner          l'entrant reçoit l'accès          → il devient titulaire
  --   retirer         le sortant perd l'accès           → il n'est plus titulaire
  --   changer_secret  mot de passe partagé changé        → le sortant n'est plus titulaire
  --   remettre        objet physique remis en main propre → passe du sortant à l'entrant
  --   double_auth     codes basculés sur l'entrant
  --   libre           tout le reste
  kind         text        not null check (kind in ('donner', 'retirer', 'changer_secret', 'remettre', 'double_auth', 'libre')),
  label        text        not null check (btrim(label) <> ''),
  detail       text,
  position     int         not null default 0,
  fait_par     uuid        references public.profiles(id) on delete set null,
  fait_at      timestamptz,
  confirme_par uuid        references public.profiles(id) on delete set null,
  confirme_at  timestamptz,
  sans_objet   boolean     not null default false,
  note         text,
  created_at   timestamptz not null default now()
);

create index if not exists handover_items_idx on public.handover_items (handover_id, position);


-- ─────────────────────────────────────────────────────────────────────
-- Droits
-- ─────────────────────────────────────────────────────────────────────

-- Piloter : lancer, cocher « fait », marquer sans objet, clôturer.
-- Le sortant, le titulaire actuel du poste, et services.manage.
create or replace function public.pilote_passation(h public.handovers)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select h.sortant_id = auth.uid()
      or h.role_code = public.current_user_role()
      or public.has_perm('services.manage');
$$;

create or replace function public.peut_lire_passation(h_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.handovers h
    where h.id = h_id
      and (h.entrant_id = auth.uid() or public.est_du_bureau() or public.pilote_passation(h))
  );
$$;

revoke all on function public.pilote_passation(public.handovers), public.peut_lire_passation(uuid) from public, anon;
grant execute on function public.pilote_passation(public.handovers), public.peut_lire_passation(uuid) to authenticated;

alter table public.handovers      enable row level security;
alter table public.handover_items enable row level security;

drop policy if exists "handovers: select" on public.handovers;
create policy "handovers: select" on public.handovers
  for select to authenticated
  using (entrant_id = auth.uid() or sortant_id = auth.uid() or public.est_du_bureau()
         or role_code = public.current_user_role() or public.has_perm('services.manage'));

drop policy if exists "handover_items: select" on public.handover_items;
create policy "handover_items: select" on public.handover_items
  for select to authenticated using (public.peut_lire_passation(handover_id));

-- Pas de policy d'écriture : tout passe par les fonctions ci-dessous.


-- ─────────────────────────────────────────────────────────────────────
-- Fonctions
-- ─────────────────────────────────────────────────────────────────────

-- Les lignes de checklist viennent du client (calculées depuis le
-- registre), mais une ligne ne peut viser qu'un service DU POSTE : sinon
-- une checklist fabriquée à la main ferait donner l'accès à n'importe quoi.
create or replace function public.inserer_items_passation(h public.handovers, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare depart int;
begin
  if jsonb_typeof(p_items) <> 'array' then
    raise exception 'Checklist invalide' using errcode = '22023';
  end if;

  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where nullif(i->>'service_id', '') is not null
      and not exists (select 1 from public.services s
                      where s.id = (i->>'service_id')::uuid and s.role_code = h.role_code)
  ) then
    raise exception 'Un élément de la checklist vise un service qui n''est pas de ce poste' using errcode = '42501';
  end if;

  select coalesce(max(position), 0) into depart from public.handover_items where handover_id = h.id;

  insert into public.handover_items (handover_id, service_id, kind, label, detail, position)
  select h.id,
         nullif(i->>'service_id', '')::uuid,
         i->>'kind',
         i->>'label',
         nullif(i->>'detail', ''),
         depart + o::int
  from jsonb_array_elements(p_items) with ordinality as t(i, o);
end;
$$;

revoke all on function public.inserer_items_passation(public.handovers, jsonb) from public, anon, authenticated;

create or replace function public.start_handover(
  p_role text, p_entrant uuid, p_sortant uuid, p_date date, p_items jsonb, p_guide text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare h public.handovers;
begin
  if not (p_role = public.current_user_role() or public.has_perm('services.manage')) then
    raise exception 'Seuls le titulaire du poste et le bureau lancent une passation' using errcode = '42501';
  end if;
  if p_entrant is null then
    raise exception 'Il faut désigner l''entrant' using errcode = '22023';
  end if;
  if exists (select 1 from public.handovers where role_code = p_role and statut = 'en_cours') then
    raise exception 'Une passation est déjà en cours pour ce poste' using errcode = '23505';
  end if;

  insert into public.handovers (role_code, sortant_id, entrant_id, date_prise_fonction, guide_url, created_by)
  values (p_role, p_sortant, p_entrant, p_date, nullif(btrim(coalesce(p_guide, '')), ''), auth.uid())
  returning * into h;

  perform public.inserer_items_passation(h, p_items);
  return h.id;
end;
$$;

-- Services ajoutés au registre après le lancement.
create or replace function public.add_handover_items(p_handover uuid, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare h public.handovers;
begin
  select * into h from public.handovers where id = p_handover;
  if h.id is null or not public.pilote_passation(h) then
    raise exception 'Vous ne pilotez pas cette passation' using errcode = '42501';
  end if;
  if h.statut <> 'en_cours' then
    raise exception 'Cette passation est close' using errcode = '22023';
  end if;
  perform public.inserer_items_passation(h, p_items);
end;
$$;

-- Cocher ou décocher une case.
--   p_champ  'fait'        le sortant, ou qui pilote
--            'confirme'    l'entrant, ou services.manage — jamais le sortant
--            'sans_objet'  qui pilote (avec une note de préférence)
create or replace function public.set_handover_item(p_item uuid, p_champ text, p_valeur boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  it public.handover_items;
  h  public.handovers;
  niv text;
begin
  select * into it from public.handover_items where id = p_item;
  select * into h from public.handovers where id = it.handover_id;
  if it.id is null or h.id is null then
    raise exception 'Élément introuvable' using errcode = 'P0002';
  end if;
  if h.statut <> 'en_cours' then
    raise exception 'Cette passation est close' using errcode = '22023';
  end if;

  if p_champ = 'fait' then
    if not public.pilote_passation(h) then
      raise exception 'Seuls le sortant et le bureau cochent « fait »' using errcode = '42501';
    end if;
    update public.handover_items
       set fait_par = case when p_valeur then auth.uid() end,
           fait_at  = case when p_valeur then now() end
     where id = p_item;

  elsif p_champ = 'sans_objet' then
    if not public.pilote_passation(h) then
      raise exception 'Seuls le sortant et le bureau peuvent écarter un élément' using errcode = '42501';
    end if;
    update public.handover_items
       set sans_objet = p_valeur,
           note = case when p_note is not null then nullif(btrim(p_note), '') else note end
     where id = p_item;

  elsif p_champ = 'confirme' then
    if auth.uid() is distinct from h.entrant_id
       and (auth.uid() = h.sortant_id or not public.has_perm('services.manage')) then
      raise exception 'C''est à l''entrant de confirmer que l''accès fonctionne' using errcode = '42501';
    end if;

    update public.handover_items
       set confirme_par = case when p_valeur then auth.uid() end,
           confirme_at  = case when p_valeur then now() end
     where id = p_item;

    -- Première confirmation : le registre suit. Décocher ensuite ne défait
    -- pas le registre — on le corrige à la main dans la fiche du service.
    if p_valeur and it.confirme_at is null and it.service_id is not null then
      select niveau into niv from public.service_access
       where service_id = it.service_id and profile_id = h.sortant_id;

      if it.kind in ('donner', 'remettre') then
        insert into public.service_access (service_id, profile_id, niveau, granted_by)
        values (it.service_id, h.entrant_id, coalesce(niv, 'utilisateur'), auth.uid())
        on conflict (service_id, profile_id) where profile_id is not null do nothing;
      end if;

      if it.kind in ('retirer', 'changer_secret', 'remettre') and h.sortant_id is not null then
        delete from public.service_access
         where service_id = it.service_id and profile_id = h.sortant_id;
      end if;
    end if;

  else
    raise exception 'Champ inconnu : %', p_champ using errcode = '22023';
  end if;
end;
$$;

-- Clore (terminée) ou abandonner (annulée).
create or replace function public.set_handover_status(p_handover uuid, p_statut text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  h public.handovers;
  restants int;
begin
  select * into h from public.handovers where id = p_handover;
  if h.id is null or not public.pilote_passation(h) then
    raise exception 'Vous ne pilotez pas cette passation' using errcode = '42501';
  end if;
  if h.statut <> 'en_cours' then
    raise exception 'Cette passation est déjà close' using errcode = '22023';
  end if;
  if p_statut not in ('terminee', 'annulee') then
    raise exception 'Statut inconnu : %', p_statut using errcode = '22023';
  end if;

  if p_statut = 'terminee' then
    select count(*) into restants from public.handover_items
     where handover_id = h.id and not sans_objet and confirme_at is null;
    if restants > 0 then
      raise exception 'Il reste % élément(s) à confirmer par l''entrant', restants using errcode = '22023';
    end if;
  end if;

  update public.handovers
     set statut = p_statut, cloturee_at = now(), cloturee_by = auth.uid()
   where id = h.id;
end;
$$;

revoke all on function public.start_handover(text, uuid, uuid, date, jsonb, text),
                       public.add_handover_items(uuid, jsonb),
                       public.set_handover_item(uuid, text, boolean, text),
                       public.set_handover_status(uuid, text)
  from public, anon;
grant execute on function public.start_handover(text, uuid, uuid, date, jsonb, text),
                          public.add_handover_items(uuid, jsonb),
                          public.set_handover_item(uuid, text, boolean, text),
                          public.set_handover_status(uuid, text)
  to authenticated;

commit;
