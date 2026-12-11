-- ═══════════════════════════════════════════════════════════════════
--  JuMP Oracle — bloc 1/2 : socle de permissions et nouveaux modules
--  Généré par supabase/bundle.py — ne pas éditer à la main.
--
--  À coller dans le SQL Editor Supabase et exécuter d'un bloc.
--  Chaque migration garde sa propre transaction : si l'une échoue, les
--  précédentes restent acquises et le message dit laquelle reprendre.
--
--  Contient : 007, 008, 009, 010, 011, 013, 014, 015, 016, 017, 018, 019, 020, 021, 022, 023, 022, 023, 024, 025, 026, 027, 028, 029, 030, 031, 032, 033
--
--  APRÈS : attribuer les vrais rôles depuis /admin, puis nettoyer
--  /annuaire/doublons, puis exécuter le bloc 2.
-- ═══════════════════════════════════════════════════════════════════


-- ───────────────────────────────────────────────────────────────
--  007_security_hotfix.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/007_security_hotfix.sql
-- Phase 0 de l'audit — colmatage des deux failles critiques.
--
--   F-01  Tout membre pouvait se promouvoir admin : la policy "profiles: own update"
--         autorisait l'écriture de sa propre ligne sans WITH CHECK ni restriction de
--         colonne, donc `role` incluse.
--   F-02  Toute liste de prospection était lisible, modifiable et supprimable par
--         n'importe quel membre : "lists: auth all" ne testait que l'authentification.
--
-- À exécuter dans le SQL Editor Supabase. Idempotent : réexécutable sans effet de bord.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Helpers de rôle
--    security definer : la fonction lit profiles en contournant la RLS, ce qui
--    évite la récursion infinie quand une policy de profiles l'appelle.
--    search_path figé : sans ça, un search_path hostile détourne la résolution
--    des noms à l'intérieur d'une fonction security definer.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.is_admin(uid uuid default auth.uid())
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  -- role::text et non role = 'admin' : sur cette base l'énumération a été
  -- étendue avec des libellés français et ne contient PLUS 'admin', si bien
  -- que la comparaison directe échoue au typage (22P02) avant même de lire
  -- une ligne. Le cast compare des chaînes et fonctionne quelles que soient
  -- les valeurs de l'enum.
  --
  -- Conséquence assumée : entre 007 et 008, plus personne n'est admin, donc
  -- personne ne bénéficie de l'exception. C'est sans danger — 007 sert à
  -- FERMER deux trous, pas à ouvrir des droits — et 008, qui suit
  -- immédiatement, redéfinit cette fonction sur la vraie matrice.
  select exists (
    select 1 from public.profiles
    where id = uid and role::text = 'admin'
  );
$$;

revoke all     on function public.is_admin(uuid) from public, anon;
grant  execute on function public.is_admin(uuid) to authenticated;

create or replace function public.current_user_role()
returns user_role
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select role from public.profiles where id = auth.uid();
$$;

revoke all     on function public.current_user_role() from public, anon;
grant  execute on function public.current_user_role() to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 2. F-01 — Verrouiller profiles.role
--    Trois verrous superposés, chacun suffisant seul :
--      a. la policy retrouve un WITH CHECK ;
--      b. le privilège UPDATE est restreint aux colonnes d'identité ;
--      c. un trigger refuse tout changement de rôle hors admin, quel que
--         soit le chemin emprunté.
-- ─────────────────────────────────────────────────────────────────────

-- (a)
drop policy if exists "profiles: own update" on public.profiles;

create policy "profiles: own update"
  on public.profiles for update to authenticated
  using      (auth.uid() = id or public.is_admin())
  with check (auth.uid() = id or public.is_admin());

-- (b) privilèges au niveau colonne : `role` sort du périmètre écrivable
revoke update on public.profiles from authenticated;
grant  update (prenom, nom, email) on public.profiles to authenticated;

-- (c) garde-fou définitif. Volontairement security invoker : is_admin() gère
--     déjà le contournement de RLS, inutile d'élargir la surface.
--     Le service_role est laissé passer, sinon la console d'admin (phase 02)
--     et les scripts backend ne pourraient plus rien écrire.
create or replace function public.guard_profile_role()
returns trigger
language plpgsql
as $$
begin
  if new.role is distinct from old.role
     -- auth.uid() nul = accès SQL direct (SQL Editor, psql, migration). Ce
     -- contexte est déjà privilégié ; garder le verrou n'y protège de rien
     -- et bloquerait les migrations de données qui touchent à `role`.
     and auth.uid() is not null
     and coalesce(auth.role(), '') <> 'service_role'
     and not public.is_admin()
  then
    raise exception 'Seul un administrateur peut modifier le rôle d''un membre'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_role on public.profiles;
create trigger guard_profile_role
  before update on public.profiles
  for each row execute function public.guard_profile_role();

-- Le point (b) ferme aussi la porte aux admins via PostgREST : le changement de
-- rôle passe désormais exclusivement par cette RPC, qui trace l'intention.
create or replace function public.set_member_role(target_id uuid, new_role user_role)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'Réservé aux administrateurs'
      using errcode = '42501';
  end if;

  -- Empêche le dernier admin de se verrouiller dehors. Pour passer la main :
  -- promouvoir son successeur d'abord, se faire rétrograder par lui ensuite.
  if target_id = auth.uid() and new_role <> 'admin' then
    raise exception 'Un administrateur ne peut pas se retirer ses propres droits'
      using errcode = '42501';
  end if;

  update public.profiles set role = new_role where id = target_id;

  if not found then
    raise exception 'Membre introuvable' using errcode = 'P0002';
  end if;
end;
$$;

revoke all     on function public.set_member_role(uuid, user_role) from public, anon;
grant  execute on function public.set_member_role(uuid, user_role) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 3. F-02 — Cloisonner les listes de prospection
--    Sémantique retenue :
--      · propriétaire  → tout, y compris renommer et supprimer
--      · destinataire  → lire la liste, ajouter et retirer des contacts
--      · admin         → tout
--    Le partage devient donc collaboratif sur le contenu, mais la liste
--    elle-même reste sous la main de son créateur.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.can_read_list(lid uuid)
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.prospecting_lists l
    where l.id = lid
      and (
        l.created_by = auth.uid()
        or exists (
          select 1 from public.list_shares s
          where s.list_id = l.id and s.shared_with = auth.uid()
        )
      )
  ) or public.is_admin();
$$;

revoke all     on function public.can_read_list(uuid) from public, anon;
grant  execute on function public.can_read_list(uuid) to authenticated;

-- 3a. prospecting_lists : une policy par verbe, au lieu du FOR ALL fourre-tout
drop policy if exists "lists: auth all" on public.prospecting_lists;

create policy "lists: select own, shared or admin"
  on public.prospecting_lists for select to authenticated
  using (
    created_by = auth.uid()
    or exists (
      select 1 from public.list_shares s
      where s.list_id = prospecting_lists.id and s.shared_with = auth.uid()
    )
    or public.is_admin()
  );

create policy "lists: insert own"
  on public.prospecting_lists for insert to authenticated
  with check (created_by = auth.uid());

create policy "lists: update owner or admin"
  on public.prospecting_lists for update to authenticated
  using      (created_by = auth.uid() or public.is_admin())
  with check (created_by = auth.uid() or public.is_admin());

create policy "lists: delete owner or admin"
  on public.prospecting_lists for delete to authenticated
  using (created_by = auth.uid() or public.is_admin());

-- 3b. la jonction suit les droits de la liste parente
drop policy if exists "list_contacts: auth all" on public.prospecting_list_contacts;

create policy "list_contacts: select via list"
  on public.prospecting_list_contacts for select to authenticated
  using (public.can_read_list(list_id));

create policy "list_contacts: insert via list"
  on public.prospecting_list_contacts for insert to authenticated
  with check (public.can_read_list(list_id));

create policy "list_contacts: delete via list"
  on public.prospecting_list_contacts for delete to authenticated
  using (public.can_read_list(list_id));

-- 3c. les partages : le propriétaire gère les siens, l'admin voit et défait tout
drop policy if exists "list_shares: owner manage" on public.list_shares;

create policy "list_shares: owner manage"
  on public.list_shares for all to authenticated
  using (shared_by = auth.uid() or public.is_admin())
  with check (
    public.is_admin()
    or (
      shared_by = auth.uid()
      and exists (
        select 1 from public.prospecting_lists l
        where l.id = list_shares.list_id and l.created_by = auth.uid()
      )
    )
  );

commit;


-- ─────────────────────────────────────────────────────────────────────
-- Vérification — à passer connecté comme un membre NON admin.
-- Les trois requêtes doivent échouer ou ne rien renvoyer.
-- ─────────────────────────────────────────────────────────────────────
--
--   -- 1. escalade de privilège : doit lever 42501
--   update profiles set role = 'admin' where id = auth.uid();
--
--   -- 2. liste d'autrui : doit renvoyer 0 ligne
--   select count(*) from prospecting_lists where created_by <> auth.uid();
--
--   -- 3. suppression de la liste d'autrui : doit renvoyer 0 ligne supprimée
--   delete from prospecting_lists where created_by <> auth.uid() returning id;
--
--   -- 4. contrôle positif : renommer sa propre liste doit fonctionner
--   update prospecting_lists set name = name where created_by = auth.uid();

do $$ begin raise notice '  ✓ 007_security_hotfix.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  008_rbac_roles.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/008_rbac_roles.sql
-- Phase 1 de l'audit — socle de permissions.
--
-- Remplace l'énumération figée (admin / project_manager / consultant) par les
-- neuf rôles réels du bureau, et surtout : découple le rôle de la permission.
--
--   roles             la place dans le bureau, ce qui s'affiche sur la fiche membre
--   permissions       le catalogue de ce qu'on peut faire, un code par action
--   role_permissions  la correspondance — c'est de la DONNÉE, pas du code
--
-- Pourquoi une table et non un enum : le bureau tourne tous les ans, un rôle
-- peut apparaître, et les droits se rediscutent. Avec neuf rôles écrits en dur
-- dans une vingtaine de policies, chaque ajustement redevient une migration.
-- Ici, la matrice se modifie depuis la console d'admin, sans toucher au SQL.
--
-- Prérequis : 007_security_hotfix.sql appliquée.
-- À exécuter dans le SQL Editor Supabase.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Catalogue des rôles
-- ─────────────────────────────────────────────────────────────────────

-- `groupe` reflète l'organisation réelle de la JuMP :
--   bureau         président, vice-président, secrétaire, trésorier — tous les droits
--   bureau_etendu  les vice et les respos — des droits ciblés sur leur domaine
--   membre         le reste, dont les chefs de projet
-- Le groupe sert à l'affichage et à la lecture de la matrice ; il ne confère
-- aucun droit par lui-même. Tout passe par role_permissions, sans exception.
create table if not exists public.roles (
  code   text primary key,
  label  text not null,
  groupe text not null default 'membre'
         check (groupe in ('bureau', 'bureau_etendu', 'membre')),
  rank   int  not null default 100   -- ordre d'affichage, hiérarchie du bureau
);

alter table public.roles add column if not exists groupe text not null default 'membre';

insert into public.roles (code, label, groupe, rank) values
  ('president',          'Président·e',                          'bureau',        10),
  ('vice_president',     'Vice-président·e',                     'bureau',        20),
  ('secretaire_general', 'Secrétaire général·e',                 'bureau',        30),
  ('tresorier',          'Trésorier·ère',                        'bureau',        40),
  ('vice_tresorier',     'Vice-trésorier·ère',                   'bureau_etendu', 50),
  ('respo_dev_co',       'Responsable développement commercial', 'bureau_etendu', 60),
  ('respo_qualite',      'Responsable qualité',                  'bureau_etendu', 70),
  ('respo_com',          'Responsable communication',            'bureau_etendu', 75),
  ('respo_info',         'Responsable informatique',             'bureau_etendu', 80),
  ('chef_de_projet',     'Chef·fe de projet',                    'membre',        90)
on conflict (code) do update
  set label = excluded.label, groupe = excluded.groupe, rank = excluded.rank;

-- respo_com ne figurait pas dans la liste donnée à l'oral, mais la base en
-- contient un : l'inspection de profiles a relevé onze libellés distincts,
-- dont « Respo Com ». Placé au bureau étendu comme les autres responsables ;
-- à déplacer depuis la console si ce n'est pas la bonne lecture.


-- ─────────────────────────────────────────────────────────────────────
-- 2. Catalogue des permissions
--    Un code par action transverse. Ce qui relève de la propriété
--    (éditer SA mission, SA liste) reste géré par appartenance, pas ici.
--    'admin.full' est un joker : il vaut toutes les permissions.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.permissions (
  code     text primary key,
  label    text not null,
  category text not null
);

insert into public.permissions (code, label, category) values
  ('admin.full',              'Tous les droits',                        'Système'),
  ('permissions.manage',      'Modifier la matrice des permissions',    'Système'),
  ('audit.read',              'Consulter le journal d''activité',       'Système'),

  ('members.create',          'Créer un compte membre',                 'Membres'),
  ('members.set_role',        'Changer le rôle d''un membre',           'Membres'),
  ('members.reset_password',  'Réinitialiser un mot de passe',          'Membres'),
  ('members.deactivate',      'Désactiver un membre',                   'Membres'),

  ('contacts.write',          'Créer et modifier un contact',           'Annuaire'),
  ('contacts.delete',         'Supprimer un contact',                   'Annuaire'),
  ('contacts.import',         'Importer un fichier CSV',                'Annuaire'),
  ('contacts.merge',          'Fusionner des doublons',                 'Annuaire'),
  ('contacts.assign_others',  'Réattribuer un contact pris par un autre','Annuaire'),
  ('lists.manage_all',        'Gérer toutes les listes de prospection', 'Annuaire'),

  ('missions.create',         'Créer une mission',                      'Missions'),
  ('missions.edit_all',       'Modifier toutes les missions',           'Missions'),
  ('missions.delete',         'Supprimer une mission',                  'Missions'),
  ('missions.budget_read',    'Voir les budgets',                       'Missions'),
  ('missions.budget_write',   'Modifier les budgets',                   'Missions'),

  ('quality.review',          'Valider la qualité d''une mission',      'Qualité'),
  ('ce.write',                'Rédiger une convention d''étude',        'Qualité'),
  ('ce.finalize',             'Passer une convention en définitif',     'Qualité')
on conflict (code) do update set label = excluded.label, category = excluded.category;


-- ─────────────────────────────────────────────────────────────────────
-- 3. Correspondance rôle → permissions
--    Valeurs de départ, à ajuster depuis la console d'admin. Rien ici
--    n'est gravé : c'est le point de la table.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.role_permissions (
  role_code       text not null references public.roles(code)       on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  primary key (role_code, permission_code)
);

-- ── Bureau : tous les droits, par le joker ────────────────────────────
insert into public.role_permissions (role_code, permission_code)
select code, 'admin.full' from public.roles where groupe = 'bureau'
on conflict do nothing;

-- ── Bureau étendu : des droits ciblés sur leur domaine ────────────────
insert into public.role_permissions (role_code, permission_code) values
  -- Vice-trésorier : l'argent, et rien que l'argent
  ('vice_tresorier', 'missions.budget_read'),
  ('vice_tresorier', 'missions.budget_write'),
  ('vice_tresorier', 'audit.read'),

  -- Développement commercial : propriétaire de l'annuaire et de la prospection
  ('respo_dev_co', 'contacts.write'),
  ('respo_dev_co', 'contacts.delete'),
  ('respo_dev_co', 'contacts.import'),
  ('respo_dev_co', 'contacts.merge'),
  ('respo_dev_co', 'contacts.assign_others'),
  ('respo_dev_co', 'lists.manage_all'),
  ('respo_dev_co', 'missions.create'),
  ('respo_dev_co', 'missions.budget_read'),
  ('respo_dev_co', 'audit.read'),

  -- Qualité : regard transverse, sans pouvoir d'écriture sur les missions
  ('respo_qualite', 'quality.review'),
  ('respo_qualite', 'ce.write'),
  ('respo_qualite', 'ce.finalize'),
  ('respo_qualite', 'missions.budget_read'),
  ('respo_qualite', 'audit.read'),

  -- Communication : prospecte comme les autres et suit l'activité, sans
  -- pouvoir transverse. Rôle ajouté après coup, il était resté sans aucune
  -- permission — donc un compte qui s'ouvre et ne peut rien faire.
  ('respo_com', 'contacts.write'),
  ('respo_com', 'missions.create'),
  ('respo_com', 'audit.read'),

  -- Informatique : l'administration courante de l'outil — comptes, mots de
  -- passe, hygiène des données. Volontairement PAS permissions.manage :
  -- pouvoir modifier la matrice revient à pouvoir tout s'accorder, ce qui
  -- annulerait la règle « seul le bureau a tous les droits ».
  ('respo_info', 'members.create'),
  ('respo_info', 'members.reset_password'),
  ('respo_info', 'members.deactivate'),
  ('respo_info', 'contacts.import'),
  ('respo_info', 'contacts.merge'),
  ('respo_info', 'audit.read'),

  -- ── Membres ────────────────────────────────────────────────────────
  -- Chef de projet : ses missions (par appartenance) + la prospection courante
  ('chef_de_projet', 'contacts.write'),
  ('chef_de_projet', 'missions.create'),
  ('chef_de_projet', 'ce.write')
on conflict do nothing;


-- ─────────────────────────────────────────────────────────────────────
-- 4. Bascule de profiles.role : enum → text référencé
--    La colonne garde son nom, seules les valeurs changent : le front
--    continue de lire `role` comme une chaîne, rien ne casse.
-- ─────────────────────────────────────────────────────────────────────

-- Deux fonctions de 007 dépendent du type user_role et empêcheraient de le
-- supprimer plus bas ; on les retire avant. current_user_role() est
-- recréée en text à la section 5, set_member_role() à la section 6.
drop function if exists public.set_member_role(uuid, user_role);
drop function if exists public.current_user_role();

-- Postgres refuse de changer le type d'une colonne dont dépend une policy.
-- « contacts: admin delete » (schema.sql) lit profiles.role ; elle doit
-- sauter d'abord. 009 la remplace par un test sur has_perm('contacts.delete').
-- Entre les deux, contacts n'a plus de policy DELETE, donc plus personne ne
-- supprime de contact — un manque de droits, jamais un excès.
drop policy if exists "contacts: admin delete" on public.contacts;

-- Si une AUTRE policy dépend encore de la colonne, on s'arrête en la
-- nommant plutôt que de laisser Postgres répondre par un 0A000 obscur.
do $$
declare restantes text;
begin
  select string_agg(format('%s.%s', tablename, policyname), ', ')
    into restantes
  from pg_policies
  where schemaname = 'public'
    and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ~ 'profiles\.role';

  if restantes is not null then
    raise exception E'Ces policies dépendent encore de profiles.role et empêchent le changement de type : %.\nSupprimez-les (elles seront recréées en 009) avant de rejouer.', restantes;
  end if;
end $$;

alter table public.profiles alter column role drop default;
alter table public.profiles alter column role type text using role::text;

-- Report des valeurs réellement présentes en base.
--
-- L'énumération d'origine annonçait admin / project_manager / consultant,
-- mais la base a divergé : quelqu'un a ajouté des valeurs à l'enum, et les
-- vingt-et-un membres portent des libellés français (« Respo SI »,
-- « Trésorière », « Cheffe de Projet »…). Mapper sur les anciennes valeurs
-- n'aurait rien trouvé, et la règle de repli aurait basculé tout le bureau
-- en chef de projet.
--
-- Comparaison sans accents ni casse : « Trésorière » et « Tresoriere »
-- doivent tomber au même endroit, et le féminin comme le masculin aussi.
create extension if not exists unaccent;

update public.profiles p set role = m.code
from (values
  ('president',          array['president', 'presidente']),
  ('vice_president',     array['vice-president', 'vice-presidente', 'vice president']),
  ('secretaire_general', array['secretaire general', 'secretaire generale', 'secretaire']),
  ('tresorier',          array['tresorier', 'tresoriere']),
  ('vice_tresorier',     array['vice-tresorier', 'vice-tresoriere', 'vice tresorier', 'vice tresoriere']),
  ('respo_dev_co',       array['respo devco', 'respo dev co', 'responsable developpement commercial']),
  ('respo_qualite',      array['respo qualite', 'responsable qualite']),
  ('respo_com',          array['respo com', 'responsable communication']),
  ('respo_info',         array['respo si', 'respo info', 'responsable informatique', 'admin']),
  ('chef_de_projet',     array['chef de projet', 'cheffe de projet', 'project_manager', 'consultant'])
) as m(code, libelles)
where lower(unaccent(btrim(p.role))) = any(m.libelles)
  and p.role is distinct from m.code;

-- Tout ce qui n'a pas été reconnu arrête la migration, au lieu d'être
-- écrasé silencieusement : un rôle inconnu est une information, pas un
-- déchet. Ajoutez-le à la table roles puis à la table de correspondance.
do $$
declare restants text;
begin
  select string_agg(distinct coalesce(role::text, '(nul)'), ', ')
    into restants
  from public.profiles
  where role is null or role::text not in (select code from public.roles);

  if restants is not null then
    raise exception E'Rôles non reconnus en base : %.\nAjoutez-les à public.roles et à la correspondance ci-dessus avant de rejouer.', restants;
  end if;
end $$;

alter table public.profiles alter column role set not null;
alter table public.profiles alter column role set default 'chef_de_projet';

alter table public.profiles drop constraint if exists profiles_role_fkey;
alter table public.profiles
  add constraint profiles_role_fkey foreign key (role) references public.roles(code);

drop type if exists user_role;


-- ─────────────────────────────────────────────────────────────────────
-- 5. Le test de permission
--    Une seule fonction, appelée par toutes les policies et par le front.
--    security definer : lit profiles et la matrice en contournant la RLS,
--    ce qui évite la récursion quand une policy de profiles l'appelle.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.has_perm(perm text, uid uuid default auth.uid())
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    join public.role_permissions rp on rp.role_code = p.role
    where p.id = uid
      and rp.permission_code in (perm, 'admin.full')
  );
$$;

revoke all     on function public.has_perm(text, uuid) from public, anon;
grant  execute on function public.has_perm(text, uuid) to authenticated;

-- is_admin() de 007 change de définition, pas de signature : les policies
-- écrites en 007 continuent de fonctionner sans être retouchées.
create or replace function public.is_admin(uid uuid default auth.uid())
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select public.has_perm('admin.full', uid);
$$;

-- Recréée en text : 007 la renvoyait en user_role, type qui n'existe plus.
create or replace function public.current_user_role()
returns text
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select role from public.profiles where id = auth.uid();
$$;

revoke all     on function public.current_user_role() from public, anon;
grant  execute on function public.current_user_role() to authenticated;

-- Toutes les permissions du membre courant, en un appel — alimente le
-- hook usePermissions() côté React.
create or replace function public.my_permissions()
returns setof text
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select distinct rp.permission_code
  from public.profiles p
  join public.role_permissions rp on rp.role_code = p.role
  where p.id = auth.uid();
