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
