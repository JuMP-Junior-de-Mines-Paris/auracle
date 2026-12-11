-- supabase/migrations/025_services.sql
-- Annuaire des services et des accès — première brique de la passation.
--
-- Chaque poste du bureau tient des accès : la banque, impots.gouv, la carte
-- bancaire, le compte Instagram, le nom de domaine… Aujourd'hui, personne ne
-- sait vraiment qui détient quoi, et chaque passation en oublie la moitié.
--
-- Ce registre dit QUOI existe, QUI y a accès et COMMENT on le transmet. Il
-- ne contient AUCUN secret : les mots de passe vont dans le coffre Bitwarden
-- de la JuMP (une collection par poste), le registre n'en garde que
-- l'emplacement. Une appli web n'est pas un coffre-fort : un seul compte
-- compromis ne doit pas ouvrir la banque.
--
-- Qui fait quoi :
--   lire     le bureau et le bureau étendu (transparence entre responsables),
--            le titulaire du poste, et toute personne qui détient l'accès ;
--   gérer    le titulaire du poste pour les services de SON poste — c'est le
--            trésorier qui sait ce que la trésorerie utilise — et quiconque
--            a services.manage (le bureau via admin.full, le respo info).

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Permission
-- ─────────────────────────────────────────────────────────────────────

insert into public.permissions (code, label, category) values
  ('services.manage', 'Gérer tous les services et leurs accès', 'Organisation')
on conflict (code) do update set label = excluded.label, category = excluded.category;

-- Le respo info administre les outils ; le bureau l'a déjà via admin.full.
insert into public.role_permissions (role_code, permission_code) values
  ('respo_info', 'services.manage')
on conflict do nothing;


-- ─────────────────────────────────────────────────────────────────────
-- 2. Le registre
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.services (
  id             uuid        primary key default gen_random_uuid(),
  name           text        not null check (btrim(name) <> ''),
  url            text,
  categorie      text        not null default 'outils'
                 check (categorie in ('banque', 'administration', 'comptabilite', 'communication', 'outils', 'materiel', 'autre')),
  -- Le poste qui en répond. Null : service transverse, géré par services.manage.
  role_code      text        references public.roles(code) on update cascade on delete set null,
  -- Comment l'accès se transmet — c'est ce qui fera la checklist de passation.
  --   nominatif  chacun son compte : inviter l'entrant, retirer le sortant
  --   partage    un identifiant commun : changer le mot de passe dans le coffre
  --   physique   un objet : carte, chéquier, clé — remis en main propre
  acces          text        not null default 'nominatif'
                 check (acces in ('nominatif', 'partage', 'physique')),
  -- OÙ est le secret, jamais le secret : « Bitwarden › Trésorerie › impots.gouv ».
  coffre         text,
  -- Où arrive la double authentification. Le piège classique : les SMS de
  -- la banque partent sur le téléphone perso de l'ancien trésorier.
  double_auth    text,
  procedure      text,                  -- comment donner et retirer l'accès
  identifiant    text,                  -- l'identifiant de connexion, s'il n'est pas secret
  cout_annuel    numeric(10, 2) check (cout_annuel is null or cout_annuel >= 0),
  renouvellement date,                  -- prochaine échéance (abonnement, carte, domaine)
  notes          text,
  archived       boolean     not null default false,
  created_by     uuid        references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz,
  updated_by     uuid        references public.profiles(id) on delete set null
);

create index if not exists services_role_idx on public.services (role_code) where not archived;

drop trigger if exists touch_updated on public.services;
create trigger touch_updated before update on public.services
  for each row execute function public.touch_updated();


-- Qui détient l'accès aujourd'hui. Un membre de l'Oracle, ou quelqu'un
-- d'extérieur (expert-comptable, ancien dont le compte a disparu) : on
-- veut justement voir ces accès-là.
create table if not exists public.service_access (
  id                uuid        primary key default gen_random_uuid(),
  service_id        uuid        not null references public.services(id) on delete cascade,
  profile_id        uuid        references public.profiles(id) on delete cascade,
  titulaire_externe text,
  niveau            text        not null default 'utilisateur'
                    check (niveau in ('admin', 'utilisateur', 'lecture')),
  depuis            date        not null default current_date,
  note              text,
  granted_by        uuid        references public.profiles(id) on delete set null default auth.uid(),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz,
  updated_by        uuid        references public.profiles(id) on delete set null,
  check (profile_id is not null or btrim(coalesce(titulaire_externe, '')) <> '')
);

create unique index if not exists service_access_membre_uniq
  on public.service_access (service_id, profile_id) where profile_id is not null;
create index if not exists service_access_profile_idx on public.service_access (profile_id);

drop trigger if exists touch_updated on public.service_access;
create trigger touch_updated before update on public.service_access
  for each row execute function public.touch_updated();


