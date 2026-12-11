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
