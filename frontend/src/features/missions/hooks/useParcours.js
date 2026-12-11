import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'
import { versModeleSql } from '../lib/parcours'

async function rpc(nom, args) {
  const { data, error } = await supabase.rpc(nom, args)
  if (error) throw new Error(describeError(error))
  return data
}

/**
 * Le parcours qualité d'une mission (032) : ses étapes avec leur statut
 * calculé en base, l'historique, et les gestes possibles. Chaque geste
 * passe par une fonction de la base, qui en vérifie les règles (ordre,
 * preuve, validation par une autre personne).
 */
export function useParcours(missionId) {
  const [etat, setEtat] = useState({ etapes: [], evenements: [], loading: true, error: null })

  const lire = useCallback(async () => {
    const [e, h] = await Promise.all([
      supabase.from('mission_etapes_etat').select('*').eq('mission_id', missionId).order('position'),
      supabase.from('mission_etape_evenements')
        .select('*, auteur:profiles!par(prenom, nom)')
        .eq('mission_id', missionId)
        .order('at', { ascending: false })
        .limit(300),
    ])
    return { etapes: e.data ?? [], evenements: h.data ?? [], loading: false, error: e.error ? describeError(e.error) : null }
  }, [missionId])

  useEffect(() => {
    let vivant = true
    lire().then(r => { if (vivant) setEtat(r) })
    return () => { vivant = false }
  }, [lire])

  // Chaque geste attend la relecture : l'écran montre l'état qu'a fixé la base.
  const geste = async (nom, args) => { await rpc(nom, args); setEtat(await lire()) }

  return {
    ...etat,
    demarrer: () => geste('parcours_demarrer', { p_mission: missionId }),
    faire: (id, { preuve = null, note = null, sansObjet = false } = {}) =>
      geste('etape_faire', { p_etape: id, p_preuve: preuve, p_note: note, p_sans_objet: sansObjet }),
    valider: (id, ok, motif = null) => geste('etape_valider', { p_etape: id, p_ok: ok, p_motif: motif }),
    annuler: (id, motif = null) => geste('etape_annuler', { p_etape: id, p_motif: motif }),
    fixerEcheance: (id, date) => geste('etape_echeance', { p_etape: id, p_date: date || null }),
  }
}

/** Une ligne par mission qui a un parcours : le suivi qualité. */
export function useSuiviParcours({ actif = true } = {}) {
  const [etat, setEtat] = useState({ lignes: [], loading: true, error: null })

  useEffect(() => {
    if (!actif) return
    let vivant = true
    supabase.from('parcours_missions').select('*').then(({ data, error }) => {
      if (!vivant) return
      // Ce qui demande de l'attention d'abord : retards, puis relectures.
      const lignes = (data ?? []).sort((a, b) =>
        (b.nb_en_retard - a.nb_en_retard) || (b.nb_a_valider - a.nb_a_valider)
        || String(a.title).localeCompare(String(b.title), 'fr'))
      setEtat({ lignes, loading: false, error: error ? describeError(error) : null })
    })
    return () => { vivant = false }
  }, [actif])

  return etat
}

/** Les étapes qui attendent la personne connectée : à relire, ou à faire. */
export function useMesEtapes() {
  const [etapes, setEtapes] = useState([])

  useEffect(() => {
    let vivant = true
    supabase.from('mes_etapes_parcours').select('*').order('position').then(({ data }) => {
      if (!vivant) return
      // À relire d'abord, puis les retards.
      const triees = (data ?? []).sort((a, b) =>
        (a.action === 'valider' ? 0 : 1) - (b.action === 'valider' ? 0 : 1)
        || (b.en_retard ? 1 : 0) - (a.en_retard ? 1 : 0))
      setEtapes(triees)
    })
    return () => { vivant = false }
  }, [])

  return etapes
}

/** Le modèle du parcours, et son enregistrement d'un bloc. */
export function useModeleParcours(code = 'mission') {
  const [etapes, setEtapes] = useState(null)

  const lire = useCallback(async () => {
    const { data } = await supabase
      .from('parcours_modele_etapes')
      .select('*, modele:parcours_modeles!inner(code)')
      .eq('modele.code', code)
      .order('position')
    return (data ?? []).map(({ modele: _m, ...e }) => e)
  }, [code])

  useEffect(() => {
    let vivant = true
    lire().then(r => { if (vivant) setEtapes(r) })
    return () => { vivant = false }
  }, [lire])

  async function enregistrer(nouvelles) {
    await rpc('parcours_modele_enregistrer', { p_modele: code, p_etapes: versModeleSql(nouvelles) })
    setEtapes(await lire())
  }

  return { etapes, enregistrer }
}
