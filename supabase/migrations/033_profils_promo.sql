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
