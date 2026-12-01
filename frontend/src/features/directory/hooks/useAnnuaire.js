import { useState, useEffect, useCallback } from 'react'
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

/**
 * Filtres enregistrés de l'annuaire — l'héritage des segments (021), dans
 * la même table. Les critères y sont rangés au format de l'écran, avec une
 * version : les anciens segments, s'il en restait, sont ignorés plutôt que
 * mal interprétés.
 */
const VERSION_FILTRES = 2

const lireFiltresEnregistres = () => supabase
  .from('segments')
  .select('id, name, criteria, partage, created_by, created_at, auteur:profiles!created_by(prenom, nom)')
  .order('name')

export function useFiltresEnregistres() {
  const [liste, setListe] = useState([])

  const recevoir = useCallback(({ data }) => {
    setListe((data ?? []).filter(s => s.criteria?.version === VERSION_FILTRES))
  }, [])

  useEffect(() => {
    let vivant = true
    lireFiltresEnregistres().then(r => { if (vivant) recevoir(r) })
    return () => { vivant = false }
  }, [recevoir])

  async function enregistrer({ name, filtres, partage = true }) {
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('segments').insert({
      name: name.trim(),
      criteria: { version: VERSION_FILTRES, filtres },
      partage,
      created_by: user.id,
    })
    if (error) throw new Error(describeError(error))
    recevoir(await lireFiltresEnregistres())
  }

  async function supprimer(id) {
    const { error } = await supabase.from('segments').delete().eq('id', id)
    if (error) throw new Error(describeError(error))
    setListe(prev => prev.filter(s => s.id !== id))
  }

  return { filtresEnregistres: liste, enregistrer, supprimer }
}

/** Verse tous les résultats filtrés dans une campagne (au plus 1 000, cf. 030). */
export async function verserDansListe(filtres, listId) {
  const { data, error } = await supabase.rpc('annuaire_vers_liste', {
    filtres: versFiltresSql(filtres),
    p_list: listId,
  })
  if (error) throw new Error(describeError(error))
  return Number(data ?? 0)
}
