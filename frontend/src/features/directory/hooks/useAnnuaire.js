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

/**
 * Verse dans une campagne toutes les fiches d'un filtre (au plus 1 000,
 * cf. 030). filtresSql est déjà au format de la base : versFiltresSql(…)
 * pour des filtres d'écran, { ids } pour une sélection. sansConflits
 * écarte d'abord les fiches que signale conflits_campagne (031).
 */
export async function verserDansListe(filtresSql, listId, { sansConflits = false } = {}) {
  const { data, error } = await supabase.rpc('annuaire_vers_liste', {
    filtres: filtresSql,
    p_list: listId,
    sans_conflits: sansConflits,
  })
  if (error) throw new Error(describeError(error))
  return Number(data ?? 0)
}

/** Les doublons à signaler avant d'ajouter ces fiches à la campagne listId. */
export async function conflitsCampagne(filtresSql, listId = null) {
  const { data, error } = await supabase.rpc('conflits_campagne', { filtres: filtresSql, p_list: listId })
  if (error) throw new Error(describeError(error))
  return data ?? []
}

/**
 * conflitsCampagne, rechargé quand les fiches ou la campagne changent.
 * conflits vaut null pendant la recherche, [] si elle échoue : l'alerte
 * est une aide, elle ne bloque jamais l'ajout. filtresSql null : rien à
 * chercher.
 */
export function useConflits(filtresSql, listId = null) {
  const cle = filtresSql ? JSON.stringify([filtresSql, listId ?? null]) : null
  const [etat, setEtat] = useState({ cle: null, conflits: null, moi: null })

  useEffect(() => {
    if (!cle) return
    let vivant = true
    const [f, l] = JSON.parse(cle)
    Promise.all([conflitsCampagne(f, l).catch(() => []), supabase.auth.getUser()])
      .then(([conflits, r]) => { if (vivant) setEtat({ cle, conflits, moi: r?.data?.user?.id ?? null }) })
    return () => { vivant = false }
  }, [cle])

  if (!cle) return { conflits: [], moi: null }
  return { conflits: etat.cle === cle ? etat.conflits : null, moi: etat.moi }
}

/**
 * La vue Entreprises : les fiches filtrées, regroupées par entreprise
 * (annuaire_entreprises, 031). Mêmes filtres que la vue Personnes.
 */
export function useEntreprises({ filtres, tri = 'decideurs', page = 1, pageSize = 50, actif = true }) {
  const cle = JSON.stringify([versFiltresSql(filtres), tri, page, pageSize])
  const [etat, setEtat] = useState({ cle: null, lignes: [], total: 0, error: null })

  useEffect(() => {
    if (!actif) return
    let vivant = true
    const [f, t, p, n] = JSON.parse(cle)
    supabase.rpc('annuaire_entreprises', { filtres: f, tri: t, lim: n, off: (p - 1) * n }).then(({ data, error }) => {
      if (!vivant) return
      const lignes = data ?? []
      setEtat({ cle, lignes, total: lignes.length ? Number(lignes[0].total) : 0, error: error ? describeError(error) : null })
    })
    return () => { vivant = false }
  }, [cle, actif])

  return { entreprises: etat.lignes, total: etat.total, error: etat.error, loading: etat.cle !== cle }
}

/** Tout ce qu'on sait d'une entreprise : missions, approches, personnes. */
export async function ficheEntreprise(groupe) {
  const { data, error } = await supabase.rpc('entreprise_fiche', { p_groupe: groupe })
  if (error) throw new Error(describeError(error))
  return data
}

/** Une fiche complète, pour ouvrir le volet d'un contact depuis ailleurs. */
export async function lireContact(id) {
  const { data, error } = await supabase.from('contacts').select('*').eq('id', id).single()
  if (error) throw new Error(describeError(error))
  return data
}
