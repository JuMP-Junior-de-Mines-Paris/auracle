import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'

const lireMissions = () => supabase
  .from('missions')
  .select('*, chef:profiles!chef_de_projet(prenom, nom)')
  .order('created_at', { ascending: false })

export function useMissions() {
  const [missions, setMissions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  const appliquer = useCallback(({ data, error: err }) => {
    // Un refus RLS renvoyait un tableau vide, indiscernable d'une base vide.
    setError(err ? describeError(err) : null)
    setMissions(err ? [] : (data ?? []))
    setLoading(false)
  }, [])

  const fetchMissions = useCallback(async () => {
    setLoading(true)
    appliquer(await lireMissions())
  }, [appliquer])

  useEffect(() => {
    let vivant = true
    lireMissions().then(r => { if (vivant) appliquer(r) })
    return () => { vivant = false }
  }, [appliquer])

  async function createMission(fields) {
    const { data: { user } } = await supabase.auth.getUser()
    const { data, error } = await supabase
      .from('missions')
      .insert({ ...fields, created_by: user.id })
      .select('*, chef:profiles!chef_de_projet(prenom, nom)')
      .single()
    if (error) throw error
    setMissions(prev => [data, ...prev])
    return data
  }

  async function updateMission(id, fields) {
    const { data, error } = await supabase
      .from('missions')
      .update(fields)
      .eq('id', id)
      .select('*, chef:profiles!chef_de_projet(prenom, nom)')
      .single()
    if (error) throw error
    setMissions(prev => prev.map(m => m.id === id ? data : m))
    return data
  }

  return { missions, loading, error, createMission, updateMission, refetch: fetchMissions }
}
