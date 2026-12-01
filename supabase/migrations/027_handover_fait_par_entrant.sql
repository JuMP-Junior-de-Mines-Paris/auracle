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
