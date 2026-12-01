import { useState, useEffect } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'
import { versFiltresSql } from '../lib/annuaire'

/**
 * Compteurs des filtres : combien de fiches par secteur et par niveau, avec
 * les autres filtres posés. Chaque facette se compte sans son propre filtre
 * (cf. annuaire_facettes, 028) : « Énergie (1 234) » reste lisible quand on
 * a déjà choisi « Conseil ».
 */
export function useFacettes(filtres) {
  const cle = JSON.stringify(versFiltresSql(filtres))
  const [etat, setEtat] = useState({ cle: null, facettes: null })

  useEffect(() => {
    let vivant = true
    supabase.rpc('annuaire_facettes', { filtres: JSON.parse(cle) }).then(({ data }) => {
      if (vivant) setEtat({ cle, facettes: data ?? null })
    })
    return () => { vivant = false }
  }, [cle])

  // Les anciens compteurs restent affichés pendant le recalcul : pas de
  // clignotement des menus à chaque frappe.
  return etat.facettes ?? { total: null, secteurs: {}, niveaux: {} }
}

/**
 * Exporte (au plus 300 lignes, cf. exporter_contacts) et journalise côté base.
 * Renvoie les lignes et le nombre de fiches qui correspondaient au filtre.
 */
export async function exporterContacts(filtres, ids = null) {
  const { data, error } = await supabase.rpc('exporter_contacts', {
    filtres: versFiltresSql(filtres, ids),
    limite: 300,
  })
  if (error) throw new Error(describeError(error))
  const lignes = data ?? []
  return { lignes, disponibles: lignes.length ? Number(lignes[0].disponibles) : 0 }
}

/** Les fiches correspondant aux numéros cités par l'IA. */
export async function fichesParNumero(numeros) {
  if (!numeros.length) return []
  const { data, error } = await supabase
    .from('contacts')
    .select('id, id_profil, prenom, nom, entreprise_actuelle, groupe, titre_poste')
    .in('id_profil', numeros)
  if (error) throw new Error(describeError(error))
  // Dans l'ordre où l'IA les a classés.
  const rang = new Map(numeros.map((n, i) => [String(n), i]))
  return (data ?? []).sort((a, b) => (rang.get(String(a.id_profil)) ?? 0) - (rang.get(String(b.id_profil)) ?? 0))
}
