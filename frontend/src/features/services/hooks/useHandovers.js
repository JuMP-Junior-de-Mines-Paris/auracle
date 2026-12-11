import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'

const PERSONNE = 'id, prenom, nom, email, role'
const LISTE = `*, entrant:profiles!entrant_id(${PERSONNE}), sortant:profiles!sortant_id(${PERSONNE}), `
  + 'items:handover_items(id, fait_at, confirme_at, sans_objet)'

const lireEnCours = () => supabase
  .from('handovers')
  .select(LISTE)
  .eq('statut', 'en_cours')
  .order('created_at', { ascending: false })

/** Passations en cours — celles qu'on a le droit de voir (RLS). */
export function useHandoversEnCours() {
  const [handovers, setHandovers] = useState([])
  const [loading, setLoading] = useState(true)

  const recevoir = useCallback(({ data }) => { setHandovers(data ?? []); setLoading(false) }, [])
  const refetch = useCallback(async () => recevoir(await lireEnCours()), [recevoir])

  useEffect(() => {
    let vivant = true
    lireEnCours().then(r => { if (vivant) recevoir(r) })
    return () => { vivant = false }
  }, [recevoir])

  async function start({ poste, entrantId, sortantId, date, items, guide }) {
    const { data, error } = await supabase.rpc('start_handover', {
      p_role: poste,
      p_entrant: entrantId,
      p_sortant: sortantId || null,
      p_date: date || null,
      p_items: items,
      p_guide: guide || null,
    })
    if (error) throw new Error(describeError(error))
    await refetch()
    return data
  }

  return { handovers, loading, refetch, start }
}

const DETAIL = `*, entrant:profiles!entrant_id(${PERSONNE}), sortant:profiles!sortant_id(${PERSONNE}), `
  + 'items:handover_items(*, service:services(id, name, url, categorie, acces, coffre, double_auth, procedure), '
  + 'faiseur:profiles!fait_par(prenom, nom), confirmeur:profiles!confirme_par(prenom, nom))'

const lireUne = id => supabase.from('handovers').select(DETAIL).eq('id', id).maybeSingle()

/** Une passation, sa checklist, et ce qu'on peut y faire. */
export function useHandover(id) {
  const [etat, setEtat] = useState({ pour: null, handover: null, error: null })
  const courant = etat.pour === id

  const recevoir = useCallback(({ data, error }) => {
    if (data?.items) data.items.sort((a, b) => a.position - b.position)
    setEtat({ pour: id, handover: data ?? null, error: error ? describeError(error) : null })
  }, [id])

  const refetch = useCallback(async () => recevoir(await lireUne(id)), [id, recevoir])

  useEffect(() => {
    if (!id) return
    let vivant = true
    lireUne(id).then(r => { if (vivant) recevoir(r) })
    return () => { vivant = false }
  }, [id, recevoir])

  async function rpc(nom, args) {
    const { error } = await supabase.rpc(nom, args)
    if (error) throw new Error(describeError(error))
    await refetch()
  }

  return {
    handover: courant ? etat.handover : null,
    error: courant ? etat.error : null,
    loading: Boolean(id) && !courant,
    refetch,
    setItem: (item, champ, valeur, note = null) =>
      rpc('set_handover_item', { p_item: item, p_champ: champ, p_valeur: valeur, p_note: note }),
    addItems: items => rpc('add_handover_items', { p_handover: id, p_items: items }),
    setStatus: statut => rpc('set_handover_status', { p_handover: id, p_statut: statut }),
    // Même chemin que l'écran Membres : la fonction vérifie members.set_role
    // et refuse de laisser le bureau sans détenteur de tous les droits.
    setRole: async (memberId, roleCode) => {
      const { error } = await supabase.rpc('set_member_role', { target_id: memberId, new_role: roleCode })
      if (error) throw new Error(describeError(error))
      await refetch()
      return true
    },
  }
}