$$;

revoke all     on function public.my_permissions() from public, anon;
grant  execute on function public.my_permissions() to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 6. Changement de rôle, version neuf rôles
--    Le garde-fou ne porte plus sur « soi-même » mais sur le vrai risque :
--    ne plus laisser personne détenir admin.full.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.set_member_role(target_id uuid, new_role text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.has_perm('members.set_role') then
    raise exception 'Vous n''avez pas le droit de changer un rôle'
      using errcode = '42501';
  end if;

  if not exists (select 1 from public.roles where code = new_role) then
    raise exception 'Rôle inconnu : %', new_role using errcode = '22023';
  end if;

  update public.profiles set role = new_role where id = target_id;

  if not found then
    raise exception 'Membre introuvable' using errcode = 'P0002';
  end if;

  -- Vérifié après coup, donc annulé par le rollback si la condition tombe.
  if not exists (
    select 1
    from public.profiles p
    join public.role_permissions rp on rp.role_code = p.role
    where rp.permission_code = 'admin.full'
  ) then
    raise exception 'Opération refusée : plus aucun membre n''aurait tous les droits'
      using errcode = '42501';
  end if;
end;
$$;

revoke all     on function public.set_member_role(uuid, text) from public, anon;
grant  execute on function public.set_member_role(uuid, text) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 7. RLS sur les trois nouvelles tables
--    Lecture ouverte à tous les membres : le front a besoin de la matrice
--    pour afficher ou masquer les commandes. Écriture réservée à
--    permissions.manage.
-- ─────────────────────────────────────────────────────────────────────

alter table public.roles            enable row level security;
alter table public.permissions      enable row level security;
alter table public.role_permissions enable row level security;

drop policy if exists "roles: read"   on public.roles;
drop policy if exists "roles: manage" on public.roles;
create policy "roles: read"   on public.roles for select to authenticated using (true);
create policy "roles: manage" on public.roles for all    to authenticated
  using (public.has_perm('permissions.manage')) with check (public.has_perm('permissions.manage'));

drop policy if exists "permissions: read"   on public.permissions;
drop policy if exists "permissions: manage" on public.permissions;
create policy "permissions: read"   on public.permissions for select to authenticated using (true);
create policy "permissions: manage" on public.permissions for all    to authenticated
  using (public.has_perm('permissions.manage')) with check (public.has_perm('permissions.manage'));

drop policy if exists "role_permissions: read"   on public.role_permissions;
drop policy if exists "role_permissions: manage" on public.role_permissions;
create policy "role_permissions: read"   on public.role_permissions for select to authenticated using (true);
create policy "role_permissions: manage" on public.role_permissions for all    to authenticated
  using (public.has_perm('permissions.manage')) with check (public.has_perm('permissions.manage'));

-- La matrice ne se modifie que par ces policies, jamais par écriture directe
-- d'un membre sur son propre rôle : profiles.role reste verrouillé par 007.


-- ─────────────────────────────────────────────────────────────────────
-- 8. Filet de sécurité
--    Si le report de la section 4 n'a laissé personne avec admin.full,
--    plus personne ne peut administrer l'outil et la console d'admin
--    serait inaccessible à tous. On préfère annuler la migration.
-- ─────────────────────────────────────────────────────────────────────

do $$
declare n int;
begin
  select count(*) into n
  from public.profiles p
  join public.role_permissions rp on rp.role_code = p.role
  where rp.permission_code = 'admin.full';

  if n = 0 then
    raise exception
      'Migration annulée : aucun membre ne détiendrait tous les droits. '
      'Vérifiez que profiles contient bien au moins un ancien admin.';
  end if;

  raise notice 'OK — % membre(s) détiennent tous les droits.', n;
end $$;

commit;


-- ─────────────────────────────────────────────────────────────────────
-- Après application — à faire dans l'ordre
-- ─────────────────────────────────────────────────────────────────────
--
--   1. Attribuer son vrai rôle à chaque membre. À ce stade tout le monde est
--      soit president (les anciens admin), soit chef_de_projet :
--
--        select id, prenom, nom, email, role from profiles order by nom;
--        select set_member_role('<uuid>', 'tresorier');
--
--      Composer le bureau d'abord (président, vice-président, secrétaire,
--      trésorier), sinon la contrainte du filet ci-dessus se rappellera à vous
--      au premier retrait de rôle.
--
--   2. Vérifier qui détient tous les droits :
--
--        select p.prenom, p.nom, r.label
--        from profiles p
--        join roles r            on r.code = p.role
--        join role_permissions rp on rp.role_code = p.role
--        where rp.permission_code = 'admin.full';
--
--   3. Contrôler ses propres permissions :
--
--        select * from my_permissions();
--
--   4. Relire la matrice de départ et l'ajuster :
--
--        select r.groupe, r.label, p.category, p.label
--        from role_permissions rp
--        join roles r       on r.code = rp.role_code
--        join permissions p on p.code = rp.permission_code
--        order by r.rank, p.category, p.label;

do $$ begin raise notice '  ✓ 008_rbac_roles.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  009_permission_policies.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/009_permission_policies.sql
-- Phase 1 (suite) — brancher les politiques RLS sur les permissions.
--
-- 008 a posé le modèle rôle → permission. Ici on remplace, dans chaque
-- politique d'écriture, le test « es-tu le créateur ? » par « es-tu le
-- créateur, OU as-tu la permission qui va bien ? ».
--
-- Règle de lecture : une politique cite TOUJOURS une permission, jamais un
-- nom de rôle. C'est ce qui permet de rediscuter la matrice sans migration.
--
-- Prérequis : 007 et 008 appliquées.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. contacts
--    Lecture ouverte à tout membre. Écriture sous contacts.write,
--    suppression sous contacts.delete.
-- ─────────────────────────────────────────────────────────────────────

drop policy if exists "contacts: auth select" on public.contacts;
drop policy if exists "contacts: auth insert" on public.contacts;
drop policy if exists "contacts: auth update" on public.contacts;
drop policy if exists "contacts: admin delete" on public.contacts;

create policy "contacts: select" on public.contacts
  for select to authenticated using (true);

create policy "contacts: insert" on public.contacts
  for insert to authenticated with check (public.has_perm('contacts.write'));

create policy "contacts: update" on public.contacts
  for update to authenticated
  using      (public.has_perm('contacts.write'))
  with check (public.has_perm('contacts.write'));

create policy "contacts: delete" on public.contacts
  for delete to authenticated using (public.has_perm('contacts.delete'));


-- ─────────────────────────────────────────────────────────────────────
-- 2. missions
--    Créer demande missions.create. Modifier : être créateur ou chef de
--    projet de CETTE mission, ou détenir missions.edit_all.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.can_edit_mission(mid uuid)
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select public.has_perm('missions.edit_all')
      or exists (
        select 1 from public.missions m
        where m.id = mid
          and (m.created_by = auth.uid() or m.chef_de_projet = auth.uid())
      );
$$;

revoke all     on function public.can_edit_mission(uuid) from public, anon;
grant  execute on function public.can_edit_mission(uuid) to authenticated;

drop policy if exists "missions_select" on public.missions;
drop policy if exists "missions_insert" on public.missions;
drop policy if exists "missions_update" on public.missions;
drop policy if exists "missions_delete" on public.missions;

create policy "missions: select" on public.missions
  for select to authenticated using (true);

create policy "missions: insert" on public.missions
  for insert to authenticated
  with check (auth.uid() = created_by and public.has_perm('missions.create'));

create policy "missions: update" on public.missions
  for update to authenticated
  using (
    created_by = auth.uid()
    or chef_de_projet = auth.uid()
    or public.has_perm('missions.edit_all')
  )
  with check (
    created_by = auth.uid()
    or chef_de_projet = auth.uid()
    or public.has_perm('missions.edit_all')
  );

-- Suppression resserrée : ce n'est plus au chef de projet de supprimer.
create policy "missions: delete" on public.missions
  for delete to authenticated using (public.has_perm('missions.delete'));


-- ─────────────────────────────────────────────────────────────────────
-- 3. Sous-objets d'une mission — équipe, jalons, réunions
--    Tous alignés sur can_edit_mission().
-- ─────────────────────────────────────────────────────────────────────

drop policy if exists "mission_team_select" on public.mission_team;
drop policy if exists "mission_team_modify" on public.mission_team;
create policy "mission_team: select" on public.mission_team
  for select to authenticated using (true);
create policy "mission_team: modify" on public.mission_team
  for all to authenticated
  using      (public.can_edit_mission(mission_id))
  with check (public.can_edit_mission(mission_id));

drop policy if exists "milestones_select" on public.milestones;
drop policy if exists "milestones_modify" on public.milestones;
create policy "milestones: select" on public.milestones
  for select to authenticated using (true);
create policy "milestones: modify" on public.milestones
  for all to authenticated
  using      (public.can_edit_mission(mission_id))
  with check (public.can_edit_mission(mission_id));

drop policy if exists "meetings_select" on public.meetings;
drop policy if exists "meetings_modify" on public.meetings;
create policy "meetings: select" on public.meetings
  for select to authenticated using (true);
create policy "meetings: modify" on public.meetings
  for all to authenticated
  using      (public.can_edit_mission(mission_id))
  with check (public.can_edit_mission(mission_id));


-- ─────────────────────────────────────────────────────────────────────
-- 4. contact_notes
--    Chacun écrit les siennes ; le bureau peut modérer.
-- ─────────────────────────────────────────────────────────────────────

drop policy if exists "contact_notes_delete" on public.contact_notes;
create policy "contact_notes: delete" on public.contact_notes
  for delete to authenticated
  using (auth.uid() = created_by or public.is_admin());


-- ─────────────────────────────────────────────────────────────────────
-- 5. Listes de prospection — ajout de lists.manage_all
--    007 avait ouvert au propriétaire, aux destinataires et aux admins.
--    Le responsable développement commercial doit aussi passer partout.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.can_read_list(lid uuid)
returns boolean
language sql
security definer
stable
set search_path = public, pg_temp
as $$
  select public.has_perm('lists.manage_all')
      or exists (
        select 1
        from public.prospecting_lists l
        where l.id = lid
          and (
            l.created_by = auth.uid()
            or exists (
              select 1 from public.list_shares s
              where s.list_id = l.id and s.shared_with = auth.uid()
            )
          )
      );
$$;

drop policy if exists "lists: select own, shared or admin" on public.prospecting_lists;
drop policy if exists "lists: update owner or admin"       on public.prospecting_lists;
drop policy if exists "lists: delete owner or admin"       on public.prospecting_lists;

create policy "lists: select" on public.prospecting_lists
  for select to authenticated using (public.can_read_list(id));

create policy "lists: update" on public.prospecting_lists
  for update to authenticated
  using      (created_by = auth.uid() or public.has_perm('lists.manage_all'))
  with check (created_by = auth.uid() or public.has_perm('lists.manage_all'));

create policy "lists: delete" on public.prospecting_lists
  for delete to authenticated
  using (created_by = auth.uid() or public.has_perm('lists.manage_all'));


-- ─────────────────────────────────────────────────────────────────────
-- 6. Conventions d'étude
--    Rédiger demande ce.write. Passer en « final » demande ce.finalize :
--    une transition d'état ne s'exprimant pas en RLS (pas d'accès à OLD),
--    elle est gardée par un trigger.
-- ─────────────────────────────────────────────────────────────────────

drop policy if exists "ce_documents: creator insert" on public.ce_documents;
drop policy if exists "ce_documents: creator update" on public.ce_documents;

create policy "ce_documents: insert" on public.ce_documents
  for insert to authenticated
  with check (auth.uid() = created_by and public.has_perm('ce.write'));

create policy "ce_documents: update" on public.ce_documents
  for update to authenticated
  using      (public.has_perm('ce.write'))
  with check (public.has_perm('ce.write'));

create or replace function public.guard_ce_finalize()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'final' and old.status is distinct from 'final'
     -- Même exception qu'au trigger de 007 : pas de JWT = accès SQL direct.
     and auth.uid() is not null
     and coalesce(auth.role(), '') <> 'service_role'
     and not public.has_perm('ce.finalize')
  then
    raise exception 'Vous n''avez pas le droit de passer une convention en définitif'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists guard_ce_finalize on public.ce_documents;
create trigger guard_ce_finalize
  before update on public.ce_documents
  for each row execute function public.guard_ce_finalize();

commit;


-- ─────────────────────────────────────────────────────────────────────
-- Reste à faire — non couvert ici, et volontairement
-- ─────────────────────────────────────────────────────────────────────
--
--   missions.budget_read / budget_write ne sont PAS appliquées en base.
--   PostgreSQL ne sait pas conditionner l'accès à une colonne au résultat
--   d'une fonction : les privilèges de colonne sont statiques. Les masquer
--   réellement demande une vue (missions_sans_budget) et un basculement de
--   tous les `select *` du front, ce qui dépasse cette migration.
--
--   En l'état, le front masque le budget sans la permission — c'est du
--   confort d'affichage, pas une garantie. Un membre curieux peut encore
--   lire la colonne via l'API. À traiter en phase 07.
--
--
-- Vérification — avec un compte chef_de_projet
-- ─────────────────────────────────────────────────────────────────────
--
--   select * from my_permissions();          -- contacts.write, missions.create, ce.write
--   delete from contacts where id = '<uuid>';       -- 0 ligne : refusé
--   delete from missions where id = '<uuid>';       -- 0 ligne : refusé
--   insert into missions (title, created_by) values ('Test', auth.uid());  -- OK

do $$ begin raise notice '  ✓ 009_permission_policies.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  010_audit_log.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/010_audit_log.sql
-- Phase 2 — traçabilité (F-08, F-13).
--
-- Rien n'enregistrait qui modifiait quoi. Sur un outil partagé par vingt
-- personnes renouvelées chaque année, c'est le premier réflexe en cas
-- d'erreur ou de litige.
--
-- Deux mécanismes, volontairement séparés :
--   updated_at / updated_by  l'état courant d'une ligne — « à jour ? par qui ? »
--   audit_log                l'historique — « qu'est-ce qui a changé, quand ? »

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. updated_at / updated_by sur les tables métier
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.touch_updated()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  -- auth.uid() est nul en accès SQL direct : on garde alors l'ancienne valeur
  -- plutôt que d'effacer l'auteur réel du dernier changement applicatif.
  new.updated_by := coalesce(auth.uid(), old.updated_by);
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'contacts', 'prospecting_lists', 'missions', 'milestones', 'meetings',
    'mission_team', 'contact_notes', 'profiles'
  ] loop
    execute format('alter table public.%I add column if not exists updated_at timestamptz', t);
    execute format('alter table public.%I add column if not exists updated_by uuid references public.profiles(id) on delete set null', t);
    execute format('drop trigger if exists touch_updated on public.%I', t);
    execute format(
      'create trigger touch_updated before update on public.%I for each row execute function public.touch_updated()', t);
  end loop;
end $$;


-- ─────────────────────────────────────────────────────────────────────
-- 2. Journal d'activité
--    Alimenté par trigger, donc impossible à contourner depuis le client.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.audit_log (
  id          bigserial   primary key,
  table_name  text        not null,
  row_id      uuid,
  action      text        not null check (action in ('INSERT', 'UPDATE', 'DELETE')),
  actor       uuid        references public.profiles(id) on delete set null,
  changed     jsonb       not null default '{}',   -- seulement les colonnes modifiées
  occurred_at timestamptz not null default now()
);

create index if not exists audit_log_occurred_idx on public.audit_log (occurred_at desc);
create index if not exists audit_log_actor_idx    on public.audit_log (actor, occurred_at desc);
create index if not exists audit_log_row_idx      on public.audit_log (table_name, row_id, occurred_at desc);

alter table public.audit_log enable row level security;

drop policy if exists "audit_log: read" on public.audit_log;
create policy "audit_log: read" on public.audit_log
  for select to authenticated using (public.has_perm('audit.read'));

-- Aucune policy d'écriture : seuls les triggers (security definer) écrivent.

create or replace function public.write_audit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  diff    jsonb := '{}';
  new_j   jsonb;
  old_j   jsonb;
  k       text;
begin
  if tg_op = 'INSERT' then
    new_j := to_jsonb(new);
    -- À la création, tout est nouveau : on ne garde qu'un repère lisible.
    diff := jsonb_strip_nulls(jsonb_build_object(
      'titre', coalesce(new_j->>'title', new_j->>'name',
                        trim(coalesce(new_j->>'prenom', '') || ' ' || coalesce(new_j->>'nom', '')))
    ));
  elsif tg_op = 'DELETE' then
    old_j := to_jsonb(old);
    diff := jsonb_strip_nulls(jsonb_build_object(
      'titre', coalesce(old_j->>'title', old_j->>'name',
                        trim(coalesce(old_j->>'prenom', '') || ' ' || coalesce(old_j->>'nom', '')))
    ));
  else
    new_j := to_jsonb(new);
    old_j := to_jsonb(old);
    -- Ne consigner que ce qui bouge réellement, et ignorer le bruit des
    -- colonnes d'horodatage qui changent à chaque écriture.
    for k in select jsonb_object_keys(new_j) loop
      if k not in ('updated_at', 'updated_by')
         and (new_j -> k) is distinct from (old_j -> k) then
        diff := diff || jsonb_build_object(k, jsonb_build_object('de', old_j -> k, 'vers', new_j -> k));
      end if;
    end loop;

    if diff = '{}'::jsonb then
      return new;   -- rien de significatif : pas de ligne de journal
    end if;
  end if;

  insert into public.audit_log (table_name, row_id, action, actor, changed)
  values (
    tg_table_name,
    coalesce((to_jsonb(case when tg_op = 'DELETE' then old else new end) ->> 'id')::uuid, null),
    tg_op,
    auth.uid(),
    diff
  );

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'contacts', 'prospecting_lists', 'missions', 'profiles', 'role_permissions'
  ] loop
    execute format('drop trigger if exists write_audit on public.%I', t);
    execute format(
      'create trigger write_audit after insert or update or delete on public.%I
       for each row execute function public.write_audit()', t);
  end loop;
end $$;

-- role_permissions n'a pas de colonne id : le trigger insérera row_id = null,
-- ce qui est correct — c'est la matrice entière qui fait foi, pas une ligne.

commit;

do $$ begin raise notice '  ✓ 010_audit_log.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  011_contacts_dedup.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/011_contacts_dedup.sql
-- Phase 3, lot A — dédoublonnage de l'annuaire (F-24, F-07, F-14, F-21).
--
-- La table contacts ne portait AUCUNE contrainte d'unicité : ni id_profil,
-- ni email, ni linkedin. Réimporter le même export Mines recréait la base
-- en double.
--
-- Cette migration est NON DESTRUCTIVE : elle ajoute les clés de comparaison,
-- les index, la détection et la fusion — mais ne pose PAS les contraintes
-- d'unicité et ne fusionne rien d'elle-même. Les doublons existants se
-- traitent depuis /annuaire/doublons, puis 012 verrouille.

begin;

create extension if not exists pg_trgm;
create extension if not exists unaccent;

-- unaccent() n'est pas marquée immutable (elle dépend d'un dictionnaire),
-- or une colonne générée l'exige. Wrapper immutable, en figeant le
-- dictionnaire : c'est le contournement standard.
create or replace function public.immutable_unaccent(txt text)
returns text
language sql
immutable
strict
parallel safe
set search_path = public, pg_temp
as $$ select public.unaccent('public.unaccent'::regdictionary, txt) $$;


-- ─────────────────────────────────────────────────────────────────────
-- 1. Clés de comparaison
--    Trois clés, chacune appliquée seulement quand elle est renseignée :
--    l'export Mines donne id_profil de façon fiable mais un contact saisi
--    à la main n'en a pas ; l'e-mail manque très souvent ; le LinkedIn est
--    parfois le seul identifiant stable.
-- ─────────────────────────────────────────────────────────────────────

-- Le segment /in/<slug> d'une URL LinkedIn, sans casse ni paramètres.
alter table public.contacts
  add column if not exists linkedin_slug text
  generated always as (
    nullif(lower(substring(linkedin from '/in/([^/?#]+)')), '')
  ) stored;

-- Nom complet normalisé : sans accents, sans casse, espaces resserrés.
alter table public.contacts
  add column if not exists fullname_norm text
  generated always as (
    nullif(
      regexp_replace(
        public.immutable_unaccent(lower(coalesce(prenom, '') || ' ' || coalesce(nom, ''))),
        '\s+', ' ', 'g'
      ),
      ' '
    )
  ) stored;

-- Email normalisé, pour comparer sans se soucier de la casse.
alter table public.contacts
  add column if not exists email_norm text
  generated always as (nullif(lower(trim(email)), '')) stored;

-- Drapeau « ne plus jamais contacter », prioritaire sur toutes les campagnes.
alter table public.contacts add column if not exists do_not_contact boolean not null default false;

-- schema.sql déclare created_by sur contacts, mais la table déployée ne l'a
-- pas : le dépôt et la base ont divergé. upsert_contact() écrit cette
-- colonne, on la crée donc ici plutôt que de renoncer à savoir qui a saisi
-- une fiche. Les 15 737 fiches existantes restent à null, ce qui est exact —
-- elles ont été chargées hors application.
alter table public.contacts add column if not exists created_by uuid references public.profiles(id) on delete set null;


-- ─────────────────────────────────────────────────────────────────────
-- 2. Index (F-14, F-21)
--    La recherche faisait quatre ilike '%…%' en OR sur une table sans le
--    moindre index, doublés d'un count exact qui la reparcourait.
-- ─────────────────────────────────────────────────────────────────────

create index if not exists contacts_fullname_trgm_idx   on public.contacts using gin (fullname_norm gin_trgm_ops);
create index if not exists contacts_entreprise_trgm_idx on public.contacts using gin (entreprise_actuelle gin_trgm_ops);
create index if not exists contacts_ville_trgm_idx      on public.contacts using gin (ville gin_trgm_ops);
create index if not exists contacts_titre_trgm_idx      on public.contacts using gin (titre_poste gin_trgm_ops);
create index if not exists contacts_status_idx          on public.contacts (status);
create index if not exists contacts_tags_idx            on public.contacts using gin (tags);
create index if not exists contacts_email_norm_idx      on public.contacts (email_norm);
create index if not exists contacts_linkedin_slug_idx   on public.contacts (linkedin_slug);
create index if not exists contacts_id_profil_idx       on public.contacts (id_profil);


