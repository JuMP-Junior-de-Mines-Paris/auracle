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
