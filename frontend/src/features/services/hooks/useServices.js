import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'

// « titulaires » et non « acces » : la colonne acces (le type d'accès)
// serait écrasée par l'imbrication du même nom.
const SELECT = '*, titulaires:service_access(id, profile_id, titulaire_externe, niveau, depuis, note, '
  + 'membre:profiles!profile_id(id, prenom, nom, email, role))'

const CHAMPS = [
  'name', 'url', 'categorie', 'role_code', 'acces', 'coffre', 'double_auth',
  'procedure', 'identifiant', 'cout_annuel', 'renouvellement', 'notes', 'archived',
]

/** Ne garde que les colonnes de la table, chaînes vides ramenées à null. */
export function nettoyer(fields) {
  const out = {}
  for (const k of CHAMPS) {
    if (!(k in fields)) continue
    let v = fields[k]
    if (typeof v === 'string') v = v.trim() === '' ? null : v.trim()
    if (k === 'cout_annuel' && v != null) v = Number(String(v).replace(',', '.'))
    out[k] = v
  }
  return out
}

const lire = () => supabase
  .from('services')
  .select(SELECT)
  .eq('archived', false)
  .order('name')

/**
 * L'annuaire des services, avec leurs titulaires. Quelques dizaines de
 * lignes au plus : on relit tout après chaque modification plutôt que de
 * tenir un cache à jour à la main.
 */
export function useServices() {
  const [services, setServices] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const recevoir = useCallback(({ data, error: err }) => {
    setError(err ? describeError(err) : null)
    if (!err) setServices(data ?? [])
    setLoading(false)
  }, [])

  const refetch = useCallback(async () => recevoir(await lire()), [recevoir])

  useEffect(() => {
    let vivant = true
    lire().then(r => { if (vivant) recevoir(r) })
    return () => { vivant = false }
  }, [recevoir])

  async function create(fields) {
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error: err } = await supabase
      .from('services')
      .insert({ ...nettoyer(fields), created_by: user.id })
      .select(SELECT)
      .single()
    if (err) throw new Error(describeError(err))
    await refetch()
    return data
  }

  async function update(id, fields) {
    const { error: err } = await supabase.from('services').update(nettoyer(fields)).eq('id', id)
    if (err) throw new Error(describeError(err))
    await refetch()
  }

  async function remove(id) {
    const { error: err } = await supabase.from('services').delete().eq('id', id)
    if (err) throw new Error(describeError(err))
    await refetch()
  }

  async function addAccess(serviceId, { profileId = null, externe = null, niveau = 'utilisateur', depuis = null }) {
    const ligne = { service_id: serviceId, niveau }
    if (profileId) ligne.profile_id = profileId
    else ligne.titulaire_externe = externe?.trim() || null
    if (depuis) ligne.depuis = depuis
    const { error: err } = await supabase.from('service_access').insert(ligne)
    if (err) throw new Error(describeError(err))
    await refetch()
  }

  async function updateAccess(id, fields) {
    const { error: err } = await supabase.from('service_access').update(fields).eq('id', id)
    if (err) throw new Error(describeError(err))
    await refetch()
  }

  async function removeAccess(id) {
    const { error: err } = await supabase.from('service_access').delete().eq('id', id)
    if (err) throw new Error(describeError(err))
    await refetch()
  }

  return { services, loading, error, refetch, create, update, remove, addAccess, updateAccess, removeAccess }
}

const lireJournal = serviceId => supabase
  .from('service_access_events')
  .select('*, membre:profiles!profile_id(prenom, nom), auteur:profiles!actor(prenom, nom)')
  .eq('service_id', serviceId)
  .order('occurred_at', { ascending: false })
  .limit(50)

/** Qui a donné ou retiré quel accès, à qui, quand — tenu par la base. */
export function useServiceEvents(serviceId, version = 0) {
  const [etat, setEtat] = useState({ pour: null, events: [] })

  useEffect(() => {
    if (!serviceId) return
    let vivant = true
    lireJournal(serviceId).then(({ data }) => {
      if (vivant) setEtat({ pour: `${serviceId}|${version}`, events: data ?? [] })
    })
    return () => { vivant = false }
  }, [serviceId, version])

  return {
    events: etat.pour?.startsWith(serviceId ?? '\u0000') ? etat.events : [],
    loading: etat.pour !== `${serviceId}|${version}`,
  }
}