-- Journal des accès : qui a donné ou retiré quoi, à qui, quand. Tenu par
-- trigger, donc ni oubliable ni falsifiable depuis l'interface. C'est ce
-- qui permettra de vérifier, après une passation, que l'ancien n'a plus rien.
create table if not exists public.service_access_events (
  id                bigint      generated always as identity primary key,
  service_id        uuid        not null references public.services(id) on delete cascade,
  action            text        not null check (action in ('ajout', 'retrait', 'niveau')),
  profile_id        uuid        references public.profiles(id) on delete set null,
  titulaire_externe text,
  niveau            text,
  actor             uuid        references public.profiles(id) on delete set null,
  occurred_at       timestamptz not null default now()
);

create index if not exists service_access_events_idx on public.service_access_events (service_id, occurred_at desc);

create or replace function public.log_service_access()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.service_access_events (service_id, action, profile_id, titulaire_externe, niveau, actor)
    values (new.service_id, 'ajout', new.profile_id, new.titulaire_externe, new.niveau, auth.uid());
  elsif tg_op = 'DELETE' then
    -- Service supprimé : la cascade emporte aussi son journal, inutile d'écrire.
    if exists (select 1 from public.services where id = old.service_id) then
      insert into public.service_access_events (service_id, action, profile_id, titulaire_externe, niveau, actor)
      values (old.service_id, 'retrait', old.profile_id, old.titulaire_externe, old.niveau, auth.uid());
    end if;
  elsif new.niveau is distinct from old.niveau then
    insert into public.service_access_events (service_id, action, profile_id, titulaire_externe, niveau, actor)
    values (new.service_id, 'niveau', new.profile_id, new.titulaire_externe, new.niveau, auth.uid());
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists log_service_access on public.service_access;
create trigger log_service_access after insert or update or delete on public.service_access
  for each row execute function public.log_service_access();


-- ─────────────────────────────────────────────────────────────────────
-- 3. Droits
--    Les policies des services lisent les colonnes de la ligne plutôt que
--    de relire la table : une fonction STABLE ne voit pas la ligne qu'un
--    INSERT … RETURNING vient d'écrire (cf. 023).
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.est_du_bureau()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles p
    join public.roles r on r.code = p.role
    where p.id = auth.uid() and r.groupe in ('bureau', 'bureau_etendu')
  );
$$;

create or replace function public.detient_service(s_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.service_access a
    where a.service_id = s_id and a.profile_id = auth.uid()
  );
$$;

create or replace function public.peut_gerer_service(s_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.services s
    where s.id = s_id and s.role_code is not null and s.role_code = public.current_user_role()
  ) or public.has_perm('services.manage');
$$;

create or replace function public.peut_lire_service(s_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.est_du_bureau()
      or public.detient_service(s_id)
      or public.peut_gerer_service(s_id);
$$;

revoke all on function public.est_du_bureau(), public.detient_service(uuid),
                       public.peut_gerer_service(uuid), public.peut_lire_service(uuid)
  from public, anon;
grant execute on function public.est_du_bureau(), public.detient_service(uuid),
                          public.peut_gerer_service(uuid), public.peut_lire_service(uuid)
  to authenticated;

alter table public.services              enable row level security;
alter table public.service_access        enable row level security;
alter table public.service_access_events enable row level security;

drop policy if exists "services: select" on public.services;
drop policy if exists "services: insert" on public.services;
drop policy if exists "services: update" on public.services;
drop policy if exists "services: delete" on public.services;

create policy "services: select" on public.services
  for select to authenticated
  using (
    public.est_du_bureau()
    or (role_code is not null and role_code = public.current_user_role())
    or public.has_perm('services.manage')
    or public.detient_service(id)
  );

-- Le titulaire d'un poste ne crée, ne modifie et ne déplace que des
-- services de son poste : il ne peut pas en verser un au poste d'un autre.
create policy "services: insert" on public.services
  for insert to authenticated
  with check (
    auth.uid() = created_by
    and ((role_code is not null and role_code = public.current_user_role()) or public.has_perm('services.manage'))
  );

create policy "services: update" on public.services
  for update to authenticated
  using      ((role_code is not null and role_code = public.current_user_role()) or public.has_perm('services.manage'))
  with check ((role_code is not null and role_code = public.current_user_role()) or public.has_perm('services.manage'));

create policy "services: delete" on public.services
  for delete to authenticated
  using ((role_code is not null and role_code = public.current_user_role()) or public.has_perm('services.manage'));

drop policy if exists "service_access: select" on public.service_access;
drop policy if exists "service_access: insert" on public.service_access;
drop policy if exists "service_access: update" on public.service_access;
drop policy if exists "service_access: delete" on public.service_access;

create policy "service_access: select" on public.service_access
  for select to authenticated
  using (profile_id = auth.uid() or public.peut_lire_service(service_id));

create policy "service_access: insert" on public.service_access
  for insert to authenticated with check (public.peut_gerer_service(service_id));

create policy "service_access: update" on public.service_access
  for update to authenticated
  using (public.peut_gerer_service(service_id)) with check (public.peut_gerer_service(service_id));

create policy "service_access: delete" on public.service_access
  for delete to authenticated using (public.peut_gerer_service(service_id));

drop policy if exists "service_access_events: select" on public.service_access_events;
create policy "service_access_events: select" on public.service_access_events
  for select to authenticated using (public.peut_lire_service(service_id));
-- Aucune policy d'écriture : seul le trigger (security definer) écrit.

commit;