-- ─────────────────────────────────────────────────────────────────────
-- 3. Recherche paramétrée (F-07)
--    Le terme était interpolé brut dans une chaîne de filtre PostgREST :
--    chercher « Dupont, Jean » cassait le filtre. Ici il est un paramètre,
--    jamais concaténé.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.search_contacts(
  q            text default null,
  status_filter text default null,
  only_null_status boolean default false,
  lim          int default 50,
  off          int default 0
)
returns table (contact public.contacts, total bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtered as (
    select c.*
    from public.contacts c
    where (
        q is null or btrim(q) = ''
        or c.fullname_norm      ilike '%' || public.immutable_unaccent(lower(btrim(q))) || '%'
        or c.entreprise_actuelle ilike '%' || btrim(q) || '%'
        or c.titre_poste         ilike '%' || btrim(q) || '%'
        or c.ville               ilike '%' || btrim(q) || '%'
        or c.email_norm          ilike '%' || lower(btrim(q)) || '%'
      )
      and (not only_null_status or c.status is null)
      and (status_filter is null or c.status = status_filter)
  )
  select f::public.contacts, count(*) over () as total
  from filtered f
  order by f.nom, f.prenom
  limit lim offset off;
$$;

grant execute on function public.search_contacts(text, text, boolean, int, int) to authenticated;

-- Les cinq compteurs de l'annuaire en une requête au lieu de cinq (F-21).
create or replace function public.contact_status_counts()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(coalesce(status, '__null__'), n), '{}'::jsonb) || jsonb_build_object('__total__', (select count(*) from public.contacts))
  from (select status, count(*) as n from public.contacts group by status) s;
$$;

grant execute on function public.contact_status_counts() to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 4. Détection des doublons
--    Deux niveaux : l'égalité sur une clé forte (certain), et la
--    similarité de nom à entreprise égale (probable).
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.find_duplicate_candidates(
  p_contact_id uuid    default null,
  p_prenom     text    default null,
  p_nom        text    default null,
  p_email      text    default null,
  p_linkedin   text    default null,
  p_entreprise text    default null,
  p_telephone  text    default null
)
returns table (
  id         uuid,
  prenom     text,
  nom        text,
  email      text,
  entreprise_actuelle text,
  linkedin   text,
  motif      text,
  score      real
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with cible as (
    select
      nullif(lower(trim(p_email)), '')                              as email_n,
      nullif(lower(substring(p_linkedin from '/in/([^/?#]+)')), '') as slug,
      nullif(regexp_replace(public.immutable_unaccent(lower(coalesce(p_prenom,'') || ' ' || coalesce(p_nom,''))), '\s+', ' ', 'g'), ' ') as name_n,
      nullif(regexp_replace(coalesce(p_telephone, ''), '[^0-9]', '', 'g'), '')  as tel_n,
      nullif(trim(p_entreprise), '')                                as entreprise
  )
  select c.id, c.prenom, c.nom, c.email, c.entreprise_actuelle, c.linkedin,
         case
           when c.email_norm    is not null and c.email_norm    = t.email_n then 'même e-mail'
           when c.linkedin_slug is not null and c.linkedin_slug = t.slug    then 'même profil LinkedIn'
           when t.tel_n is not null
                and nullif(regexp_replace(coalesce(c.telephone,''), '[^0-9]', '', 'g'), '') = t.tel_n
                then 'même téléphone'
           else 'nom proche, même entreprise'
         end as motif,
         case
           when c.email_norm = t.email_n or c.linkedin_slug = t.slug then 1.0::real
           else similarity(c.fullname_norm, t.name_n)
         end as score
  from public.contacts c, cible t
  where (p_contact_id is null or c.id <> p_contact_id)
    and (
      (t.email_n is not null and c.email_norm = t.email_n)
      or (t.slug is not null and c.linkedin_slug = t.slug)
      or (t.tel_n is not null
          and nullif(regexp_replace(coalesce(c.telephone,''), '[^0-9]', '', 'g'), '') = t.tel_n)
      or (
        t.name_n is not null
        and c.fullname_norm % t.name_n
        and similarity(c.fullname_norm, t.name_n) > 0.55
        -- La similarité de nom seule produit trop de faux positifs sur une
        -- promo entière : on exige la même entreprise pour la retenir.
        and t.entreprise is not null
        and c.entreprise_actuelle is not null
        and public.immutable_unaccent(lower(c.entreprise_actuelle))
            = public.immutable_unaccent(lower(t.entreprise))
      )
    )
  order by score desc, c.nom
  limit 25;
$$;

grant execute on function public.find_duplicate_candidates(uuid, text, text, text, text, text, text) to authenticated;

-- Grappes déjà présentes en base, pour la page de nettoyage.
create or replace view public.duplicate_clusters as
  select 'email'::text as cle, email_norm as valeur,
         count(*) as n, array_agg(id order by created_at) as contact_ids
  from public.contacts where email_norm is not null
  group by email_norm having count(*) > 1
union all
  select 'linkedin', linkedin_slug, count(*), array_agg(id order by created_at)
  from public.contacts where linkedin_slug is not null
  group by linkedin_slug having count(*) > 1
union all
  select 'id_profil', id_profil, count(*), array_agg(id order by created_at)
  from public.contacts where id_profil is not null and btrim(id_profil) <> ''
  group by id_profil having count(*) > 1;


-- ─────────────────────────────────────────────────────────────────────
-- 5. Fusion
--    La fiche maître absorbe les champs vides des autres, récupère notes,
--    tags et appartenances aux listes, puis les doublons sont supprimés.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.merge_contacts(master_id uuid, duplicate_ids uuid[])
returns void
language plpgsql
-- security definer : la fonction EST le contrôle d'accès (elle exige
-- contacts.merge ci-dessous). En invoker, son DELETE final retomberait sur
-- la RLS de contacts, qui demande contacts.delete — une permission
-- différente : la fusion s'exécuterait sans supprimer les doublons.
security definer
set search_path = public, pg_temp
as $$
declare d uuid;
begin
  if not public.has_perm('contacts.merge') then
    raise exception 'Vous n''avez pas le droit de fusionner des contacts'
      using errcode = '42501';
  end if;

  if master_id = any(duplicate_ids) then
    raise exception 'La fiche maître ne peut pas figurer parmi les doublons'
      using errcode = '22023';
  end if;

  -- Compléter les trous de la fiche maître avec ce que les doublons savent.
  update public.contacts m set
    id_profil               = coalesce(m.id_profil, s.id_profil),
    pays                    = coalesce(m.pays, s.pays),
    ville                   = coalesce(m.ville, s.ville),
    annee_obtention_diplome = coalesce(m.annee_obtention_diplome, s.annee_obtention_diplome),
    diplomes                = coalesce(m.diplomes, s.diplomes),
    entreprise_actuelle     = coalesce(m.entreprise_actuelle, s.entreprise_actuelle),
    titre_poste             = coalesce(m.titre_poste, s.titre_poste),
    email                   = coalesce(m.email, s.email),
    telephone               = coalesce(m.telephone, s.telephone),
    linkedin                = coalesce(m.linkedin, s.linkedin),
    mpa_profile             = coalesce(m.mpa_profile, s.mpa_profile),
    status                  = coalesce(m.status, s.status),
    do_not_contact          = m.do_not_contact or s.dnc,
    tags                    = (
      select coalesce(array_agg(distinct x), '{}')
      from unnest(coalesce(m.tags, '{}') || coalesce(s.tags, '{}')) x
    )
  from (
    select
      min(id_profil)               as id_profil,
      min(pays)                    as pays,
      min(ville)                   as ville,
      min(annee_obtention_diplome) as annee_obtention_diplome,
      min(diplomes)                as diplomes,
      min(entreprise_actuelle)     as entreprise_actuelle,
      min(titre_poste)             as titre_poste,
      min(email)                   as email,
      min(telephone)               as telephone,
      min(linkedin)                as linkedin,
      min(mpa_profile)             as mpa_profile,
      min(status)                  as status,
      bool_or(do_not_contact)      as dnc,
      coalesce((select array_agg(distinct t) from public.contacts c2, unnest(coalesce(c2.tags,'{}')) t
                where c2.id = any(duplicate_ids)), '{}') as tags
    from public.contacts
    where id = any(duplicate_ids)
  ) s
  where m.id = master_id;

  -- Rapatrier ce qui pend aux doublons.
  update public.contact_notes set contact_id = master_id where contact_id = any(duplicate_ids);

  foreach d in array duplicate_ids loop
    -- La jonction a une clé primaire (list_id, contact_id) : réaffecter en
    -- masse violerait l'unicité quand les deux fiches sont dans la même
    -- liste. On insère en ignorant les conflits, puis on supprime.
    insert into public.prospecting_list_contacts (list_id, contact_id)
      select list_id, master_id from public.prospecting_list_contacts where contact_id = d
      on conflict do nothing;
    delete from public.prospecting_list_contacts where contact_id = d;
  end loop;

  delete from public.contacts where id = any(duplicate_ids);
end;
$$;

grant execute on function public.merge_contacts(uuid, uuid[]) to authenticated;

commit;


-- ─────────────────────────────────────────────────────────────────────
-- Après application
-- ─────────────────────────────────────────────────────────────────────
--   select * from duplicate_clusters order by n desc;   -- l'ampleur du travail
--   -- puis nettoyer depuis /annuaire/doublons, et enfin appliquer 012.

do $$ begin raise notice '  ✓ 011_contacts_dedup.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  013_prospection.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/013_prospection.sql
-- Phase 3, lots B et C — suivi des démarches (F-25, F-26, F-27, F-30).
--
-- Le principe : le statut cesse d'être une valeur qu'on écrase, il devient
-- la CONSÉQUENCE de la dernière interaction enregistrée. On n'écrit plus
-- « ce contact est contacté », on écrit « le 3 septembre, Léah lui a envoyé
-- un e-mail, relance le 17 » — et le statut s'en déduit. Plus rien ne peut
-- être affirmé sans trace.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Pipeline élargi
--    Les quatre statuts d'origine ne décrivaient ni la relance, ni le
--    refus, ni le réveil différé : un contact restait bloqué en
--    « contacté » indéfiniment.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.prospect_statuses (
  code   text primary key,
  label  text not null,
  rank   int  not null,
  is_open boolean not null default true   -- false = voie de sortie
);

insert into public.prospect_statuses (code, label, rank, is_open) values
  ('a_contacter',    'À contacter',    10, true),
  ('contacte',       'Contacté',       20, true),
  ('relance',        'Relancé',        30, true),
  ('en_discussion',  'En discussion',  40, true),
  ('rdv_planifie',   'RDV planifié',   50, true),
  ('converti',       'Converti',       60, false),
  ('sans_reponse',   'Sans réponse',   70, false),
  ('refuse',         'Refusé',         80, false),
  ('a_recontacter',  'À recontacter',  90, false)
on conflict (code) do update set label = excluded.label, rank = excluded.rank, is_open = excluded.is_open;

-- Report des valeurs existantes. L'ancienne contrainte CHECK doit sauter
-- d'abord, sinon la mise à jour se heurte à elle. 003 l'a créée via
-- ADD COLUMN ... CHECK, donc sous un nom auto-généré : on le découvre au
-- lieu de le deviner.
do $$
declare c record;
begin
  for c in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public' and rel.relname = 'contacts'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%status%'
  loop
    execute format('alter table public.contacts drop constraint %I', c.conname);
  end loop;
end $$;

update public.contacts set status = case status
  when 'à contacter' then 'a_contacter'
  when 'contacté'    then 'contacte'
  when 'répondu'     then 'en_discussion'
  when 'travaillé'   then 'converti'
  else status
end
where status is not null;

alter table public.contacts drop constraint if exists contacts_status_fkey;
alter table public.contacts
  add constraint contacts_status_fkey foreign key (status) references public.prospect_statuses(code);


-- ─────────────────────────────────────────────────────────────────────
-- 2. Interactions — la table centrale, en ajout seul
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.contact_interactions (
  id            uuid        primary key default gen_random_uuid(),
  contact_id    uuid        not null references public.contacts(id) on delete cascade,
  list_id       uuid        references public.prospecting_lists(id) on delete set null,
  channel       text        not null default 'email'
                            check (channel in ('email','linkedin','telephone','evenement','autre')),
  direction     text        not null default 'sortant'
                            check (direction in ('sortant','entrant')),
  occurred_at   timestamptz not null default now(),
  outcome       text        references public.prospect_statuses(code),
  summary       text,
  next_action_at date,
  next_action    text,
  created_by    uuid        references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);

create index if not exists ci_contact_idx  on public.contact_interactions (contact_id, occurred_at desc);
create index if not exists ci_list_idx     on public.contact_interactions (list_id, occurred_at desc);
create index if not exists ci_next_idx     on public.contact_interactions (next_action_at) where next_action_at is not null;
create index if not exists ci_author_idx   on public.contact_interactions (created_by, occurred_at desc);

alter table public.contact_interactions enable row level security;

drop policy if exists "ci: select" on public.contact_interactions;
drop policy if exists "ci: insert" on public.contact_interactions;
drop policy if exists "ci: update" on public.contact_interactions;
drop policy if exists "ci: delete" on public.contact_interactions;

create policy "ci: select" on public.contact_interactions
  for select to authenticated using (true);

create policy "ci: insert" on public.contact_interactions
  for insert to authenticated
  with check (auth.uid() = created_by and public.has_perm('contacts.write'));

-- Corriger sa propre saisie reste possible ; réécrire celle d'un autre non.
create policy "ci: update" on public.contact_interactions
  for update to authenticated
  using      (auth.uid() = created_by or public.has_perm('lists.manage_all'))
  with check (auth.uid() = created_by or public.has_perm('lists.manage_all'));

create policy "ci: delete" on public.contact_interactions
  for delete to authenticated
  using (auth.uid() = created_by or public.has_perm('lists.manage_all'));


-- ─────────────────────────────────────────────────────────────────────
-- 3. Le statut découle de l'interaction
--    Un trigger reporte le résultat sur le contact et sur la campagne.
--    Le champ status reste donc lisible tel quel par l'existant, mais
--    plus personne ne l'écrit à la main.
-- ─────────────────────────────────────────────────────────────────────

alter table public.contacts add column if not exists last_contacted_at timestamptz;
alter table public.contacts add column if not exists next_action_at date;

create or replace function public.apply_interaction()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.contacts c set
    status            = coalesce(new.outcome, c.status),
    last_contacted_at = greatest(coalesce(c.last_contacted_at, new.occurred_at), new.occurred_at),
    next_action_at    = new.next_action_at
  where c.id = new.contact_id;

  -- Le même contact peut vivre deux campagnes à des stades différents :
  -- l'état de campagne est porté par la jonction (F-27).
  if new.list_id is not null then
    update public.prospecting_list_contacts plc set
      status         = coalesce(new.outcome, plc.status),
      next_action_at = new.next_action_at
    where plc.list_id = new.list_id and plc.contact_id = new.contact_id;
  end if;

  return new;
end;
$$;

drop trigger if exists apply_interaction on public.contact_interactions;
create trigger apply_interaction
  after insert on public.contact_interactions
  for each row execute function public.apply_interaction();


-- ─────────────────────────────────────────────────────────────────────
-- 4. État par campagne (F-27)
-- ─────────────────────────────────────────────────────────────────────

alter table public.prospecting_list_contacts add column if not exists status text references public.prospect_statuses(code);
alter table public.prospecting_list_contacts add column if not exists assigned_to uuid references public.profiles(id) on delete set null;
alter table public.prospecting_list_contacts add column if not exists next_action_at date;
alter table public.prospecting_list_contacts add column if not exists added_by uuid references public.profiles(id) on delete set null;
alter table public.prospecting_list_contacts add column if not exists added_at timestamptz not null default now();

create index if not exists plc_status_idx   on public.prospecting_list_contacts (list_id, status);
create index if not exists plc_assigned_idx on public.prospecting_list_contacts (assigned_to);


-- ─────────────────────────────────────────────────────────────────────
-- 5. Attribution — anti-collision (F-26)
--    L'unicité partielle est la garantie : la base refuse la double prise
--    en main. Ce n'est pas une convention d'équipe qu'on peut oublier.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.contact_assignments (
  id          uuid        primary key default gen_random_uuid(),
  contact_id  uuid        not null references public.contacts(id) on delete cascade,
  assigned_to uuid        not null references public.profiles(id) on delete cascade,
  assigned_by uuid        references public.profiles(id) on delete set null,
  assigned_at timestamptz not null default now(),
  released_at timestamptz
);

create unique index if not exists contact_assignment_active_unique
  on public.contact_assignments (contact_id) where released_at is null;

create index if not exists ca_assignee_idx on public.contact_assignments (assigned_to) where released_at is null;

alter table public.contact_assignments enable row level security;

drop policy if exists "ca: select" on public.contact_assignments;
drop policy if exists "ca: insert" on public.contact_assignments;
drop policy if exists "ca: update" on public.contact_assignments;

create policy "ca: select" on public.contact_assignments
  for select to authenticated using (true);

create policy "ca: insert" on public.contact_assignments
  for insert to authenticated
  with check (
    public.has_perm('contacts.write')
    and (assigned_to = auth.uid() or public.has_perm('contacts.assign_others'))
  );

-- Libérer : le titulaire, ou quelqu'un qui a le droit de réattribuer.
create policy "ca: update" on public.contact_assignments
  for update to authenticated
  using      (assigned_to = auth.uid() or public.has_perm('contacts.assign_others'))
  with check (assigned_to = auth.uid() or public.has_perm('contacts.assign_others'));

-- Prise en main : refuse explicitement plutôt que de laisser remonter une
-- violation d'index, pour que le front puisse nommer le titulaire.
create or replace function public.claim_contact(p_contact_id uuid, p_force boolean default false)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare holder uuid; holder_name text; new_id uuid;
begin
  select a.assigned_to into holder
  from public.contact_assignments a
  where a.contact_id = p_contact_id and a.released_at is null;

  if holder is not null and holder <> auth.uid() then
    if not p_force or not public.has_perm('contacts.assign_others') then
      select trim(coalesce(p.prenom,'') || ' ' || coalesce(p.nom,'')) into holder_name
      from public.profiles p where p.id = holder;
      raise exception 'Contact déjà pris en charge par %', coalesce(nullif(holder_name,''), 'un autre membre')
        using errcode = '55006';
    end if;
    update public.contact_assignments set released_at = now()
    where contact_id = p_contact_id and released_at is null;
  elsif holder = auth.uid() then
    return p_contact_id;   -- déjà le sien, rien à faire
  end if;

  insert into public.contact_assignments (contact_id, assigned_to, assigned_by)
  values (p_contact_id, auth.uid(), auth.uid())
  returning id into new_id;

  return new_id;
end;
$$;

grant execute on function public.claim_contact(uuid, boolean) to authenticated;

create or replace function public.release_contact(p_contact_id uuid)
returns void
language sql
security invoker
set search_path = public, pg_temp
as $$
  update public.contact_assignments set released_at = now()
  where contact_id = p_contact_id and released_at is null;
$$;

grant execute on function public.release_contact(uuid) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 6. Vues de travail
-- ─────────────────────────────────────────────────────────────────────

-- Le contact avec son responsable actuel et sa dernière interaction.
create or replace view public.contacts_prospection as
  select c.*,
         a.assigned_to,
         p.prenom  as assignee_prenom,
         p.nom     as assignee_nom,
         a.assigned_at,
         li.occurred_at as last_interaction_at,
         li.channel     as last_channel,
         li.summary     as last_summary
  from public.contacts c
  left join public.contact_assignments a
         on a.contact_id = c.id and a.released_at is null
  left join public.profiles p on p.id = a.assigned_to
  left join lateral (
    select i.occurred_at, i.channel, i.summary
    from public.contact_interactions i
    where i.contact_id = c.id
    order by i.occurred_at desc
    limit 1
  ) li on true;

-- File de relances, transverse aux campagnes. Volontairement NON filtrée
-- sur auth.uid() : le bureau doit voir les relances en souffrance de tout
-- le monde. Le client filtre sur assigned_to pour « mes relances ».
create or replace view public.followups as
  select c.id, c.prenom, c.nom, c.entreprise_actuelle, c.email, c.status,
         c.next_action_at,
         a.assigned_to,
         case
           when c.next_action_at < current_date then 'en_retard'
           when c.next_action_at = current_date then 'aujourdhui'
           else 'a_venir'
         end as echeance
  from public.contacts c
  join public.contact_assignments a
    on a.contact_id = c.id and a.released_at is null
  where c.next_action_at is not null
    and c.do_not_contact = false;

commit;

do $$ begin raise notice '  ✓ 013_prospection.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  014_tasks.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/014_tasks.sql
-- Phase 4 — tâches assignables (F-11).
--
-- Les jalons se limitaient à un titre, une date et une case cochée : pas de
-- responsable, pas de priorité, pas de sous-tâche, et rien en dehors d'une
-- mission. Le suivi du quotidien n'avait nulle part où vivre.

begin;

create table if not exists public.tasks (
  id           uuid        primary key default gen_random_uuid(),
  title        text        not null check (btrim(title) <> ''),
  description  text,
  -- Nulle : une tâche peut être interne au bureau, sans mission.
  mission_id   uuid        references public.missions(id) on delete cascade,
  milestone_id uuid        references public.milestones(id) on delete set null,
  parent_id    uuid        references public.tasks(id) on delete cascade,
  assigned_to  uuid        references public.profiles(id) on delete set null,
  status       text        not null default 'a_faire'
                           check (status in ('a_faire', 'en_cours', 'en_revue', 'termine', 'annule')),
  priority     text        not null default 'normale'
                           check (priority in ('basse', 'normale', 'haute', 'urgente')),
  due_date     date,
  done_at      timestamptz,
  position     int         not null default 0,   -- ordre dans une colonne du kanban
  created_by   uuid        references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  updated_by   uuid        references public.profiles(id) on delete set null
);

create index if not exists tasks_mission_idx  on public.tasks (mission_id, status, position);
create index if not exists tasks_assignee_idx on public.tasks (assigned_to, status);
create index if not exists tasks_due_idx      on public.tasks (due_date) where status not in ('termine', 'annule');
create index if not exists tasks_parent_idx   on public.tasks (parent_id);

drop trigger if exists touch_updated on public.tasks;
create trigger touch_updated before update on public.tasks
  for each row execute function public.touch_updated();

-- done_at suit le statut sans que le client ait à y penser.
create or replace function public.sync_task_done()
returns trigger
language plpgsql
as $$
begin
  if new.status = 'termine' and coalesce(old.status, '') <> 'termine' then
    new.done_at := now();
  elsif new.status <> 'termine' then
    new.done_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists sync_task_done on public.tasks;
create trigger sync_task_done before insert or update on public.tasks
  for each row execute function public.sync_task_done();

alter table public.tasks enable row level security;

-- Lecture ouverte : la charge de l'équipe se voit. L'écriture suit la
-- mission (can_edit_mission), le responsable de la tâche, ou son auteur.
create or replace function public.can_edit_task(t public.tasks)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_perm('missions.edit_all')
      or t.assigned_to = auth.uid()
      or t.created_by  = auth.uid()
      or (t.mission_id is not null and public.can_edit_mission(t.mission_id));
$$;

grant execute on function public.can_edit_task(public.tasks) to authenticated;

drop policy if exists "tasks: select" on public.tasks;
drop policy if exists "tasks: insert" on public.tasks;
drop policy if exists "tasks: update" on public.tasks;
drop policy if exists "tasks: delete" on public.tasks;

create policy "tasks: select" on public.tasks
  for select to authenticated using (true);

