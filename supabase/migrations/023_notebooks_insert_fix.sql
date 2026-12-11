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
