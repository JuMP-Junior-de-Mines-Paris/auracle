import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../../shared/lib/supabase'

const lireMembres = () => supabase
  .from('profiles')
  .select('id, prenom, nom, role, email, promo')
  .order('nom')

export function useMembers() {
  const [members, setMembers] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const appliquer = useCallback(({ data, error: err }) => {
    if (err) setError(err.message)
    else { setError(null); setMembers(data ?? []) }
    setLoading(false)
  }, [])

  useEffect(() => {
    let vivant = true
    lireMembres().then(r => { if (vivant) appliquer(r) })
    return () => { vivant = false }
  }, [appliquer])

  // Après un changement de rôle ou un compte créé : la page relit la liste.
  // (La page appelait déjà refetch, que ce hook ne fournissait pas : le
  // rôle changeait bien en base, mais l'écran affichait une erreur.)
  const refetch = useCallback(async () => { appliquer(await lireMembres()) }, [appliquer])

  return { members, loading, error, refetch }
}