create policy "tasks: insert" on public.tasks
  for insert to authenticated
  with check (
    auth.uid() = created_by
    and (mission_id is null or public.can_edit_mission(mission_id) or public.has_perm('missions.create'))
  );

create policy "tasks: update" on public.tasks
  for update to authenticated
  using      (public.can_edit_task(tasks)) with check (public.can_edit_task(tasks));

create policy "tasks: delete" on public.tasks
  for delete to authenticated
  using (created_by = auth.uid() or public.has_perm('missions.edit_all'));

-- Mes tâches, rangées par échéance — l'écran du matin.
create or replace view public.my_tasks as
  select t.*,
         m.title as mission_title,
         case
           when t.due_date is null              then 'sans_echeance'
           when t.due_date <  current_date      then 'en_retard'
           when t.due_date =  current_date      then 'aujourdhui'
           when t.due_date <= current_date + 7  then 'cette_semaine'
           else 'plus_tard'
         end as echeance
  from public.tasks t
  left join public.missions m on m.id = t.mission_id
  where t.assigned_to = auth.uid()
    and t.status not in ('termine', 'annule');

commit;

do $$ begin raise notice '  ✓ 014_tasks.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  015_notes.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/015_notes.sql
-- Phase 5 — notes transverses (F-12).
--
-- contact_notes fonctionnait bien mais ne servait qu'aux contacts : rien
-- d'équivalent sur les missions, les clients ou les membres. La table
-- devient polymorphe, et l'ancienne y est reversée sans rien perdre.

begin;

create table if not exists public.notes (
  id          uuid        primary key default gen_random_uuid(),
  entity_type text        not null check (entity_type in ('contact', 'mission', 'task', 'member', 'list')),
  entity_id   uuid        not null,
  content     text        not null check (btrim(content) <> ''),
  pinned      boolean     not null default false,
  mentions    uuid[]      not null default '{}',
  created_by  uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz,
  updated_by  uuid        references public.profiles(id) on delete set null
);

-- Pas de clé étrangère : entity_id pointe vers cinq tables différentes.
-- La contrepartie est qu'une note peut survivre à sa cible ; le ménage se
-- fait par purge_orphan_notes(), plus bas.
create index if not exists notes_entity_idx   on public.notes (entity_type, entity_id, created_at desc);
create index if not exists notes_pinned_idx   on public.notes (entity_type, entity_id) where pinned;
create index if not exists notes_author_idx   on public.notes (created_by, created_at desc);
create index if not exists notes_mentions_idx on public.notes using gin (mentions);

drop trigger if exists touch_updated on public.notes;
create trigger touch_updated before update on public.notes
  for each row execute function public.touch_updated();

alter table public.notes enable row level security;

drop policy if exists "notes: select" on public.notes;
drop policy if exists "notes: insert" on public.notes;
drop policy if exists "notes: update" on public.notes;
drop policy if exists "notes: delete" on public.notes;

create policy "notes: select" on public.notes
  for select to authenticated using (true);

create policy "notes: insert" on public.notes
  for insert to authenticated with check (auth.uid() = created_by);

create policy "notes: update" on public.notes
  for update to authenticated
  using (auth.uid() = created_by) with check (auth.uid() = created_by);

-- Le bureau peut modérer ; chacun supprime les siennes.
create policy "notes: delete" on public.notes
  for delete to authenticated
  using (auth.uid() = created_by or public.is_admin());


-- ─────────────────────────────────────────────────────────────────────
-- Reprise de contact_notes
--    L'ancienne table est conservée (renommée) plutôt que supprimée : si
--    la reprise s'avérait fautive, les données d'origine sont encore là.
-- ─────────────────────────────────────────────────────────────────────

do $$
begin
  if exists (select 1 from information_schema.tables
             where table_schema = 'public' and table_name = 'contact_notes') then

    insert into public.notes (id, entity_type, entity_id, content, created_by, created_at)
      select n.id, 'contact', n.contact_id, n.content, n.created_by, n.created_at
      from public.contact_notes n
      -- Seulement les notes dont le contact existe encore : entity_id n'a
      -- pas de clé étrangère, autant ne pas y verser d'orphelins.
      where exists (select 1 from public.contacts c where c.id = n.contact_id)
    on conflict (id) do nothing;

    alter table public.contact_notes rename to contact_notes_legacy;
  end if;
end $$;


-- ─────────────────────────────────────────────────────────────────────
-- Fil d'activité : notes et journal fusionnés pour une fiche
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.entity_activity(p_type text, p_id uuid, lim int default 50)
returns table (
  kind        text,
  occurred_at timestamptz,
  actor       uuid,
  actor_name  text,
  content     text,
  details     jsonb
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select 'note'::text, n.created_at, n.created_by,
         trim(coalesce(p.prenom,'') || ' ' || coalesce(p.nom,'')),
         n.content,
         jsonb_build_object('pinned', n.pinned)
  from public.notes n
  left join public.profiles p on p.id = n.created_by
  where n.entity_type = p_type and n.entity_id = p_id

  union all

  -- Le journal n'est visible qu'avec audit.read ; sans la permission, la
  -- moitié « activité » du fil est simplement vide.
  select 'audit'::text, a.occurred_at, a.actor,
         trim(coalesce(p.prenom,'') || ' ' || coalesce(p.nom,'')),
         a.action,
         a.changed
  from public.audit_log a
  left join public.profiles p on p.id = a.actor
  where a.row_id = p_id
    and a.table_name = case p_type
          when 'contact' then 'contacts'
          when 'mission' then 'missions'
          when 'list'    then 'prospecting_lists'
          when 'member'  then 'profiles'
          else null end
    and public.has_perm('audit.read')

  order by 2 desc
  limit lim;
$$;

grant execute on function public.entity_activity(text, uuid, int) to authenticated;

-- Ménage des notes dont la cible a disparu. À passer ponctuellement.
create or replace function public.purge_orphan_notes()
returns int
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare n int;
begin
  if not public.is_admin() then
    raise exception 'Réservé au bureau' using errcode = '42501';
  end if;

  with morts as (
    delete from public.notes nt
    where (nt.entity_type = 'contact' and not exists (select 1 from public.contacts  c where c.id = nt.entity_id))
       or (nt.entity_type = 'mission' and not exists (select 1 from public.missions  m where m.id = nt.entity_id))
       or (nt.entity_type = 'task'    and not exists (select 1 from public.tasks     t where t.id = nt.entity_id))
       or (nt.entity_type = 'member'  and not exists (select 1 from public.profiles  p where p.id = nt.entity_id))
       or (nt.entity_type = 'list'    and not exists (select 1 from public.prospecting_lists l where l.id = nt.entity_id))
    returning 1
  )
  select count(*) into n from morts;

  return n;
end;
$$;

grant execute on function public.purge_orphan_notes() to authenticated;

commit;

do $$ begin raise notice '  ✓ 015_notes.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  016_search_index.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/016_search_index.sql
-- Correction de search_contacts() : les index trigrammes posés en 011
-- existaient bien, mais la fonction ne les utilisait pas.
--
-- Mesuré sur les 15 737 fiches réelles :
--   ilike sur UNE colonne indexée   -> Bitmap Index Scan,  1,1 ms
--   le même ilike en OR sur cinq    -> Seq Scan        , 67,0 ms
--
-- Le planificateur ne combine pas quatre index GIN distincts derrière un OR :
-- il estime le parcours séquentiel moins cher et abandonne les index. Poser
-- les index ne suffisait donc pas — il fallait une seule colonne à
-- interroger.
--
-- D'où une colonne générée qui concatène ce sur quoi on cherche, avec son
-- unique index. Effet de bord assumé : « total paris » trouve désormais la
-- personne qui travaille chez Total à Paris, ce qui est plutôt souhaitable
-- pour de la prospection.

begin;

alter table public.contacts
  add column if not exists search_blob text
  generated always as (
    public.immutable_unaccent(lower(
      coalesce(prenom, '') || ' ' || coalesce(nom, '') || ' ' ||
      coalesce(entreprise_actuelle, '') || ' ' || coalesce(titre_poste, '') || ' ' ||
      coalesce(ville, '') || ' ' || coalesce(email, '')
    ))
  ) stored;

create index if not exists contacts_search_blob_trgm_idx
  on public.contacts using gin (search_blob gin_trgm_ops);

-- Les quatre index par colonne deviennent inutiles à la recherche : ils
-- coûtaient de l'écriture à chaque import sans plus rien servir.
drop index if exists public.contacts_fullname_trgm_idx;
drop index if exists public.contacts_entreprise_trgm_idx;
drop index if exists public.contacts_ville_trgm_idx;
drop index if exists public.contacts_titre_trgm_idx;

create or replace function public.search_contacts(
  q                text    default null,
  status_filter    text    default null,
  only_null_status boolean default false,
  lim              int     default 50,
  off              int     default 0
)
returns table (contact public.contacts, total bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtered as (
    select c.*
    from public.contacts c
    where (
        q is null or btrim(q) = ''
        -- Un seul prédicat, sur une seule colonne indexée : c'est ce qui
        -- permet au planificateur de choisir le GIN trigramme.
        or c.search_blob like '%' || public.immutable_unaccent(lower(btrim(q))) || '%'
      )
      and (not only_null_status or c.status is null)
      and (status_filter is null or c.status = status_filter)
  )
  select f::public.contacts, count(*) over () as total
  from filtered f
  order by f.nom, f.prenom
  limit lim offset off;
$$;

grant execute on function public.search_contacts(text, text, boolean, int, int) to authenticated;

commit;

do $$ begin raise notice '  ✓ 016_search_index.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  017_signup_trigger.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/017_signup_trigger.sql
-- Restaure la création automatique du profil à l'inscription.
--
-- Découvert en testant sur la vraie base : la fonction handle_new_user()
-- existe bien, mais le trigger qui l'appelle N'EXISTE PAS. schema.sql le
-- déclare, il n'a jamais été déployé — ou il a sauté depuis.
--
-- Conséquence mesurée : un compte créé n'obtient aucune ligne dans
-- profiles. Sans profil, has_perm() ne joint rien, my_permissions() renvoie
-- une liste vide, et le membre se retrouve sans le moindre droit — y
-- compris celui de créer une mission. Le symptôme est muet : l'application
-- s'ouvre, et tout est simplement refusé.

begin;

-- La version d'origine n'insérait que l'id ; on reprend aussi l'e-mail, et
-- on se garde d'un conflit si la ligne existe déjà (compte recréé).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email)
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Rattrapage des comptes déjà créés sans profil. Le rôle par défaut
-- (chef_de_projet) est le moins-disant : mieux vaut un membre qui réclame
-- des droits qu'un membre qui en a trop.
insert into public.profiles (id, email)
select u.id, u.email
from auth.users u
where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

do $$
declare orphelins int;
begin
  select count(*) into orphelins
  from auth.users u
  where not exists (select 1 from public.profiles p where p.id = u.id);

  if orphelins > 0 then
    raise exception 'Il reste % compte(s) sans profil après rattrapage', orphelins;
  end if;
  raise notice 'Tous les comptes ont un profil.';
end $$;

commit;

do $$ begin raise notice '  ✓ 017_signup_trigger.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  018_notebooks.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/018_notebooks.sql
-- Carnets partagés — prise de notes et todos à plusieurs.
--
-- Conçu pour se greffer sur l'existant plutôt que de le dédoubler :
--   les notes    -> table `notes`, qui est déjà polymorphe (015)
--   les todos    -> table `tasks`, dont mission_id est déjà nullable (014)
-- Un carnet n'apporte donc qu'un contenant et une règle de visibilité. La
-- conséquence utile : une tâche notée en réunion de bureau apparaît dans
-- « Mes tâches » de la personne, au lieu de dormir dans un compte rendu.
--
-- La visibilité suit les cercles de l'organisation (008), parce que c'est
-- ainsi que l'information circule réellement : le bureau, puis le bureau
-- étendu, puis tout le monde.

begin;

create table if not exists public.notebooks (
  id          uuid        primary key default gen_random_uuid(),
  title       text        not null check (btrim(title) <> ''),
  description text,
  icon        text,                       -- un emoji, pour reconnaître d'un coup d'œil
  visibility  text        not null default 'bureau'
              check (visibility in ('prive', 'bureau', 'bureau_etendu', 'tous')),
  archived    boolean     not null default false,
  created_by  uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz,
  updated_by  uuid        references public.profiles(id) on delete set null
);

create index if not exists notebooks_visibility_idx on public.notebooks (visibility) where not archived;
create index if not exists notebooks_author_idx     on public.notebooks (created_by);

drop trigger if exists touch_updated on public.notebooks;
create trigger touch_updated before update on public.notebooks
  for each row execute function public.touch_updated();

-- Invitation nominative, pour les exceptions : associer un chef de projet à
-- un carnet de bureau le temps d'un sujet, sans ouvrir le carnet à tous.
create table if not exists public.notebook_shares (
  notebook_id uuid        not null references public.notebooks(id) on delete cascade,
  profile_id  uuid        not null references public.profiles(id)  on delete cascade,
  can_write   boolean     not null default true,
  shared_by   uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (notebook_id, profile_id)
);

create index if not exists notebook_shares_profile_idx on public.notebook_shares (profile_id);


-- ─────────────────────────────────────────────────────────────────────
-- Qui voit quoi
--   security definer : ces fonctions lisent notebooks et profiles depuis
--   les policies de ces mêmes tables ; sans ça, récursion infinie.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.can_read_notebook(nb_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.notebooks n
    left join public.profiles p on p.id = auth.uid()
    left join public.roles    r on r.code = p.role
    where n.id = nb_id
      and (
        n.created_by = auth.uid()
        or n.visibility = 'tous'
        or (n.visibility = 'bureau'        and r.groupe = 'bureau')
        or (n.visibility = 'bureau_etendu' and r.groupe in ('bureau', 'bureau_etendu'))
        or exists (
          select 1 from public.notebook_shares s
          where s.notebook_id = n.id and s.profile_id = auth.uid()
        )
      )
  ) or public.has_perm('admin.full');
$$;

create or replace function public.can_write_notebook(nb_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.notebooks n
    left join public.profiles p on p.id = auth.uid()
    left join public.roles    r on r.code = p.role
    where n.id = nb_id
      and not n.archived
      and (
        n.created_by = auth.uid()
        or n.visibility = 'tous'
        or (n.visibility = 'bureau'        and r.groupe = 'bureau')
        or (n.visibility = 'bureau_etendu' and r.groupe in ('bureau', 'bureau_etendu'))
        or exists (
          select 1 from public.notebook_shares s
          where s.notebook_id = n.id and s.profile_id = auth.uid() and s.can_write
        )
      )
  ) or public.has_perm('admin.full');
$$;

revoke all on function public.can_read_notebook(uuid), public.can_write_notebook(uuid) from public, anon;
grant execute on function public.can_read_notebook(uuid), public.can_write_notebook(uuid) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- RLS des carnets
-- ─────────────────────────────────────────────────────────────────────

alter table public.notebooks       enable row level security;
alter table public.notebook_shares enable row level security;

drop policy if exists "notebooks: select" on public.notebooks;
drop policy if exists "notebooks: insert" on public.notebooks;
drop policy if exists "notebooks: update" on public.notebooks;
drop policy if exists "notebooks: delete" on public.notebooks;

create policy "notebooks: select" on public.notebooks
  for select to authenticated using (public.can_read_notebook(id));

create policy "notebooks: insert" on public.notebooks
  for insert to authenticated with check (auth.uid() = created_by);

-- Renommer, changer la visibilité ou archiver reste au créateur : sinon
-- n'importe quel lecteur pourrait refermer le carnet sur les autres.
create policy "notebooks: update" on public.notebooks
  for update to authenticated
  using      (created_by = auth.uid() or public.has_perm('admin.full'))
  with check (created_by = auth.uid() or public.has_perm('admin.full'));

create policy "notebooks: delete" on public.notebooks
  for delete to authenticated
  using (created_by = auth.uid() or public.has_perm('admin.full'));

drop policy if exists "notebook_shares: select" on public.notebook_shares;
drop policy if exists "notebook_shares: manage" on public.notebook_shares;

create policy "notebook_shares: select" on public.notebook_shares
  for select to authenticated
  using (profile_id = auth.uid() or public.can_read_notebook(notebook_id));

create policy "notebook_shares: manage" on public.notebook_shares
  for all to authenticated
  using (exists (select 1 from public.notebooks n
                 where n.id = notebook_id and (n.created_by = auth.uid() or public.has_perm('admin.full'))))
  with check (exists (select 1 from public.notebooks n
                      where n.id = notebook_id and (n.created_by = auth.uid() or public.has_perm('admin.full'))));


-- ─────────────────────────────────────────────────────────────────────
-- Rattachement des notes et des tâches
-- ─────────────────────────────────────────────────────────────────────

-- 'notebook' rejoint les cibles possibles d'une note.
alter table public.notes drop constraint if exists notes_entity_type_check;
alter table public.notes
  add constraint notes_entity_type_check
  check (entity_type in ('contact', 'mission', 'task', 'member', 'list', 'notebook'));

alter table public.tasks add column if not exists notebook_id uuid references public.notebooks(id) on delete cascade;
create index if not exists tasks_notebook_idx on public.tasks (notebook_id) where notebook_id is not null;

-- Jusqu'ici toute note et toute tâche étaient lisibles par tout membre.
-- C'était acceptable tant qu'elles pendaient à un contact ou une mission,
-- que tout le monde voit déjà. Un carnet de bureau, non : ses notes et ses
-- todos doivent suivre sa visibilité.
drop policy if exists "notes: select" on public.notes;
create policy "notes: select" on public.notes
  for select to authenticated
  using (entity_type <> 'notebook' or public.can_read_notebook(entity_id));

drop policy if exists "notes: insert" on public.notes;
create policy "notes: insert" on public.notes
  for insert to authenticated
  with check (
    auth.uid() = created_by
    and (entity_type <> 'notebook' or public.can_write_notebook(entity_id))
  );

drop policy if exists "tasks: select" on public.tasks;
create policy "tasks: select" on public.tasks
  for select to authenticated
  using (notebook_id is null or public.can_read_notebook(notebook_id));

drop policy if exists "tasks: insert" on public.tasks;
create policy "tasks: insert" on public.tasks
  for insert to authenticated
  with check (
    auth.uid() = created_by
    and (notebook_id is null or public.can_write_notebook(notebook_id))
    and (mission_id is null or public.can_edit_mission(mission_id) or public.has_perm('missions.create'))
  );


-- ─────────────────────────────────────────────────────────────────────
-- Vue de liste : le carnet avec de quoi le situer sans l'ouvrir
-- ─────────────────────────────────────────────────────────────────────

create or replace view public.notebooks_overview as
  select n.*,
         p.prenom  as auteur_prenom,
         p.nom     as auteur_nom,
         (select count(*) from public.notes nt
           where nt.entity_type = 'notebook' and nt.entity_id = n.id)        as nb_notes,
         (select count(*) from public.tasks t
           where t.notebook_id = n.id and t.status not in ('termine','annule')) as nb_todos_ouverts,
         (select count(*) from public.tasks t where t.notebook_id = n.id)    as nb_todos,
         greatest(
           n.updated_at,
           (select max(nt.created_at) from public.notes nt
             where nt.entity_type = 'notebook' and nt.entity_id = n.id),
           n.created_at
         ) as derniere_activite
  from public.notebooks n
  left join public.profiles p on p.id = n.created_by;

commit;

do $$ begin raise notice '  ✓ 018_notebooks.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  019_directory_outreach.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/019_directory_outreach.sql
-- Faire apparaître dans l'annuaire QUI a contacté chaque personne.
--
-- L'information existe depuis 013 — contact_interactions.created_by — mais
-- elle n'était visible qu'en ouvrant une fiche. Or c'est précisément ce
-- qu'on veut savoir AVANT d'écrire à quelqu'un, pas après.
--
-- search_contacts() renvoie donc, pour chaque ligne : le dernier à avoir
-- contacté la personne, quand, par quel canal, combien de démarches en
-- tout, et qui en est responsable.

begin;

-- Le type de retour change : il faut supprimer avant de recréer.
drop function if exists public.search_contacts(text, text, boolean, int, int);

create function public.search_contacts(
  q                text        default null,
  status_filter    text        default null,
  only_null_status boolean     default false,
  contacted_by     uuid        default null,   -- fiches démarchées par cette personne
  only_uncontacted boolean     default false,  -- fiches que personne n'a jamais démarchées
  lim              int         default 50,
  off              int         default 0
)
returns table (
  contact            jsonb,
  total              bigint,
  assignee_id        uuid,
  assignee_nom       text,
  last_contact_at    timestamptz,
  last_contact_by    uuid,
  last_contact_nom   text,
  last_channel       text,
  nb_interactions    bigint
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with filtre as (
    select c.id, c.nom, c.prenom, count(*) over () as total
    from public.contacts c
    where (
        q is null or btrim(q) = ''
        -- Un seul prédicat sur une seule colonne indexée : c'est ce qui
        -- laisse le planificateur choisir le GIN trigramme (cf. 016).
        or c.search_blob like '%' || public.immutable_unaccent(lower(btrim(q))) || '%'
      )
      and (not only_null_status or c.status is null)
      and (status_filter is null or c.status = status_filter)
      and (
        contacted_by is null
        or exists (select 1 from public.contact_interactions i
                   where i.contact_id = c.id and i.created_by = contacted_by)
      )
      and (
        not only_uncontacted
        or not exists (select 1 from public.contact_interactions i where i.contact_id = c.id)
      )
    order by c.nom, c.prenom
    limit lim offset off
  )
  -- Les jointures d'enrichissement viennent APRÈS la limite : elles ne
  -- portent que sur les cinquante lignes affichées, jamais sur 15 737.
  select
    to_jsonb(c.*)                                             as contact,
    f.total,
    a.assigned_to                                             as assignee_id,
    nullif(btrim(coalesce(pa.prenom,'') || ' ' || coalesce(pa.nom,'')), '') as assignee_nom,
    li.occurred_at                                            as last_contact_at,
    li.created_by                                             as last_contact_by,
    nullif(btrim(coalesce(pi.prenom,'') || ' ' || coalesce(pi.nom,'')), '') as last_contact_nom,
    li.channel                                                as last_channel,
    coalesce(ni.n, 0)                                         as nb_interactions
  from filtre f
  join public.contacts c on c.id = f.id
  left join public.contact_assignments a
         on a.contact_id = c.id and a.released_at is null
  left join public.profiles pa on pa.id = a.assigned_to
  left join lateral (
    select i.occurred_at, i.created_by, i.channel
    from public.contact_interactions i
    where i.contact_id = c.id
    order by i.occurred_at desc
    limit 1
  ) li on true
  left join public.profiles pi on pi.id = li.created_by
  left join lateral (
    select count(*) as n from public.contact_interactions i where i.contact_id = c.id
  ) ni on true
  order by c.nom, c.prenom;
$$;

grant execute on function public.search_contacts(text, text, boolean, uuid, boolean, int, int) to authenticated;

-- Qui a démarché qui, pour les compteurs de l'annuaire et le tableau de bord.
create or replace function public.outreach_summary()
returns table (
  membre_id     uuid,
  membre_nom    text,
  contacts_touches bigint,
  demarches     bigint,
  derniere      timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select
    p.id,
    nullif(btrim(coalesce(p.prenom,'') || ' ' || coalesce(p.nom,'')), ''),
    count(distinct i.contact_id),
    count(*),
    max(i.occurred_at)
  from public.contact_interactions i
  join public.profiles p on p.id = i.created_by
  group by p.id, p.prenom, p.nom
  order by count(distinct i.contact_id) desc;
$$;

grant execute on function public.outreach_summary() to authenticated;

-- Combien de fiches ont été démarchées, tous membres confondus.
create or replace function public.contact_status_counts()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select
    coalesce(jsonb_object_agg(coalesce(status, '__null__'), n), '{}'::jsonb)
    || jsonb_build_object(
         '__total__',     (select count(*) from public.contacts),
         '__contactes__', (select count(distinct contact_id) from public.contact_interactions)
       )
  from (select status, count(*) as n from public.contacts group by status) s;
$$;

commit;

do $$ begin raise notice '  ✓ 019_directory_outreach.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  020_prospection_stats.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/020_prospection_stats.sql
-- Lecture de la progression de la prospection, globale et par membre.
--
-- Règle d'attribution, une fois pour toutes : un contact est rattaché à
-- l'auteur de sa DERNIÈRE démarche. C'est la lecture la plus juste — celui
-- qui a repris un contact délaissé en porte l'état courant — et la seule
-- qui ne compte jamais deux fois la même fiche.
--
-- Tout est agrégé en base : l'interface ne rapatrie pas 15 737 lignes pour
-- compter dessus.

begin;

create or replace function public.prospection_by_member()
returns table (
  membre_id          uuid,
  membre_nom         text,
  role_code          text,
  demarches          bigint,   -- nombre d'actions effectuées
  contacts_touches   bigint,   -- fiches dont il porte la dernière démarche
  en_cours           bigint,   -- contacté ou relancé
  en_discussion      bigint,
  rdv                bigint,
  convertis          bigint,
  perdus             bigint,   -- refusé ou sans réponse
  relances_en_retard bigint,
  derniere_activite  timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with derniere as (
    select distinct on (i.contact_id) i.contact_id, i.created_by
    from public.contact_interactions i
    order by i.contact_id, i.occurred_at desc
  ),
  volume as (
    select created_by, count(*) as n, max(occurred_at) as derniere
    from public.contact_interactions
    group by created_by
  )
  select
    p.id,
    nullif(btrim(coalesce(p.prenom, '') || ' ' || coalesce(p.nom, '')), ''),
    p.role,
    coalesce(v.n, 0),
    count(d.contact_id),
    count(*) filter (where c.status in ('contacte', 'relance')),
    count(*) filter (where c.status = 'en_discussion'),
    count(*) filter (where c.status = 'rdv_planifie'),
    count(*) filter (where c.status = 'converti'),
    count(*) filter (where c.status in ('refuse', 'sans_reponse')),
    count(*) filter (where c.next_action_at < current_date and c.status not in ('converti', 'refuse')),
    v.derniere
  from public.profiles p
  left join derniere d on d.created_by = p.id
  left join public.contacts c on c.id = d.contact_id
  left join volume   v on v.created_by = p.id
  group by p.id, p.prenom, p.nom, p.role, v.n, v.derniere
  -- Tout le bureau apparaît, même à zéro : une ligne vide est une
  -- information, pas un trou à masquer.
  order by coalesce(v.n, 0) desc, p.nom;
$$;

grant execute on function public.prospection_by_member() to authenticated;


-- L'entonnoir global, dans l'ordre du pipeline.
create or replace function public.prospection_funnel()
returns table (code text, label text, rank int, n bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select s.code, s.label, s.rank, count(c.id)
  from public.prospect_statuses s
  left join public.contacts c on c.status = s.code
  group by s.code, s.label, s.rank
  order by s.rank;
$$;

grant execute on function public.prospection_funnel() to authenticated;


-- Le rythme, semaine par semaine. Les semaines sans activité sont générées
-- plutôt qu'omises : un trou dans l'effort doit se voir.
create or replace function public.prospection_activity(semaines int default 12)
returns table (semaine date, demarches bigint, membres_actifs bigint, contacts_touches bigint)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with bornes as (
    select generate_series(
      date_trunc('week', current_date)::date - ((greatest(semaines, 1) - 1) * 7),
      date_trunc('week', current_date)::date,
      interval '7 days'
    )::date as semaine
  )
  select
    b.semaine,
    count(i.id),
    count(distinct i.created_by),
    count(distinct i.contact_id)
  from bornes b
  left join public.contact_interactions i
         on date_trunc('week', i.occurred_at)::date = b.semaine
  group by b.semaine
  order by b.semaine;
$$;

grant execute on function public.prospection_activity(int) to authenticated;


-- Les chiffres de tête, en un appel.
create or replace function public.prospection_overview()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'contacts_total',     (select count(*) from public.contacts),
    'contacts_touches',   (select count(distinct contact_id) from public.contact_interactions),
    'demarches',          (select count(*) from public.contact_interactions),
    'en_discussion',      (select count(*) from public.contacts where status in ('en_discussion', 'rdv_planifie')),
    'convertis',          (select count(*) from public.contacts where status = 'converti'),
    'relances_en_retard', (select count(*) from public.contacts
                            where next_action_at < current_date
                              and status not in ('converti', 'refuse')),
    'membres_actifs_30j', (select count(distinct created_by) from public.contact_interactions
                            where occurred_at > now() - interval '30 days'),
    'demarches_30j',      (select count(*) from public.contact_interactions
                            where occurred_at > now() - interval '30 days')
  );
$$;

grant execute on function public.prospection_overview() to authenticated;

commit;

do $$ begin raise notice '  ✓ 020_prospection_stats.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  021_segments.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/021_segments.sql
-- Segmentation de l'annuaire — « trier les contacts en fonction des
-- rôles/entreprises » (todo.md).
--
-- Le problème réel : 15 736 fiches jamais démarchées. Le goulot n'est pas
-- de contacter, c'est de CHOISIR qui. Les champs s'y prêtent — la promotion
-- est renseignée à 100 %, le diplôme ne compte que 67 valeurs distinctes.
--
-- Un segment est un jeu de critères ENREGISTRÉ, pas une liste figée : il se
-- recalcule à chaque ouverture, donc un contact enrichi demain y entre sans
-- qu'on y touche. Pour travailler une campagne, on en verse le résultat
-- dans une liste de prospection, qui elle porte un état par contact.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Filtrage par critères
--    Un seul paramètre jsonb plutôt que quinze paramètres nommés : la
--    liste des critères va continuer de s'allonger, et un segment
--    enregistré doit pouvoir stocker exactement ce qu'on a filtré.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.contacts_matching(criteria jsonb default '{}'::jsonb)
returns setof public.contacts
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select c.*
  from public.contacts c
  where
    -- Texte libre, sur la colonne de recherche indexée (016).
    (coalesce(btrim(criteria->>'q'), '') = ''
     or c.search_blob like '%' || public.immutable_unaccent(lower(btrim(criteria->>'q'))) || '%')

    -- Promotion : bornes incluses, indépendantes l'une de l'autre.
    and (criteria->>'promo_min' is null or c.annee_obtention_diplome >= (criteria->>'promo_min')::int)
    and (criteria->>'promo_max' is null or c.annee_obtention_diplome <= (criteria->>'promo_max')::int)

    -- Listes de valeurs : correspondance partielle, parce que les libellés
    -- saisis à la main varient (« Total », « TotalEnergies », « TOTAL SA »).
    and (criteria->'entreprises' is null or jsonb_array_length(criteria->'entreprises') = 0
         or c.entreprise_actuelle ilike any (
              select '%' || x || '%' from jsonb_array_elements_text(criteria->'entreprises') x))
    and (criteria->'diplomes' is null or jsonb_array_length(criteria->'diplomes') = 0
         or c.diplomes ilike any (
              select '%' || x || '%' from jsonb_array_elements_text(criteria->'diplomes') x))
    and (criteria->'villes' is null or jsonb_array_length(criteria->'villes') = 0
         or c.ville ilike any (
              select '%' || x || '%' from jsonb_array_elements_text(criteria->'villes') x))
    and (criteria->'postes' is null or jsonb_array_length(criteria->'postes') = 0
         or c.titre_poste ilike any (
              select '%' || x || '%' from jsonb_array_elements_text(criteria->'postes') x))
    and (criteria->'pays' is null or jsonb_array_length(criteria->'pays') = 0
         or c.pays ilike any (
              select '%' || x || '%' from jsonb_array_elements_text(criteria->'pays') x))

    -- État de prospection.
    and (criteria->'statuts' is null or jsonb_array_length(criteria->'statuts') = 0
         or c.status = any (select jsonb_array_elements_text(criteria->'statuts')))
    and (coalesce((criteria->>'sans_statut')::boolean, false) = false or c.status is null)

    -- Qui a démarché, ou personne.
    and (criteria->>'demarche_par' is null
         or exists (select 1 from public.contact_interactions i
                    where i.contact_id = c.id and i.created_by = (criteria->>'demarche_par')::uuid))
    and (coalesce((criteria->>'jamais_demarche')::boolean, false) = false
         or not exists (select 1 from public.contact_interactions i where i.contact_id = c.id))

    -- Joignabilité : sans LinkedIn ni e-mail, une fiche n'est pas actionnable.
    and (coalesce((criteria->>'avec_linkedin')::boolean, false) = false or c.linkedin_slug is not null)
    and (coalesce((criteria->>'avec_email')::boolean, false) = false or c.email_norm is not null)

    -- Appartenance à une campagne.
    and (criteria->>'dans_liste' is null
         or exists (select 1 from public.prospecting_list_contacts p
                    where p.contact_id = c.id and p.list_id = (criteria->>'dans_liste')::uuid))
    and (criteria->>'hors_liste' is null
         or not exists (select 1 from public.prospecting_list_contacts p
                        where p.contact_id = c.id and p.list_id = (criteria->>'hors_liste')::uuid))

    -- Le « ne plus contacter » n'est jamais dans un segment de prospection,
    -- sauf à le demander explicitement.
    and (coalesce((criteria->>'inclure_exclus')::boolean, false) = true or c.do_not_contact = false);
$$;

grant execute on function public.contacts_matching(jsonb) to authenticated;

-- Combien de fiches, sans les rapatrier : c'est ce qu'affiche l'aperçu
-- pendant qu'on règle les curseurs.
create or replace function public.count_contacts(criteria jsonb default '{}'::jsonb)
returns bigint
language sql
stable
security invoker
set search_path = public, pg_temp
as $$ select count(*) from public.contacts_matching(criteria); $$;

grant execute on function public.count_contacts(jsonb) to authenticated;

-- Une page de résultats, enrichie comme l'annuaire (019).
create or replace function public.search_segment(
  criteria jsonb default '{}'::jsonb,
  lim int default 50,
  off int default 0
)
returns table (
  contact jsonb, total bigint,
  last_contact_at timestamptz, last_contact_by uuid, last_contact_nom text,
  last_channel text, nb_interactions bigint
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with page as (
    select m.id, m.nom, m.prenom, count(*) over () as total
    from public.contacts_matching(criteria) m
    order by m.nom, m.prenom
    limit lim offset off
  )
  select to_jsonb(c.*), p.total,
         li.occurred_at, li.created_by,
         nullif(btrim(coalesce(pr.prenom,'') || ' ' || coalesce(pr.nom,'')), ''),
         li.channel, coalesce(ni.n, 0)
  from page p
  join public.contacts c on c.id = p.id
  left join lateral (
    select i.occurred_at, i.created_by, i.channel from public.contact_interactions i
    where i.contact_id = c.id order by i.occurred_at desc limit 1
  ) li on true
  left join public.profiles pr on pr.id = li.created_by
  left join lateral (
    select count(*) n from public.contact_interactions i where i.contact_id = c.id
  ) ni on true
  order by c.nom, c.prenom;
$$;

grant execute on function public.search_segment(jsonb, int, int) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 2. De quoi construire les filtres
--    Les valeurs réellement présentes, avec leur poids : proposer
--    « Mines Paris » quand 400 fiches le portent vaut mieux qu'un champ
--    texte vide où l'on devine l'orthographe.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.contact_facets(lim int default 25)
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'promo', (select jsonb_build_object(
                'min', min(annee_obtention_diplome),
                'max', max(annee_obtention_diplome))
              from public.contacts where annee_obtention_diplome is not null),
    'diplomes',    (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                      select jsonb_build_object('valeur', diplomes, 'n', count(*)) x
                      from public.contacts where diplomes is not null
                      group by diplomes order by count(*) desc limit lim) t),
    'entreprises', (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                      select jsonb_build_object('valeur', entreprise_actuelle, 'n', count(*)) x
                      from public.contacts where entreprise_actuelle is not null
                      group by entreprise_actuelle order by count(*) desc limit lim) t),
    'villes',      (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                      select jsonb_build_object('valeur', ville, 'n', count(*)) x
                      from public.contacts where ville is not null
                      group by ville order by count(*) desc limit lim) t),
    'pays',        (select coalesce(jsonb_agg(x), '[]'::jsonb) from (
                      select jsonb_build_object('valeur', pays, 'n', count(*)) x
                      from public.contacts where pays is not null
                      group by pays order by count(*) desc limit lim) t)
  );
$$;

grant execute on function public.contact_facets(int) to authenticated;

-- 016 avait supprimé ces index parce que search_contacts les noyait dans un
-- OR sur cinq colonnes. La segmentation filtre chaque champ SÉPARÉMENT, et
-- là l'index sert : on les remet, pour ce nouvel usage.
create index if not exists contacts_entreprise_trgm_idx on public.contacts using gin (entreprise_actuelle gin_trgm_ops);
create index if not exists contacts_ville_trgm_idx      on public.contacts using gin (ville gin_trgm_ops);
create index if not exists contacts_diplomes_trgm_idx   on public.contacts using gin (diplomes gin_trgm_ops);
create index if not exists contacts_promo_idx           on public.contacts (annee_obtention_diplome);


-- ─────────────────────────────────────────────────────────────────────
-- 3. Segments enregistrés
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.segments (
  id          uuid        primary key default gen_random_uuid(),
  name        text        not null check (btrim(name) <> ''),
  description text,
  criteria    jsonb       not null default '{}'::jsonb,
  partage     boolean     not null default true,   -- visible par tous les membres
  created_by  uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz,
  updated_by  uuid        references public.profiles(id) on delete set null
);

create index if not exists segments_author_idx on public.segments (created_by);

drop trigger if exists touch_updated on public.segments;
create trigger touch_updated before update on public.segments
  for each row execute function public.touch_updated();

alter table public.segments enable row level security;

drop policy if exists "segments: select" on public.segments;
drop policy if exists "segments: insert" on public.segments;
drop policy if exists "segments: update" on public.segments;
drop policy if exists "segments: delete" on public.segments;

create policy "segments: select" on public.segments
  for select to authenticated using (partage or created_by = auth.uid());

create policy "segments: insert" on public.segments
  for insert to authenticated with check (auth.uid() = created_by);

create policy "segments: update" on public.segments
  for update to authenticated
  using      (created_by = auth.uid() or public.has_perm('lists.manage_all'))
  with check (created_by = auth.uid() or public.has_perm('lists.manage_all'));

create policy "segments: delete" on public.segments
  for delete to authenticated
  using (created_by = auth.uid() or public.has_perm('lists.manage_all'));


-- Verser un segment dans une campagne : c'est là que le dynamique devient
-- du travail, chaque contact recevant son état propre.
create or replace function public.segment_to_list(p_segment uuid, p_list uuid)
returns int
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare crit jsonb; n int;
begin
  select criteria into crit from public.segments where id = p_segment;
  if crit is null then
    raise exception 'Segment introuvable' using errcode = 'P0002';
  end if;

  with ajoutes as (
    insert into public.prospecting_list_contacts (list_id, contact_id, added_by, status)
    select p_list, m.id, auth.uid(), 'a_contacter'
    from public.contacts_matching(crit) m
    on conflict (list_id, contact_id) do nothing
    returning 1
  )
  select count(*) into n from ajoutes;

  return n;
end;
$$;

grant execute on function public.segment_to_list(uuid, uuid) to authenticated;

commit;

do $$ begin raise notice '  ✓ 021_segments.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  022_user_ai_keys.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/022_user_ai_keys.sql
-- Clé d'API Gemini de chaque membre, pour rédiger les textes du CE.
--
-- Chaque membre utilise SA clé (Réglages > Intelligence artificielle) : les
-- quotas et la facturation sont les siens, le bureau ne paie rien.
--
-- La clé est chiffrée par le backend (Fernet, secret AI_KEYS_SECRET) AVANT
-- d'arriver ici : un export de la base ou un accès à l'éditeur SQL ne donne
-- que du texte illisible. Aucune policy n'est créée volontairement : ni le
-- navigateur ni un autre membre ne peuvent lire cette table, même la sienne.
-- Seul le backend (clé service-role) y accède, et ne renvoie jamais la clé.

begin;

create table if not exists public.user_ai_keys (
  user_id       uuid        primary key references public.profiles(id) on delete cascade,
  provider      text        not null default 'gemini' check (provider in ('gemini')),
  key_encrypted text        not null,
  -- Quatre derniers caractères, pour que le membre reconnaisse sa clé.
  key_hint      text        not null,
  updated_at    timestamptz not null default now()
);

alter table public.user_ai_keys enable row level security;

revoke all on public.user_ai_keys from anon, authenticated;

commit;

do $$ begin raise notice '  ✓ 022_user_ai_keys.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  023_mission_archive.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/023_mission_archive.sql
-- Archives : chaque convention d'étude enregistrée devient une mission
-- archivée, rangée dans la catégorie « convention_etude ».
--
-- La catégorie dit d'où vient la mission ; le statut 'archived' (déjà
-- prévu en 002) dit qu'elle est rangée. Une mission créée à la main reste
-- 'mission'.

alter table public.missions
  add column if not exists category text not null default 'mission'
  check (category in ('mission', 'convention_etude'));

create index if not exists missions_archive_idx
  on public.missions (category, created_at desc)
  where status = 'archived';

-- Une convention = une mission. Enregistrer deux fois la même convention
-- met à jour la même mission : le backend s'appuie sur cette unicité.
create unique index if not exists ce_documents_mission_uidx
  on public.ce_documents (mission_id)
  where mission_id is not null;

notify pgrst, 'reload schema';

do $$ begin raise notice '  ✓ 023_mission_archive.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  022_notebook_pages.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/022_notebook_pages.sql
-- Carnets façon Notion : des pages imbriquées, éditées à plusieurs en temps réel.
--
-- Jusqu'ici un carnet n'était qu'un fil de notes en texte brut et une liste
-- de todos. Il devient un espace : il garde sa portée et ses invités (018),
-- donc tout ce qui suit hérite des mêmes règles de lecture et d'écriture,
-- et contient désormais une arborescence de pages.
--
-- Le contenu d'une page est un document Yjs (CRDT) : deux personnes qui
-- tapent en même temps ne s'écrasent jamais. On ne le stocke pas comme un
-- seul blob réécrit à chaque frappe — deux sauvegardes concurrentes se
-- marcheraient dessus — mais comme un journal de mises à jour en ajout
-- seul (notebook_page_updates). Rejouer le journal donne le document ;
-- l'ordre et les doublons n'ont pas d'importance, c'est la propriété même
-- d'un CRDT. Les clients compactent le journal quand il s'allonge.
--
-- Contient aussi un correctif de sécurité sur notebooks_overview, voir §6.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Pages
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.notebook_pages (
  id           uuid        primary key default gen_random_uuid(),
  notebook_id  uuid        not null references public.notebooks(id) on delete cascade,
  parent_id    uuid        references public.notebook_pages(id) on delete cascade,
  title        text        not null default '',
  icon         text,                          -- un emoji
  cover        text,                          -- clé d'un dégradé prédéfini
  position     double precision not null default 0,   -- ordre entre sœurs, fractionnaire
  -- Instantané en texte brut du document, tenu à jour par les clients.
  -- Ne sert qu'à chercher et à résumer : la vérité est dans le journal Yjs.
  content_text text        not null default '',
  mentions     uuid[]      not null default '{}',
  -- Contenu initial en blocs BlockNote, consommé une seule fois par le
  -- premier client qui ouvre la page (reprise des anciennes notes).
  seed         jsonb,
  trashed_at   timestamptz,
  trashed_by   uuid        references public.profiles(id) on delete set null,
  created_by   uuid        references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz,
  updated_by   uuid        references public.profiles(id) on delete set null,
  search_blob  text generated always as (
    public.immutable_unaccent(lower(coalesce(title, '') || ' ' || coalesce(content_text, '')))
  ) stored,
  check (parent_id is distinct from id)
);

create index if not exists notebook_pages_tree_idx     on public.notebook_pages (notebook_id, parent_id, position) where trashed_at is null;
create index if not exists notebook_pages_trash_idx    on public.notebook_pages (notebook_id, trashed_at) where trashed_at is not null;
create index if not exists notebook_pages_mentions_idx on public.notebook_pages using gin (mentions);
create index if not exists notebook_pages_search_idx   on public.notebook_pages using gin (search_blob gin_trgm_ops);

drop trigger if exists touch_updated on public.notebook_pages;
create trigger touch_updated before update on public.notebook_pages
  for each row execute function public.touch_updated();

-- Une page ne change pas de carnet (ses droits en dépendent), son parent
-- est dans le même carnet, et on ne la range pas dans sa propre descendance.
create or replace function public.notebook_pages_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.notebook_id <> old.notebook_id then
    raise exception 'Une page ne change pas de carnet' using errcode = '23514';
  end if;

  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) then
    if not exists (select 1 from public.notebook_pages
                   where id = new.parent_id and notebook_id = new.notebook_id) then
      raise exception 'La page parente n''est pas dans ce carnet' using errcode = '23514';
    end if;

    if tg_op = 'UPDATE' and exists (
      with recursive ascendants(id, parent_id) as (
        select id, parent_id from public.notebook_pages where id = new.parent_id
        union all
        select p.id, p.parent_id from public.notebook_pages p
        join ascendants a on p.id = a.parent_id
      )
      select 1 from ascendants where id = new.id
    ) then
      raise exception 'Une page ne peut pas être rangée dans l''une de ses sous-pages' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists notebook_pages_guard on public.notebook_pages;
create trigger notebook_pages_guard before insert or update on public.notebook_pages
  for each row execute function public.notebook_pages_guard();


-- ─────────────────────────────────────────────────────────────────────
-- 2. Journal Yjs
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.notebook_page_updates (
  id          bigint      generated always as identity primary key,
  page_id     uuid        not null references public.notebook_pages(id) on delete cascade,
  -- Recopié depuis la page par trigger : la RLS lit une colonne au lieu
  -- d'une jointure par ligne.
  notebook_id uuid        not null references public.notebooks(id) on delete cascade,
  data        text        not null,           -- mise à jour Yjs, en base64
  created_by  uuid        references public.profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

create index if not exists notebook_page_updates_page_idx on public.notebook_page_updates (page_id, id);

create or replace function public.notebook_page_updates_fill()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  select notebook_id into new.notebook_id from public.notebook_pages where id = new.page_id;
  if new.notebook_id is null then
    raise exception 'Page inconnue' using errcode = '23503';
  end if;
  return new;
end;
$$;

drop trigger if exists notebook_page_updates_fill on public.notebook_page_updates;
create trigger notebook_page_updates_fill before insert on public.notebook_page_updates
  for each row execute function public.notebook_page_updates_fill();


-- ─────────────────────────────────────────────────────────────────────
-- 3. RLS : tout hérite de la portée du carnet
-- ─────────────────────────────────────────────────────────────────────

alter table public.notebook_pages        enable row level security;
alter table public.notebook_page_updates enable row level security;

drop policy if exists "notebook_pages: select" on public.notebook_pages;
drop policy if exists "notebook_pages: insert" on public.notebook_pages;
drop policy if exists "notebook_pages: update" on public.notebook_pages;
drop policy if exists "notebook_pages: delete" on public.notebook_pages;

create policy "notebook_pages: select" on public.notebook_pages
  for select to authenticated using (public.can_read_notebook(notebook_id));

create policy "notebook_pages: insert" on public.notebook_pages
  for insert to authenticated
  with check (auth.uid() = created_by and public.can_write_notebook(notebook_id));

create policy "notebook_pages: update" on public.notebook_pages
  for update to authenticated
  using      (public.can_write_notebook(notebook_id))
  with check (public.can_write_notebook(notebook_id));

-- Mettre à la corbeille est une mise à jour, ouverte à tout rédacteur.
-- Effacer pour de bon reste à l'auteur de la page, à celui du carnet, ou
-- au bureau : on ne perd pas le travail d'un autre par erreur.
create policy "notebook_pages: delete" on public.notebook_pages
  for delete to authenticated
  using (
    public.can_write_notebook(notebook_id)
    and (
      created_by = auth.uid()
      or exists (select 1 from public.notebooks n where n.id = notebook_id and n.created_by = auth.uid())
      or public.has_perm('admin.full')
    )
  );

drop policy if exists "notebook_page_updates: select" on public.notebook_page_updates;
drop policy if exists "notebook_page_updates: insert" on public.notebook_page_updates;
drop policy if exists "notebook_page_updates: delete" on public.notebook_page_updates;

create policy "notebook_page_updates: select" on public.notebook_page_updates
  for select to authenticated using (public.can_read_notebook(notebook_id));

create policy "notebook_page_updates: insert" on public.notebook_page_updates
  for insert to authenticated with check (public.can_write_notebook(notebook_id));

-- La compaction remplace N lignes par une seule qui les contient toutes.
create policy "notebook_page_updates: delete" on public.notebook_page_updates
  for delete to authenticated using (public.can_write_notebook(notebook_id));


-- ─────────────────────────────────────────────────────────────────────
-- 4. Fonctions
-- ─────────────────────────────────────────────────────────────────────

-- Contenu initial d'une page, rendu une seule fois. Le verrou de ligne
-- garantit qu'à deux ouvertures simultanées, une seule reçoit le contenu :
-- sans ça, la reprise serait insérée deux fois dans le document.
create or replace function public.take_page_seed(p uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare s jsonb;
begin
  select seed into s from public.notebook_pages
   where id = p and seed is not null
   for update;
  if s is null then
    return null;
  end if;
  update public.notebook_pages set seed = null where id = p;
  return s;
end;
$$;

-- Corbeille : la page et toute sa descendance, marquées au même instant.
-- Restaurer ne ramène que ce qui est parti avec elle — une sous-page jetée
-- avant reste à la corbeille. Si le parent est lui-même à la corbeille, la
-- page revient à la racine plutôt que de rester invisible.
create or replace function public.set_page_trashed(p uuid, trashed boolean)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare instant timestamptz;
begin
  if trashed then
    with recursive sous(id) as (
      select id from public.notebook_pages where id = p
      union all
      select c.id from public.notebook_pages c join sous s on c.parent_id = s.id
    )
    update public.notebook_pages
       set trashed_at = now(), trashed_by = auth.uid()
     where id in (select id from sous) and trashed_at is null;
  else
    select trashed_at into instant from public.notebook_pages where id = p;
    if instant is null then
      return;
    end if;
    with recursive sous(id) as (
      select id from public.notebook_pages where id = p
      union all
      select c.id from public.notebook_pages c join sous s on c.parent_id = s.id
    )
    update public.notebook_pages
       set trashed_at = null, trashed_by = null
     where id in (select id from sous) and trashed_at = instant;

    update public.notebook_pages pg
       set parent_id = null
     where pg.id = p
       and exists (select 1 from public.notebook_pages par
                   where par.id = pg.parent_id and par.trashed_at is not null);
  end if;
end;
$$;

grant execute on function public.take_page_seed(uuid), public.set_page_trashed(uuid, boolean) to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 5. Modèles de pages enregistrés par les membres
--    (les modèles de base — compte rendu, passation… — sont dans le code)
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.page_templates (
  id          uuid        primary key default gen_random_uuid(),
  title       text        not null check (btrim(title) <> ''),
  icon        text,
  description text,
  content     jsonb       not null default '[]',   -- blocs BlockNote
  created_by  uuid        references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

alter table public.page_templates enable row level security;

drop policy if exists "page_templates: select" on public.page_templates;
drop policy if exists "page_templates: insert" on public.page_templates;
drop policy if exists "page_templates: delete" on public.page_templates;

create policy "page_templates: select" on public.page_templates
  for select to authenticated using (true);
create policy "page_templates: insert" on public.page_templates
  for insert to authenticated with check (auth.uid() = created_by);
create policy "page_templates: delete" on public.page_templates
  for delete to authenticated using (auth.uid() = created_by or public.has_perm('admin.full'));


-- ─────────────────────────────────────────────────────────────────────
-- 6. Rattachements, et correctif de notebooks_overview
-- ─────────────────────────────────────────────────────────────────────

-- La page d'où vient une tâche : « Mes tâches » peut y renvoyer.
alter table public.tasks add column if not exists page_id uuid references public.notebook_pages(id) on delete set null;
create index if not exists tasks_page_idx on public.tasks (page_id) where page_id is not null;

-- CORRECTIF DE SÉCURITÉ. La vue de 018 était créée sans security_invoker :
-- une vue s'exécute alors avec les droits de son propriétaire et ignore la
-- RLS des tables. Tout membre pouvait lire titre et description de TOUS
-- les carnets, privés et de bureau compris, alors que l'interface croyait
-- le filtrage fait en base.
drop view if exists public.notebooks_overview;
create view public.notebooks_overview
  with (security_invoker = true)
as
  select n.*,
         p.prenom  as auteur_prenom,
         p.nom     as auteur_nom,
         (select count(*) from public.notes nt
           where nt.entity_type = 'notebook' and nt.entity_id = n.id)          as nb_notes,
         (select count(*) from public.tasks t
           where t.notebook_id = n.id and t.status not in ('termine','annule'))  as nb_todos_ouverts,
         (select count(*) from public.tasks t where t.notebook_id = n.id)      as nb_todos,
         (select count(*) from public.notebook_pages pg
           where pg.notebook_id = n.id and pg.trashed_at is null)               as nb_pages,
         greatest(
           n.updated_at,
           (select max(nt.created_at) from public.notes nt
             where nt.entity_type = 'notebook' and nt.entity_id = n.id),
           (select max(coalesce(pg.updated_at, pg.created_at)) from public.notebook_pages pg
             where pg.notebook_id = n.id and pg.trashed_at is null),
           n.created_at
         ) as derniere_activite
  from public.notebooks n
  left join public.profiles p on p.id = n.created_by;

grant select on public.notebooks_overview to authenticated;


-- ─────────────────────────────────────────────────────────────────────
-- 7. Temps réel : canaux privés « page:<id> » et « notebook:<id> »
--    Sans ces règles, n'importe qui muni de la clé publique pourrait
--    écouter une page dont il devine l'identifiant.
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.can_use_notebook_topic(topic text, writing boolean)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  genre text := split_part(topic, ':', 1);
  cible uuid;
  carnet uuid;
begin
  begin
    cible := split_part(topic, ':', 2)::uuid;
  exception when others then
    return false;
  end;

  if genre = 'notebook' then
    carnet := cible;
  elsif genre = 'page' then
    select notebook_id into carnet from public.notebook_pages where id = cible;
  else
    return false;
  end if;

  if carnet is null then
    return false;
  end if;
  return case when writing then public.can_write_notebook(carnet)
              else public.can_read_notebook(carnet) end;
end;
$$;

revoke all on function public.can_use_notebook_topic(text, boolean) from public, anon;
grant execute on function public.can_use_notebook_topic(text, boolean) to authenticated;

drop policy if exists "carnets: écouter" on realtime.messages;
drop policy if exists "carnets: émettre" on realtime.messages;

create policy "carnets: écouter" on realtime.messages
  for select to authenticated
  using (
    extension in ('broadcast', 'presence')
    and public.can_use_notebook_topic((select realtime.topic()), false)
  );

-- Signaler sa présence suffit de pouvoir lire ; diffuser des modifications
-- exige de pouvoir écrire.
create policy "carnets: émettre" on realtime.messages
  for insert to authenticated
  with check (
    (extension = 'presence'  and public.can_use_notebook_topic((select realtime.topic()), false))
    or (extension = 'broadcast' and public.can_use_notebook_topic((select realtime.topic()), true))
  );


-- ─────────────────────────────────────────────────────────────────────
-- 8. Fichiers (images collées dans les pages)
--    Seau privé : chemin « <carnet>/<page>/<fichier> », lecture et dépôt
--    selon la portée du carnet, affichage par URL signée.
-- ─────────────────────────────────────────────────────────────────────

insert into storage.buckets (id, name, public, file_size_limit)
values ('carnets', 'carnets', false, 10485760)
on conflict (id) do nothing;

create or replace function public.notebook_of_path(path text)
returns uuid
language plpgsql
immutable
set search_path = public, pg_temp
as $$
begin
  return split_part(path, '/', 1)::uuid;
exception when others then
  return null;
end;
$$;

drop policy if exists "carnets: lire les fichiers"     on storage.objects;
drop policy if exists "carnets: déposer des fichiers"  on storage.objects;
drop policy if exists "carnets: supprimer ses fichiers" on storage.objects;

create policy "carnets: lire les fichiers" on storage.objects
  for select to authenticated
  using (bucket_id = 'carnets' and public.can_read_notebook(public.notebook_of_path(name)));

create policy "carnets: déposer des fichiers" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'carnets' and public.can_write_notebook(public.notebook_of_path(name)));

-- owner_id (texte) et non owner (uuid) : Supabase a déprécié le second.
create policy "carnets: supprimer ses fichiers" on storage.objects
  for delete to authenticated
  using (bucket_id = 'carnets' and owner_id = (select auth.uid())::text);


-- ─────────────────────────────────────────────────────────────────────
-- 9. Reprise des anciennes notes
--    Chaque carnet qui avait un fil de notes reçoit une page qui le
--    contient, auteur et date compris. Les lignes de `notes` ne sont PAS
--    supprimées : si la reprise déplaisait, rien n'est perdu.
-- ─────────────────────────────────────────────────────────────────────

insert into public.notebook_pages (notebook_id, title, icon, position, seed, content_text, created_by, created_at)
select n.id,
       'Notes reprises de l''ancien fil',
       '🗒️',
       -1,
       (
         -- Trois blocs par note : en-tête (auteur · date), texte, ligne vide.
         -- Les épinglées d'abord, puis de la plus récente à la plus ancienne.
         select jsonb_agg(x.b order by nt.pinned desc, nt.created_at desc, nt.id, x.sous)
           from public.notes nt
           left join public.profiles au on au.id = nt.created_by
           cross join lateral (values
             (1, jsonb_build_object(
                   'type', 'paragraph',
                   'content', jsonb_build_array(
                     jsonb_build_object('type', 'text',
                       'text', case when nt.pinned then '📌 ' else '' end
                               || coalesce(nullif(btrim(coalesce(au.prenom, '') || ' ' || coalesce(au.nom, '')), ''), 'Anonyme'),
                       'styles', jsonb_build_object('bold', true)),
                     jsonb_build_object('type', 'text',
                       'text', ' · ' || to_char(nt.created_at at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI'),
                       'styles', jsonb_build_object('textColor', 'gray'))
                   ))),
             (2, jsonb_build_object(
                   'type', 'paragraph',
                   'content', jsonb_build_array(
                     jsonb_build_object('type', 'text', 'text', nt.content, 'styles', '{}'::jsonb)))),
             (3, jsonb_build_object('type', 'paragraph', 'content', '[]'::jsonb))
           ) as x(sous, b)
          where nt.entity_type = 'notebook' and nt.entity_id = n.id
       ),
       (select string_agg(nt.content, E'\n' order by nt.created_at desc)
          from public.notes nt where nt.entity_type = 'notebook' and nt.entity_id = n.id),
       n.created_by,
       now()
from public.notebooks n
where exists (select 1 from public.notes nt where nt.entity_type = 'notebook' and nt.entity_id = n.id)
  and not exists (select 1 from public.notebook_pages pg
                  where pg.notebook_id = n.id and pg.title = 'Notes reprises de l''ancien fil');

commit;

do $$ begin raise notice '  ✓ 022_notebook_pages.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  023_notebooks_insert_fix.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/023_notebooks_insert_fix.sql
-- Correctif : seuls les admins pouvaient créer un carnet.
--
-- L'interface crée un carnet par INSERT … RETURNING (pour l'ouvrir aussitôt).
-- Avec RETURNING, la nouvelle ligne doit aussi passer la policy de lecture.
-- Celle de 018 appelle can_read_notebook(id), qui RELIT la table : or une
-- fonction STABLE ne voit pas la ligne que la requête en cours vient
-- d'insérer. Résultat : « new row violates row-level security policy »
-- pour tout le monde, sauf qui passe par le raccourci has_perm('admin.full').
--
-- Le créateur est désormais reconnu sur la ligne elle-même, sans relecture.
-- Les droits ne changent pas : can_read_notebook accordait déjà la lecture
-- au créateur.

begin;

drop policy if exists "notebooks: select" on public.notebooks;
create policy "notebooks: select" on public.notebooks
  for select to authenticated
  using (created_by = auth.uid() or public.can_read_notebook(id));

commit;

do $$ begin raise notice '  ✓ 023_notebooks_insert_fix.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  024_notebook_pages_hardening.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/024_notebook_pages_hardening.sql
-- Durcissement des pages de carnet (022), après relecture.
--
-- 1. Suppression définitive : la policy de 022 la réservait à l'auteur de
--    la page, à celui du carnet et au bureau. Deux contournements :
--      - réécrire created_by (la policy d'UPDATE l'autorisait) ;
--      - supprimer SA page, dont la cascade emporte les sous-pages écrites
--        par d'autres — y compris une page d'autrui qu'on y aurait rangée.
--    created_by devient immuable, et un trigger BEFORE DELETE vérifie
--    chaque ligne, cascade comprise (la cascade ignore la RLS, pas les
--    triggers).
--
-- 2. Deux déplacements simultanés (A dans B, B dans A) passaient chacun le
--    contrôle de cycle sur leur propre instantané. Un verrou par carnet
--    sérialise les déplacements ; dans une fonction VOLATILE, la requête
--    qui suit le verrou voit ce que l'autre transaction a validé. Les
--    parcours récursifs passent en UNION : un cycle qui existerait malgré
--    tout ne fait plus tourner la requête jusqu'au délai d'expiration.
--
-- 3. notebook_page_updates.created_by était déclaratif : on l'impose.

begin;

-- ── 1 et 2 : garde des pages ─────────────────────────────────────────

create or replace function public.notebook_pages_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' then
    if new.notebook_id <> old.notebook_id then
      raise exception 'Une page ne change pas de carnet' using errcode = '23514';
    end if;
    if new.created_by is distinct from old.created_by or new.created_at is distinct from old.created_at then
      raise exception 'L''auteur et la date de création d''une page ne se modifient pas' using errcode = '42501';
    end if;
  end if;

  if new.parent_id is not null and (tg_op = 'INSERT' or new.parent_id is distinct from old.parent_id) then
    -- Un déplacement à la fois par carnet : voir l'en-tête.
    perform pg_advisory_xact_lock(hashtextextended('notebook_pages:' || new.notebook_id::text, 0));

    if not exists (select 1 from public.notebook_pages
                   where id = new.parent_id and notebook_id = new.notebook_id) then
      raise exception 'La page parente n''est pas dans ce carnet' using errcode = '23514';
    end if;

    if tg_op = 'UPDATE' and exists (
      with recursive ascendants(id, parent_id) as (
        select id, parent_id from public.notebook_pages where id = new.parent_id
        union
        select p.id, p.parent_id from public.notebook_pages p
        join ascendants a on p.id = a.parent_id
      )
      select 1 from ascendants where id = new.id
    ) then
      raise exception 'Une page ne peut pas être rangée dans l''une de ses sous-pages' using errcode = '23514';
    end if;
  end if;

  return new;
end;
$$;

create or replace function public.notebook_pages_delete_guard()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  -- SQL direct (pas d'utilisateur), ou carnet en cours de suppression : la
  -- suppression du carnet a déjà été autorisée par sa propre policy.
  if auth.uid() is null
     or not exists (select 1 from public.notebooks n where n.id = old.notebook_id) then
    return old;
  end if;

  if old.created_by is distinct from auth.uid()
     and not exists (select 1 from public.notebooks n
                     where n.id = old.notebook_id and n.created_by = auth.uid())
     and not public.has_perm('admin.full') then
    raise exception 'Seul l''auteur d''une page — ou du carnet — peut la supprimer définitivement : « % » a été écrite par quelqu''un d''autre',
      coalesce(nullif(old.title, ''), 'Sans titre')
      using errcode = '42501';
  end if;

  return old;
end;
$$;

drop trigger if exists notebook_pages_delete_guard on public.notebook_pages;
create trigger notebook_pages_delete_guard before delete on public.notebook_pages
  for each row execute function public.notebook_pages_delete_guard();

-- Parcours en UNION : un cycle ne fait plus boucler la corbeille.
create or replace function public.set_page_trashed(p uuid, trashed boolean)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare instant timestamptz;
begin
  if trashed then
    with recursive sous(id) as (
      select id from public.notebook_pages where id = p
      union
      select c.id from public.notebook_pages c join sous s on c.parent_id = s.id
    )
    update public.notebook_pages
       set trashed_at = now(), trashed_by = auth.uid()
     where id in (select id from sous) and trashed_at is null;
  else
    select trashed_at into instant from public.notebook_pages where id = p;
    if instant is null then
      return;
    end if;
    with recursive sous(id) as (
      select id from public.notebook_pages where id = p
      union
      select c.id from public.notebook_pages c join sous s on c.parent_id = s.id
    )
    update public.notebook_pages
       set trashed_at = null, trashed_by = null
     where id in (select id from sous) and trashed_at = instant;

    update public.notebook_pages pg
       set parent_id = null
     where pg.id = p
       and exists (select 1 from public.notebook_pages par
                   where par.id = pg.parent_id and par.trashed_at is not null);
  end if;
end;
$$;

-- ── 3 : auteur des mises à jour Yjs ──────────────────────────────────

create or replace function public.notebook_page_updates_fill()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  select notebook_id into new.notebook_id from public.notebook_pages where id = new.page_id;
  if new.notebook_id is null then
    raise exception 'Page inconnue' using errcode = '23503';
  end if;
  new.created_by := coalesce(auth.uid(), new.created_by);
  return new;
end;
$$;

commit;

do $$ begin raise notice '  ✓ 024_notebook_pages_hardening.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  025_services.sql
-- ───────────────────────────────────────────────────────────────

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

do $$ begin raise notice '  ✓ 025_services.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  026_handovers.sql
-- ───────────────────────────────────────────────────────────────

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

do $$ begin raise notice '  ✓ 026_handovers.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  027_handover_fait_par_entrant.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/027_handover_fait_par_entrant.sql
-- L'entrant ne coche jamais « fait ».
--
-- 026 laissait cocher « fait » à quiconque pilote la passation, ce qui
-- inclut le titulaire actuel du poste. Or l'entrant peut déjà l'occuper
-- dans l'Oracle (rôle basculé tôt, passation entre deux personnes du même
-- poste) : il aurait alors validé seul les deux colonnes, et la double
-- validation ne vaudrait plus rien. Constaté en essayant la passation
-- dans le navigateur.
--
-- Symétrie avec la confirmation : le sortant ne confirme pas, l'entrant ne
-- fait pas. Poste vacant (pas de sortant) : c'est le bureau qui coche.

begin;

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
    if not public.pilote_passation(h) or auth.uid() = h.entrant_id then
      raise exception 'C''est au sortant (ou au bureau) de cocher « fait », pas à l''entrant' using errcode = '42501';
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

commit;

do $$ begin raise notice '  ✓ 027_handover_fait_par_entrant.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  028_annuaire_enrichi.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/028_annuaire_enrichi.sql
-- Un annuaire qu'on peut cibler, et exporter vers son IA.
--
-- Constat sur les 15 737 fiches réelles :
--   - aucune n'a d'e-mail ni de téléphone : tout passe par LinkedIn ;
--   - 6 325 libellés d'entreprise différents, dont « TotalEnergies »,
--     « TOTAL », « TOTALENERGIES SE », « TOTAL E&P »… : impossible de
--     cibler « les alumni de tel groupe » ;
--   - des promos 1920-1960, l'école elle-même, des « Self-employed » : une
--     bonne part de l'annuaire n'est pas prospectable.
--
-- Cette migration ajoute à chaque fiche :
--   groupe    l'entreprise normalisée (EDF R&D, EDF TRADING → EDF)
--   secteur   énergie, conseil, finance, public… (null si inconnu)
--   niveau    dirigeant, directeur, manager, expert — tiré du poste
-- et, calculés à la lecture : « prospectable » et « déjà client ».
--
-- La correspondance entreprise → groupe → secteur vit dans une table
-- (entreprise_groupes) : la corriger ne demande pas de migration, puis
-- reclasser_entreprises() repasse sur les fiches.

begin;

-- ─────────────────────────────────────────────────────────────────────
-- 1. Table de correspondance
--    Motif : expression régulière sur le nom MAJUSCULE et SANS ACCENTS.
--    Les motifs de groupe (priorité basse = d'abord) donnent groupe et
--    secteur ; les mots-clés (priorité 900) ne donnent que le secteur des
--    entreprises qu'aucun groupe n'a reconnues.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.entreprise_groupes (
  id       serial  primary key,
  motif    text    not null,
  groupe   text,
  secteur  text    check (secteur in (
             'energie', 'industrie', 'aero_defense', 'transport', 'sante_chimie', 'finance',
             'conseil', 'numerique', 'construction', 'public', 'recherche', 'environnement',
             'conso', 'ecole', 'independant', 'sans_activite', 'autre')),
  priorite int     not null default 100,
  check (groupe is not null or secteur is not null)
);

alter table public.entreprise_groupes enable row level security;
drop policy if exists "entreprise_groupes: select" on public.entreprise_groupes;
create policy "entreprise_groupes: select" on public.entreprise_groupes for select to authenticated using (true);
drop policy if exists "entreprise_groupes: write" on public.entreprise_groupes;
create policy "entreprise_groupes: write" on public.entreprise_groupes for all to authenticated
  using (public.has_perm('contacts.merge')) with check (public.has_perm('contacts.merge'));

-- Rejouable : on repart de la liste de référence.
delete from public.entreprise_groupes;

insert into public.entreprise_groupes (motif, groupe, secteur, priorite) values
  -- L'école, les indépendants, les sans-activité : hors prospection.
  ('^MINES PARIS ALUMNI', 'Mines Paris Alumni', 'autre', 4),
  ('^(ECOLE (NATIONALE SUPERIEURE )?DES MINES DE PARIS|MINES PARIS|MINES PARISTECH|ENSMP)', 'Mines Paris (école)', 'ecole', 5),
  ('^(SELF.?EMPLOYED|FREELANCE|INDEPENDANT|INDEPENDENT|AUTO.?ENTREPRENEUR|CONSULTANT INDEPENDANT)', 'Indépendant', 'independant', 5),
  ('^(CAREER BREAK|RETRAITE|RETIRED|EN RECHERCHE|SANS EMPLOI|UNEMPLOYED|DISPONIBLE)', 'Sans activité', 'sans_activite', 5),
  ('^STEALTH', 'Startup (en sous-marin)', 'autre', 5),

  -- Énergie
  ('\mGRDF\M|GAZ RESEAU DISTRIBUTION FRANCE', 'GRDF', 'energie', 10),
  ('^(EDF|ELECTRICITE DE FRANCE)\M', 'EDF', 'energie', 20),
  ('^ENEDIS', 'Enedis', 'energie', 20),
  ('^(RTE|RESEAU DE TRANSPORT D.?ELECTRICITE)\M', 'RTE', 'energie', 20),
  ('^(FRAMATOME|AREVA NP)', 'Framatome', 'energie', 20),
  ('^(ORANO|AREVA)', 'Orano', 'energie', 30),
  ('^(TOTAL|TOTALENERGIES)\M', 'TotalEnergies', 'energie', 20),
  ('^(ENGIE|GDF ?SUEZ|GAZ DE FRANCE|STORENGY)', 'ENGIE', 'energie', 20),
  ('^(GRT ?GAZ|NATRAN)', 'NaTran (GRTgaz)', 'energie', 20),
  ('^ELENGY', 'Elengy', 'energie', 20),
  ('^DALKIA', 'Dalkia', 'energie', 20),
  ('^EDVANCE', 'Edvance', 'energie', 20),
  ('^TECHNICATOME', 'TechnicAtome', 'energie', 20),
  ('^WESTINGHOUSE', 'Westinghouse', 'energie', 20),
  ('^(SCHLUMBERGER|SLB)\M', 'SLB', 'energie', 20),
  ('^SHELL\M', 'Shell', 'energie', 20),
  ('^(ESSO|EXXON)', 'ExxonMobil', 'energie', 20),
  ('^PERENCO', 'Perenco', 'energie', 20),
  ('^MAUREL', 'Maurel & Prom', 'energie', 20),
  ('^TECHNIP ?ENERGIES', 'Technip Energies', 'energie', 20),
  ('^TECHNIPFMC', 'TechnipFMC', 'energie', 20),
  ('^SAIPEM', 'Saipem', 'energie', 20),
  ('^(GE VERNOVA|GE POWER)', 'GE Vernova', 'energie', 20),
  ('^SIEMENS ENERGY', 'Siemens Energy', 'energie', 15),
  ('^ARABELLE', 'Arabelle Solutions', 'energie', 20),
  ('^(IFP|INSTITUT FRANCAIS DU PETROLE)', 'IFP Énergies nouvelles', 'recherche', 20),
  ('^AXENS', 'Axens', 'energie', 20),
  ('^GTT\M|GAZ TRANSPORT ET TECHNIGAZ', 'GTT', 'energie', 20),
  ('^VOLTALIA', 'Voltalia', 'energie', 20),
  ('^NEOEN', 'Neoen', 'energie', 20),
  ('^AKUO', 'Akuo', 'energie', 20),
  ('^VALOREM', 'Valorem', 'energie', 20),
  ('^BAYWA', 'BayWa r.e.', 'energie', 20),
  ('^GAZELENERGIE', 'GazelEnergie', 'energie', 20),
  ('^OCTOPUS ENERGY', 'Octopus Energy', 'energie', 20),
  ('^ENERGY POOL', 'Energy Pool', 'energie', 20),
  ('^AGREGIO', 'Agregio', 'energie', 20),
  ('^ALBIOMA', 'Albioma', 'energie', 20),
  ('^GREENYELLOW', 'GreenYellow', 'energie', 20),
  ('^ARTELYS', 'Artelys', 'energie', 20),
  ('^(CEA|COMMISSARIAT A L.?ENERGIE ATOMIQUE)\M', 'CEA', 'recherche', 20),
  ('^COMMISSION DE REGULATION DE L.?ENERGIE|^CRE\M', 'CRE', 'public', 20),
  ('^AUTORITE DE SURETE NUCLEAIRE|^ASN\M', 'ASN', 'public', 20),
  ('^ANDRA\M', 'Andra', 'public', 20),
  ('^(IRSN|INSTITUT (DE )?RADIOPROTECTION)', 'IRSN', 'public', 20),
  ('^(INTERNATIONAL ENERGY AGENCY|IEA|AGENCE INTERNATIONALE DE L.?ENERGIE)\M', 'AIE', 'public', 20),

  -- Industrie, matériaux, chimie
  ('^AIR LIQUIDE', 'Air Liquide', 'industrie', 20),
  ('^MICHELIN', 'Michelin', 'industrie', 20),
  ('^ARKEMA', 'Arkema', 'sante_chimie', 20),
  ('^SAINT.?GOBAIN', 'Saint-Gobain', 'industrie', 20),
  ('^(ARCELOR|INDUSTEEL)', 'ArcelorMittal', 'industrie', 20),
  ('^IMERYS', 'Imerys', 'industrie', 20),
  ('^CONSTELLIUM', 'Constellium', 'industrie', 20),
  ('^VALLOUREC', 'Vallourec', 'industrie', 20),
  ('^ERAMET', 'Eramet', 'industrie', 20),
  ('^APERAM', 'Aperam', 'industrie', 20),
  ('^(HOLCIM|LAFARGE)', 'Holcim', 'industrie', 20),
  ('^LHOIST', 'Lhoist', 'industrie', 20),
  ('^VERALLIA', 'Verallia', 'industrie', 20),
  ('^NEXANS', 'Nexans', 'industrie', 20),
  ('^SCHNEIDER ELECTRIC', 'Schneider Electric', 'industrie', 20),
  ('^SIEMENS HEALTH', 'Siemens Healthineers', 'sante_chimie', 15),
  ('^SIEMENS', 'Siemens', 'industrie', 30),
  ('^HUTCHINSON', 'Hutchinson', 'industrie', 20),
  ('^AUBERT', 'Aubert & Duval', 'industrie', 20),
  ('^RIO TINTO', 'Rio Tinto', 'industrie', 20),
  ('^(GROUPE )?OCP\M', 'OCP', 'industrie', 20),
  ('^LEGRAND', 'Legrand', 'industrie', 20),
  ('^(GE HEALTHCARE)', 'GE HealthCare', 'sante_chimie', 15),
  ('^ALSTOM', 'Alstom', 'transport', 20),
  ('^EXOTEC', 'Exotec', 'industrie', 20),
  ('^GROUPE ATLANTIC', 'Groupe Atlantic', 'industrie', 20),
  ('^STMICROELECTRONICS|^ST MICROELECTRONICS', 'STMicroelectronics', 'industrie', 20),
  ('^(BUREAU VERITAS)', 'Bureau Veritas', 'conseil', 20),
  ('^SOCOTEC', 'Socotec', 'conseil', 20),
  ('^APAVE', 'Apave', 'conseil', 20),
  ('^DNV', 'DNV', 'conseil', 20),

  -- Santé, pharma
  ('^SANOFI', 'Sanofi', 'sante_chimie', 20),
  ('^SERVIER', 'Servier', 'sante_chimie', 20),
  ('^(ESSILOR)', 'EssilorLuxottica', 'sante_chimie', 20),
  ('^EUROFINS', 'Eurofins', 'sante_chimie', 20),
  ('^ADISSEO', 'Adisseo', 'sante_chimie', 20),
  ('ASSISTANCE PUBLIQUE.{0,5}HOPITAUX DE PARIS|AP.?HP\M', 'AP-HP', 'sante_chimie', 20),
  ('^INSTITUT CURIE', 'Institut Curie', 'sante_chimie', 20),
  ('^INSERM', 'Inserm', 'recherche', 20),
  ('^WITHINGS', 'Withings', 'sante_chimie', 20),
  ('^DOCTOLIB', 'Doctolib', 'numerique', 20),
  ('^ALAN\M', 'Alan', 'finance', 20),

  -- Aéronautique, spatial, défense
  ('^(SAFRAN|SNECMA)', 'Safran', 'aero_defense', 20),
  ('^(AIRBUS|AEROSPATIALE)', 'Airbus', 'aero_defense', 20),
  ('^THALES', 'Thales', 'aero_defense', 20),
  ('^DASSAULT AVIATION', 'Dassault Aviation', 'aero_defense', 20),
  ('^NAVAL GROUP', 'Naval Group', 'aero_defense', 20),
  ('^ARIANE ?GROUP', 'ArianeGroup', 'aero_defense', 20),
  ('^MBDA', 'MBDA', 'aero_defense', 20),
  ('^ONERA', 'ONERA', 'recherche', 20),
  ('^(DGA|DIRECTION GENERALE DE L.?ARMEMENT)\M', 'DGA', 'public', 15),
  ('^(MINISTERE DES ARMEES|MINISTERE DE LA DEFENSE|MARINE NATIONALE|ARMEE DE)', 'Ministère des Armées', 'public', 15),
  ('^ALCATEL SPACE', 'Thales', 'aero_defense', 20),
  ('^SYSNAV', 'Sysnav', 'aero_defense', 20),
  ('^IDEMIA', 'Idemia', 'numerique', 20),

  -- Transport, mobilité
  ('^(RENAULT|GROUPE RENAULT|AMPERE)', 'Renault', 'transport', 20),
  ('^(STELLANTIS|PSA|PEUGEOT)', 'Stellantis', 'transport', 20),
  ('^VALEO', 'Valeo', 'transport', 20),
  ('^(FORVIA|FAURECIA)', 'Forvia', 'transport', 20),
  ('^(OPMOBILITY|PLASTIC OMNIUM)', 'OPmobility', 'transport', 20),
  ('^ACC AUTOMOTIVE', 'ACC', 'transport', 20),
  ('^SNCF', 'SNCF', 'transport', 20),
  ('^RATP', 'RATP', 'transport', 20),
  ('^KEOLIS', 'Keolis', 'transport', 20),
  ('^AIR FRANCE', 'Air France-KLM', 'transport', 20),
  ('^(GROUPE ADP|AEROPORTS DE PARIS)', 'Groupe ADP', 'transport', 20),
  ('^CMA.?CGM', 'CMA CGM', 'transport', 20),
  ('^CEVA LOGISTICS', 'CEVA Logistics', 'transport', 20),
  ('^SOCIETE DES GRANDS PROJETS|^SOCIETE DU GRAND PARIS', 'Société des grands projets', 'public', 20),
  ('^UBER\M', 'Uber', 'numerique', 20),

  -- Banque, assurance, finance
  ('^BNP', 'BNP Paribas', 'finance', 20),
  ('^(SOCIETE GENERALE|SGCIB)', 'Société Générale', 'finance', 20),
  ('^CREDIT AGRICOLE', 'Crédit Agricole', 'finance', 20),
  ('^AMUNDI', 'Amundi', 'finance', 20),
  ('^(NATIXIS|BPCE|BRED\M|BANQUE POPULAIRE|CAISSE D.?EPARGNE)', 'BPCE', 'finance', 20),
  ('^MIROVA', 'Mirova', 'finance', 20),
  ('^AXA\M', 'AXA', 'finance', 20),
  ('^ALLIANZ', 'Allianz', 'finance', 20),
  ('^MORGAN STANLEY', 'Morgan Stanley', 'finance', 20),
  ('^GOLDMAN SACHS', 'Goldman Sachs', 'finance', 20),
  ('^J\.? ?P\.? ?MORGAN', 'JPMorgan', 'finance', 20),
  ('^HSBC', 'HSBC', 'finance', 20),
  ('^BARCLAYS', 'Barclays', 'finance', 20),
  ('^DEUTSCHE BANK', 'Deutsche Bank', 'finance', 20),
  ('^CITI(GROUP|BANK)?\M', 'Citi', 'finance', 20),
  ('^ROTHSCHILD', 'Rothschild & Co', 'finance', 20),
  ('^BPI ?FRANCE', 'Bpifrance', 'finance', 20),
  ('^(GROUPE )?CAISSE DES DEPOTS', 'Caisse des Dépôts', 'finance', 20),
  ('^BANQUE DE FRANCE', 'Banque de France', 'public', 20),
  ('^(AGENCE FRANCAISE DE DEVELOPPEMENT|AFD)\M', 'AFD', 'public', 20),
  ('^PROPARCO', 'Proparco', 'finance', 20),
  ('^ARDIAN', 'Ardian', 'finance', 20),
  ('^QUBE RESEARCH', 'Qube Research & Technologies', 'finance', 20),
  ('^SQUAREPOINT', 'Squarepoint Capital', 'finance', 20),
  ('^(CAPITAL FUND MANAGEMENT|CFM)\M', 'Capital Fund Management', 'finance', 20),
  ('^MILLENNIUM', 'Millennium', 'finance', 20),
  ('^LA BANQUE POSTALE', 'La Banque Postale', 'finance', 20),
  ('^(WORLD BANK|BANQUE MONDIALE|IFC\M|INTERNATIONAL FINANCE CORPORATION)', 'Banque mondiale', 'public', 20),
  ('^(BANQUE EUROPEENNE D.?INVESTISSEMENT|EUROPEAN INVESTMENT BANK|BEI)\M', 'BEI', 'public', 20),
  ('^DESCARTES UNDERWRITING', 'Descartes Underwriting', 'finance', 20),
  ('^MUREX', 'Murex', 'numerique', 20),
  ('^PENNYLANE', 'Pennylane', 'numerique', 20),

  -- Conseil
  ('BOSTON CONSULTING|^BCG\M', 'BCG', 'conseil', 20),
  ('^MC ?KINSEY', 'McKinsey', 'conseil', 20),
  ('^BAIN\M', 'Bain & Company', 'conseil', 20),
  ('^ROLAND BERGER', 'Roland Berger', 'conseil', 20),
  ('^OLIVER WYMAN', 'Oliver Wyman', 'conseil', 20),
  ('^(A\.? ?T\.? )?KEARNEY', 'Kearney', 'conseil', 20),
  ('^ARTHUR D\.? ?LITTLE', 'Arthur D. Little', 'conseil', 20),
  ('^DELOITTE', 'Deloitte', 'conseil', 20),
  ('^(EY|ERNST & YOUNG)\M', 'EY', 'conseil', 20),
  ('^KPMG', 'KPMG', 'conseil', 20),
  ('^(PWC|PRICEWATERHOUSE)', 'PwC', 'conseil', 20),
  ('^ACCENTURE', 'Accenture', 'conseil', 20),
  ('^CAPGEMINI', 'Capgemini', 'conseil', 20),
  ('^WAVESTONE', 'Wavestone', 'conseil', 20),
  ('^SIA PARTNERS', 'Sia Partners', 'conseil', 20),
  ('^E.?CUBE', 'E-CUBE Strategy Consultants', 'conseil', 20),
  ('^ADVANCY', 'Advancy', 'conseil', 20),
  ('^ARGON', 'Argon & Co', 'conseil', 20),
  ('^KEA\M', 'Kea & Partners', 'conseil', 20),
  ('^ALIX ?PARTNERS', 'AlixPartners', 'conseil', 20),
  ('^ALVAREZ', 'Alvarez & Marsal', 'conseil', 20),
  ('^EKIMETRICS', 'Ekimetrics', 'conseil', 20),
  ('^ARTEFACT', 'Artefact', 'conseil', 20),
  ('^HEADMIND', 'Headmind Partners', 'conseil', 20),
  ('^BEARING ?POINT', 'BearingPoint', 'conseil', 20),
  ('^CARBONE ?4', 'Carbone 4', 'conseil', 20),
  ('^BLUNOMY', 'Blunomy', 'conseil', 20),
  ('^ONEPOINT', 'onepoint', 'conseil', 20),
  ('^EGON ZEHNDER', 'Egon Zehnder', 'conseil', 20),
  ('^QUANTIS', 'Quantis', 'conseil', 20),
  ('^ERM\M', 'ERM', 'conseil', 20),
  ('^GREENFLEX', 'Greenflex', 'conseil', 20),
  ('^HINICIO', 'Hinicio', 'conseil', 20),
  ('^ORESYS', 'Oresys', 'conseil', 20),
  ('^CYLAD', 'Cylad Consulting', 'conseil', 20),
  ('^AVENCORE', 'Avencore', 'conseil', 20),
  ('^ADVIZEO', 'Advizeo', 'conseil', 20),

  -- Numérique, télécoms
  ('^(GOOGLE|ALPHABET)', 'Google', 'numerique', 20),
  ('^(AMAZON|AWS)\M', 'Amazon', 'numerique', 20),
  ('^MICROSOFT', 'Microsoft', 'numerique', 20),
  ('^(META|FACEBOOK)\M', 'Meta', 'numerique', 20),
  ('^APPLE\M', 'Apple', 'numerique', 20),
  ('^IBM\M', 'IBM', 'numerique', 20),
  ('^NVIDIA', 'NVIDIA', 'numerique', 20),
  ('^DATADOG', 'Datadog', 'numerique', 20),
  ('^CRITEO', 'Criteo', 'numerique', 20),
  ('^MISTRAL', 'Mistral AI', 'numerique', 20),
  ('^AMADEUS', 'Amadeus', 'numerique', 20),
  ('^ORANGE', 'Orange', 'numerique', 20),
  ('^SAP\M', 'SAP', 'numerique', 20),
  ('^PALANTIR', 'Palantir', 'numerique', 20),
  ('^HUAWEI', 'Huawei', 'numerique', 20),
  ('^UBISOFT', 'Ubisoft', 'numerique', 20),
  ('^PIGMENT', 'Pigment', 'numerique', 20),
  ('^INSTADEEP', 'InstaDeep', 'numerique', 20),
  ('^ATOS', 'Atos', 'numerique', 20),
  ('^CGI\M', 'CGI', 'numerique', 20),
  ('^INETUM', 'Inetum', 'numerique', 20),
  ('^SOPRA', 'Sopra Steria', 'numerique', 20),
  ('^ALTEN', 'Alten', 'conseil', 20),
  ('^(DASSAULT SYSTEMES|EXALEAD)', 'Dassault Systèmes', 'numerique', 20),
  ('^ESI GROUP', 'ESI Group', 'numerique', 20),
  ('^ALICE (&|AND) BOB', 'Alice & Bob', 'numerique', 20),
  ('^HITACHI', 'Hitachi', 'industrie', 20),
  ('^DEEPKI', 'Deepki', 'numerique', 20),
  ('^BIGBLUE', 'Bigblue', 'numerique', 20),
  ('^WANDERCRAFT', 'Wandercraft', 'sante_chimie', 20),

  -- Construction, ingénierie, immobilier
  ('^VINCI', 'Vinci', 'construction', 20),
  ('^BOUYGUES', 'Bouygues', 'construction', 20),
  ('^EIFFAGE', 'Eiffage', 'construction', 20),
  ('^COLAS', 'Colas', 'construction', 20),
  ('^SOLETANCHE', 'Soletanche Bachy', 'construction', 20),
  ('^EQUANS', 'Equans', 'construction', 20),
  ('^SPIE\M', 'SPIE', 'construction', 20),
  ('^IDEX\M', 'Idex', 'energie', 20),
  ('^JLL\M', 'JLL', 'construction', 20),
  ('^(EGIS|ARTELIA|SETEC|TRACTEBEL)', null, 'construction', 20),
  ('^CSTB', 'CSTB', 'recherche', 20),

  -- Environnement
  ('^SUEZ', 'Suez', 'environnement', 20),
  ('^VEOLIA', 'Veolia', 'environnement', 20),
  ('^SAUR\M', 'Saur', 'environnement', 20),

  -- Luxe, consommation, distribution
  ('^L.?OREAL', 'L''Oréal', 'conso', 20),
  ('^(LVMH|LOUIS VUITTON)', 'LVMH', 'conso', 20),
  ('^HERMES', 'Hermès', 'conso', 20),
  ('^CHANEL', 'Chanel', 'conso', 20),
  ('^(CARTIER|RICHEMONT)', 'Richemont', 'conso', 20),
  ('^DANONE', 'Danone', 'conso', 20),
  ('^NESTLE', 'Nestlé', 'conso', 20),
  ('^PERNOD', 'Pernod Ricard', 'conso', 20),
  ('^CARREFOUR', 'Carrefour', 'conso', 20),
  ('^GROUPE SEB', 'Groupe SEB', 'conso', 20),
  ('^SAVENCIA', 'Savencia', 'conso', 20),
  ('^TEREOS', 'Tereos', 'conso', 20),
  ('^PHILIP MORRIS', 'Philip Morris', 'conso', 20),
  ('^LA POSTE', 'La Poste', 'transport', 20),

  -- Secteur public, recherche, enseignement
  ('^(ADEME|AGENCE DE L.?ENVIRONNEMENT ET DE LA MAITRISE)', 'ADEME', 'public', 20),
  ('^CNRS|CENTRE NATIONAL DE LA RECHERCHE SCIENTIFIQUE', 'CNRS', 'recherche', 20),
  ('^INRIA', 'Inria', 'recherche', 20),
  ('^INRAE?\M', 'INRAE', 'recherche', 20),
  ('^BRGM|BUREAU (DE )?RECHERCHES GEOLOGIQUES', 'BRGM', 'recherche', 20),
  ('^INERIS', 'Ineris', 'public', 20),
  ('^IFREMER', 'Ifremer', 'recherche', 20),
  ('^CEREMA', 'Cerema', 'public', 20),
  ('^ARCEP', 'Arcep', 'public', 20),
  ('^METEO.?FRANCE', 'Météo-France', 'public', 20),
  ('^IGN\M|INSTITUT GEOGRAPHIQUE NATIONAL', 'IGN', 'public', 20),
  ('^ARMINES', 'Armines', 'recherche', 20),
  ('^TRANSVALOR', 'Transvalor', 'recherche', 20),
  ('^(CORPS DES MINES|CONSEIL GENERAL DE L.?ECONOMIE)', 'Conseil général de l''économie', 'public', 20),
  ('^(DIRECTION GENERALE DES ENTREPRISES|DGE)\M', 'DGE', 'public', 20),
  ('DIRECTION GENERALE DU TRESOR', 'Direction générale du Trésor', 'public', 20),
  ('^DIRECTION GENERALE DE L.?ENERGIE ET DU CLIMAT|^DGEC\M', 'DGEC', 'public', 20),
  ('^(EUROPEAN COMMISSION|COMMISSION EUROPEENNE)', 'Commission européenne', 'public', 20),
  ('^(OECD|OCDE)', 'OCDE', 'public', 20),
  ('^EDUCATION NATIONALE', 'Éducation nationale', 'public', 20),
  ('^EUROPEAN PATENT OFFICE|^OFFICE EUROPEEN DES BREVETS', 'Office européen des brevets', 'public', 20),
  ('^ACADEMIE DES TECHNOLOGIES', 'Académie des technologies', 'recherche', 20),
  ('^ECOLE POLYTECHNIQUE FEDERALE|^EPFL', 'EPFL', 'recherche', 15),
  ('^ECOLE POLYTECHNIQUE', 'École polytechnique', 'recherche', 20),
  ('^ETH ZURICH', 'ETH Zurich', 'recherche', 20),
  ('^CENTRALE ?SUPELEC', 'CentraleSupélec', 'recherche', 20),

  -- Mots-clés : le secteur seul, pour tout ce qu'aucun groupe n'a reconnu.
  ('MINISTER|MINISTRY|PREFECTURE|\mDREAL\M|CONSEIL (REGIONAL|DEPARTEMENTAL)|\mMAIRIE\M|\mVILLE DE\M|AMBASSADE|EMBASSY|\mREGION\M|AGENCE NATIONALE|DIRECTION GENERALE|COUR DES COMPTES|ASSEMBLEE NATIONALE|\mSENAT\M', null, 'public', 900),
  ('HOPITA|HOSPITAL|CLINIQU|CLINIC|PHARMA|\mSANTE\M|HEALTH|MEDIC|\mBIO|THERAPEUT|CHIMI|CHEMIC', null, 'sante_chimie', 900),
  ('BANQUE|\mBANK|CAPITAL|ASSET|INVEST|FINANC|ASSURANCE|INSURANCE|GESTION DE PORTEFEUILLE|PRIVATE EQUITY|\mFUND', null, 'finance', 900),
  ('CONSULT|CONSEIL|ADVISORY|ADVISORS|STRATEG', null, 'conseil', 900),
  ('ENERG|SOLAIRE|SOLAR|EOLIEN|\mWIND|NUCLE|PETRO|\mOIL\M|\mGAS\M|\mGAZ\M|HYDROG|ELECTRI|POWER', null, 'energie', 900),
  ('UNIVERSIT|\mECOLE\M|SCHOOL|INSTITUT|LABORA|RESEARCH|RECHERCHE|ACADEM|\mCOLLEGE\M', null, 'recherche', 900),
  ('SOFTWARE|DIGITAL|\mDATA|INFORMATIQUE|LOGICIEL|\mCLOUD|CYBER|TELECOM|\mAI\M|ROBOT|\mTECH\M|TECHNOLOG|\mLABS?\M', null, 'numerique', 900),
  ('CONSTRUCTION|\mBTP\M|IMMOBILI|REAL ESTATE|BATIMENT|ARCHITECT|INGENIERIE|ENGINEERING|TRAVAUX', null, 'construction', 900),
  ('AERO|SPACE|SPATIAL|DEFEN[CS]E|AVIATION', null, 'aero_defense', 900),
  ('AUTOMOBILE|AUTOMOTIVE|MOTORS|\mRAIL|FERROVIAIRE|TRANSPORT|LOGISTI|AIRLINE|AEROPORT|SHIPPING|MARITIME|MOBILIT', null, 'transport', 900),
  ('MINING|MINIER|MINERA|STEEL|ACIER|METAL|MATERIA|CIMENT|CEMENT|VERRE|GLASS|INDUSTRI|MANUFACTUR', null, 'industrie', 900),
  ('\mEAU(X)?\M|WATER|ENVIRONNEMENT|ENVIRONMENT|DECHET|WASTE|RECYCL|CLIMAT', null, 'environnement', 900),
  ('LUXE|LUXURY|COSMET|\mFOOD|ALIMENT|RETAIL|DISTRIBUTION|BEVERAGE|BOISSON', null, 'conso', 900);


-- ─────────────────────────────────────────────────────────────────────
-- 2. Classer une entreprise
-- ─────────────────────────────────────────────────────────────────────

-- Le nom affiché quand aucun groupe ne le reconnaît : sans la parenthèse
-- finale ni la forme juridique.
create or replace function public.nettoyer_entreprise(nom text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select nullif(btrim(regexp_replace(
           regexp_replace(btrim(nom), '\s*\([^)]*\)\s*$', ''),
           '[\s,]+(S\.?A\.?S?|S\.?E\.?|SARL|LTD\.?|LIMITED|INC\.?|GMBH|S\.?P\.?A\.?|B\.?V\.?|AG|PLC|LLC)\.?$', '', 'i')), '')
$$;

create or replace function public.classer_entreprise(nom text, out groupe text, out secteur text)
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  n text;
  r record;
begin
  if nom is null or btrim(nom) = '' then
    return;
  end if;
  n := public.immutable_unaccent(upper(btrim(nom)));
  for r in
    select eg.groupe as g, eg.secteur as s
    from public.entreprise_groupes eg
    where n ~ eg.motif
    order by eg.priorite, eg.id
  loop
    if groupe is null and r.g is not null then groupe := r.g; end if;
    if secteur is null and r.s is not null then secteur := r.s; end if;
    exit when groupe is not null and secteur is not null;
  end loop;
  groupe := coalesce(groupe, public.nettoyer_entreprise(nom));
end;
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 3. Colonnes des fiches
-- ─────────────────────────────────────────────────────────────────────

alter table public.contacts add column if not exists groupe  text;
alter table public.contacts add column if not exists secteur text;

-- Niveau hiérarchique, tiré du poste. Grossier par nature, mais c'est ce
-- qui distingue d'un coup d'œil qui peut commander une étude.
alter table public.contacts add column if not exists niveau text
  generated always as (
    case
      when titre_poste is null or btrim(titre_poste) = '' then null
      when public.immutable_unaccent(titre_poste) ~* 'vice.?president|\mVP\M' then 'directeur'
      -- « Partner » et « associé » seulement en tête ou qualifiés : un
      -- « Marketing Science Partner » n'est pas associé d'un cabinet. Pas
      -- d'« owner » : c'est le plus souvent un « Product Owner ».
      when public.immutable_unaccent(titre_poste) ~* '\m(ceo|pdg|president|directeur general|directrice generale|general manager|managing director|founder|fondat|co.?found|gerant|secretaire general|chairman)|(managing|senior|equity|founding) partner|^(partner|associe)\M' then 'dirigeant'
      when public.immutable_unaccent(titre_poste) ~* '(directeur|directrice|director|head of|chief|\mcto\M|\mcfo\M|\mcoo\M|\mcio\M|\mcdo\M|\mcso\M)' then 'directeur'
      when public.immutable_unaccent(titre_poste) ~* '(manager|responsable|chef de|\mlead\M|team leader|principal|chef d.?equipe)' then 'manager'
      else 'expert'
    end
  ) stored;

create index if not exists contacts_groupe_idx  on public.contacts (groupe);
create index if not exists contacts_secteur_idx on public.contacts (secteur);
create index if not exists contacts_niveau_idx  on public.contacts (niveau);

create or replace function public.classer_contact()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' or new.entreprise_actuelle is distinct from old.entreprise_actuelle then
    select x.groupe, x.secteur into new.groupe, new.secteur
    from public.classer_entreprise(new.entreprise_actuelle) x;
  end if;
  return new;
end;
$$;

drop trigger if exists classer_contact on public.contacts;
create trigger classer_contact before insert or update of entreprise_actuelle on public.contacts
  for each row execute function public.classer_contact();

-- Remplissage initial, une fois par libellé distinct (6 325, pas 15 737).
-- Les triggers d'horodatage et de journal sont suspendus le temps de ce
-- calcul : sinon chaque fiche paraîtrait « modifiée » aujourd'hui, et le
-- journal d'activité recevrait 15 737 lignes sans intérêt.
alter table public.contacts disable trigger touch_updated;
alter table public.contacts disable trigger write_audit;

-- Trois fiches pointaient vers un profil supprimé (updated_by orphelin,
-- bien que la contrainte soit marquée valide). L'ajout de la colonne
-- calculée réécrit la table : la mise à jour suivante revérifie alors les
-- clés étrangères et échouerait. On répare avant, triggers suspendus (sinon
-- touch_updated remettrait l'ancienne valeur).
update public.contacts c
   set updated_by = null
 where c.updated_by is not null
   and not exists (select 1 from public.profiles p where p.id = c.updated_by);

-- « lateral » et non (classer_entreprise(e)).* : cette dernière forme
-- appelle la fonction une fois par colonne du résultat.
update public.contacts c
   set groupe = x.groupe, secteur = x.secteur
  from (
    select d.e, k.groupe, k.secteur
    from (select distinct entreprise_actuelle as e from public.contacts where entreprise_actuelle is not null) d
    cross join lateral public.classer_entreprise(d.e) k
  ) x
 where c.entreprise_actuelle = x.e;

alter table public.contacts enable trigger touch_updated;
alter table public.contacts enable trigger write_audit;

-- Après correction de la table de correspondance.
create or replace function public.reclasser_entreprises()
returns int
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare n int;
begin
  if not public.has_perm('contacts.merge') then
    raise exception 'Réservé à qui gère la qualité de l''annuaire' using errcode = '42501';
  end if;
  with x as (
    select d.e, k.groupe, k.secteur
    from (select distinct entreprise_actuelle as e from public.contacts where entreprise_actuelle is not null) d
    cross join lateral public.classer_entreprise(d.e) k
  )
  update public.contacts c
     set groupe = x.groupe, secteur = x.secteur
    from x
   where c.entreprise_actuelle = x.e
     and (c.groupe is distinct from x.groupe or c.secteur is distinct from x.secteur);
  get diagnostics n = row_count;
  return n;
end;
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 4. Prospectable, déjà client
-- ─────────────────────────────────────────────────────────────────────

-- Probablement en poste (diplômé il y a moins de 45 ans), employeur connu,
-- et ni l'école, ni indépendant, ni sans activité, ni retraité, ni opposé.
create or replace function public.contact_prospectable(c public.contacts)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select not coalesce(c.do_not_contact, false)
     and nullif(btrim(coalesce(c.entreprise_actuelle, '')), '') is not null
     and coalesce(c.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45
     and coalesce(c.secteur, '') not in ('ecole', 'independant', 'sans_activite')
     and public.immutable_unaccent(coalesce(c.titre_poste, '')) !~* '(retrait|retired)'
$$;

-- Les groupes des clients de nos missions passées.
create or replace function public.groupes_clients()
returns setof text
language sql
stable
set search_path = public, pg_temp
as $$
  select distinct x.groupe
  from public.missions m
  cross join lateral public.classer_entreprise(m.client_name) x
  where nullif(btrim(coalesce(m.client_name, '')), '') is not null
    and x.groupe is not null
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 5. Recherche filtrée
--    Filtres (jsonb, tous facultatifs) :
--      q, statut ('__aucun__' = sans statut), demarche_par (uuid),
--      jamais_demarche, prospectables, deja_client (booléens),
--      secteur ('__inconnu__' = sans secteur), niveau ('decideurs' =
--      dirigeants et directeurs), groupe, promo_min, promo_max,
--      zone ('france' | 'etranger'), ids (tableau d'uuid).
-- ─────────────────────────────────────────────────────────────────────

create or replace function public.annuaire_filtre(filtres jsonb)
returns setof public.contacts
language sql
stable
security invoker
set search_path = public, pg_temp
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
    and (not coalesce((filtres->>'prospectables')::boolean, false) or public.contact_prospectable(c))
    and (not coalesce((filtres->>'deja_client')::boolean, false)
         or c.groupe in (select public.groupes_clients()))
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

create or replace function public.annuaire_contacts(filtres jsonb default '{}', lim int default 50, off int default 0)
returns table (
  contact          jsonb,
  total            bigint,
  assignee_id      uuid,
  assignee_nom     text,
  last_contact_at  timestamptz,
  last_contact_by  uuid,
  last_contact_nom text,
  last_channel     text,
  nb_interactions  bigint,
  deja_client      boolean,
  prospectable     boolean
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with clients as materialized (select public.groupes_clients() as g),
  page as (
    select x.id, count(*) over () as total
    from public.annuaire_filtre(filtres) x
    order by x.nom, x.prenom
    limit lim offset off
  )
  -- Les jointures d'enrichissement viennent après la limite (cf. 019).
  select
    to_jsonb(c.*),
    p.total,
    a.assigned_to,
    nullif(btrim(coalesce(pa.prenom, '') || ' ' || coalesce(pa.nom, '')), ''),
    li.occurred_at,
    li.created_by,
    nullif(btrim(coalesce(pi.prenom, '') || ' ' || coalesce(pi.nom, '')), ''),
    li.channel,
    coalesce(ni.n, 0),
    c.groupe in (select g from clients),
    public.contact_prospectable(c)
  from page p
  join public.contacts c on c.id = p.id
  left join public.contact_assignments a on a.contact_id = c.id and a.released_at is null
  left join public.profiles pa on pa.id = a.assigned_to
  left join lateral (
    select i.occurred_at, i.created_by, i.channel
    from public.contact_interactions i
    where i.contact_id = c.id
    order by i.occurred_at desc
    limit 1
  ) li on true
  left join public.profiles pi on pi.id = li.created_by
  left join lateral (
    select count(*) as n from public.contact_interactions i where i.contact_id = c.id
  ) ni on true
  order by c.nom, c.prenom;
$$;

-- Compteurs des filtres : pour chaque facette, le décompte SANS son propre
-- filtre, avec tous les autres — « Énergie (1 234) » reste vrai quand on a
-- déjà choisi « Conseil ».
create or replace function public.annuaire_facettes(filtres jsonb default '{}')
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'total', (select count(*) from public.annuaire_filtre(filtres)),
    'secteurs', coalesce((
      select jsonb_object_agg(k, n) from (
        select coalesce(x.secteur, '__inconnu__') as k, count(*) as n
        from public.annuaire_filtre(filtres - 'secteur') x group by 1) s), '{}'::jsonb),
    'niveaux', coalesce((
      select jsonb_object_agg(k, n) from (
        select coalesce(x.niveau, '__inconnu__') as k, count(*) as n
        from public.annuaire_filtre(filtres - 'niveau') x group by 1) s), '{}'::jsonb),
    'prospectables', (select count(*) from public.annuaire_filtre((filtres - 'prospectables') || '{"prospectables": true}'::jsonb))
  );
$$;


-- ─────────────────────────────────────────────────────────────────────
-- 6. Export pour l'IA
--    Plafonné (300 lignes) et journalisé : la base d'alumni est le
--    patrimoine de la JuMP, elle ne sort pas en entier sans trace.
--    Quand le filtre en donne plus, on exporte les plus prometteurs
--    d'abord : prospectables, déjà clients, décideurs, jamais démarchés.
-- ─────────────────────────────────────────────────────────────────────

create table if not exists public.contact_exports (
  id          bigint      generated always as identity primary key,
  exported_by uuid        references public.profiles(id) on delete set null default auth.uid(),
  nb          int         not null,
  disponibles int         not null,
  filtres     jsonb       not null default '{}',
  created_at  timestamptz not null default now()
);

alter table public.contact_exports enable row level security;
drop policy if exists "contact_exports: select" on public.contact_exports;
create policy "contact_exports: select" on public.contact_exports
  for select to authenticated using (exported_by = auth.uid() or public.has_perm('audit.read'));
drop policy if exists "contact_exports: insert" on public.contact_exports;
create policy "contact_exports: insert" on public.contact_exports
  for insert to authenticated with check (exported_by = auth.uid());

create or replace function public.exporter_contacts(filtres jsonb default '{}', limite int default 300)
returns table (
  numero         text,
  prenom         text,
  nom            text,
  promo          int,
  mastere        text,
  poste          text,
  niveau         text,
  entreprise     text,
  groupe         text,
  secteur        text,
  ville          text,
  pays           text,
  linkedin       text,
  fiche_alumni   text,
  statut         text,
  dernier_contact date,
  demarche_par   text,
  deja_client    boolean,
  prospectable   boolean,
  disponibles    bigint
)
language plpgsql
volatile
security invoker
set search_path = public, pg_temp
as $$
declare
  plafond int := least(greatest(coalesce(limite, 300), 1), 300);
  dispo   bigint;
begin
  select count(*) into dispo from public.annuaire_filtre(filtres);

  insert into public.contact_exports (exported_by, nb, disponibles, filtres)
  values (auth.uid(), least(dispo, plafond)::int, dispo::int, filtres);

  return query
  with clients as materialized (select public.groupes_clients() as g),
  base as (
    select c.*, (c.groupe in (select g from clients)) as client, public.contact_prospectable(c) as prosp
    from public.annuaire_filtre(filtres) c
  )
  select
    b.id_profil, b.prenom, b.nom, b.annee_obtention_diplome, b.diplomes, b.titre_poste, b.niveau,
    b.entreprise_actuelle, b.groupe, b.secteur, b.ville, b.pays, b.linkedin, b.mpa_profile,
    ps.label, li.occurred_at::date,
    nullif(btrim(coalesce(pi.prenom, '') || ' ' || coalesce(pi.nom, '')), ''),
    b.client, b.prosp, dispo
  from base b
  left join public.prospect_statuses ps on ps.code = b.status
  left join lateral (
    select i.occurred_at, i.created_by from public.contact_interactions i
    where i.contact_id = b.id order by i.occurred_at desc limit 1
  ) li on true
  left join public.profiles pi on pi.id = li.created_by
  order by b.prosp desc, b.client desc,
           case b.niveau when 'dirigeant' then 1 when 'directeur' then 2 when 'manager' then 3 when 'expert' then 4 else 5 end,
           (li.occurred_at is null) desc,
           b.annee_obtention_diplome desc nulls last,
           b.nom, b.prenom
  limit plafond;
end;
$$;

grant execute on function public.annuaire_contacts(jsonb, int, int), public.annuaire_facettes(jsonb),
                          public.exporter_contacts(jsonb, int), public.reclasser_entreprises(),
                          public.annuaire_filtre(jsonb), public.classer_entreprise(text),
                          public.contact_prospectable(public.contacts), public.groupes_clients()
  to authenticated;

commit;

do $$ begin raise notice '  ✓ 028_annuaire_enrichi.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  029_annuaire_perf.sql
-- ───────────────────────────────────────────────────────────────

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

do $$ begin raise notice '  ✓ 029_annuaire_perf.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  030_annuaire_vers_campagne.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/030_annuaire_vers_campagne.sql
-- Verser tous les résultats d'un filtre de l'annuaire dans une campagne.
--
-- Les segments (021) disparaissent de l'interface : leurs critères ne
-- connaissaient ni le groupe, ni le secteur, ni le niveau (028). Ils
-- deviennent des « filtres enregistrés » de l'annuaire — même table
-- `segments`, critères au format de annuaire_filtre — et ce qu'ils
-- savaient faire de plus, verser leur résultat dans une campagne, passe
-- ici. Aucun segment n'existait en production : rien à convertir.
--
-- Plafonné à 1 000 fiches : une campagne de 10 000 noms ne se travaille
-- pas. Au-delà, les plus prometteuses d'abord, dans le même ordre que
-- l'export pour l'IA.

begin;

create or replace function public.annuaire_vers_liste(filtres jsonb, p_list uuid, plafond int default 1000)
returns int
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare n int;
begin
  with choisis as (
    select f.id
    from public.annuaire_filtre(filtres) f
    order by (not f.hors_cible and coalesce(f.annee_obtention_diplome, 0) >= extract(year from current_date)::int - 45) desc,
             (f.groupe in (select public.groupes_clients())) desc,
             case f.niveau when 'dirigeant' then 1 when 'directeur' then 2 when 'manager' then 3 when 'expert' then 4 else 5 end,
             f.nom, f.prenom
    limit least(greatest(coalesce(plafond, 1000), 1), 1000)
  ),
  ajoutes as (
    -- La RLS de prospecting_list_contacts décide qui peut remplir la liste.
    insert into public.prospecting_list_contacts (list_id, contact_id, added_by, status)
    select p_list, c.id, auth.uid(), 'a_contacter' from choisis c
    on conflict (list_id, contact_id) do nothing
    returning 1
  )
  select count(*) into n from ajoutes;
  return n;
end;
$$;

grant execute on function public.annuaire_vers_liste(jsonb, uuid, int) to authenticated;

commit;

do $$ begin raise notice '  ✓ 030_annuaire_vers_campagne.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  031_entreprises_et_doublons.sql
-- ───────────────────────────────────────────────────────────────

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

do $$ begin raise notice '  ✓ 031_entreprises_et_doublons.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  032_parcours_qualite.sql
-- ───────────────────────────────────────────────────────────────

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

do $$ begin raise notice '  ✓ 032_parcours_qualite.sql appliquée'; end $$;


-- ───────────────────────────────────────────────────────────────
--  033_profils_promo.sql
-- ───────────────────────────────────────────────────────────────

-- supabase/migrations/033_profils_promo.sql
-- La promo de chaque membre (P25, P26…), saisie à la création du compte.
--
-- Les membres actuels sont tous de la P25. Chacun peut corriger la sienne,
-- comme son nom ; le bureau celle des autres (la policy « own update »
-- l'autorise déjà à is_admin()).

begin;

alter table public.profiles add column if not exists promo text
  check (promo is null or (btrim(promo) <> '' and char_length(promo) <= 20));

comment on column public.profiles.promo is 'Promotion à l''école, telle qu''on la dit à la JuMP : P25, P26…';

-- Les 21 membres d'aujourd'hui, sans réécrire l'auteur ni le journal.
alter table public.profiles disable trigger touch_updated;
alter table public.profiles disable trigger write_audit;
update public.profiles set promo = 'P25' where promo is null;
alter table public.profiles enable trigger touch_updated;
alter table public.profiles enable trigger write_audit;

-- 007 n'ouvre en écriture que des colonnes choisies : la promo s'y ajoute.
grant update (promo) on public.profiles to authenticated;

-- Un visiteur non connecté n'a rien à écrire ici. La RLS l'en empêchait
-- déjà (aucune ligne ne lui revient), mais le droit traînait sur la table.
revoke update on public.profiles from anon;

commit;

do $$ begin raise notice '  ✓ 033_profils_promo.sql appliquée'; end $$;
