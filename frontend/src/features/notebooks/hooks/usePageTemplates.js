import { useState, useEffect, useCallback } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'

const lireModeles = () => supabase
  .from('page_templates')
  .select('id, title, icon, description, content, created_by, created_at, auteur:profiles!created_by(prenom, nom)')
  .order('created_at', { ascending: false })

/** Modèles enregistrés par les membres, partagés avec toute la JuMP. */
export function usePageTemplates() {
  const [templates, setTemplates] = useState([])
  const [loading, setLoading] = useState(true)

  const fetchAll = useCallback(async () => {
    const { data } = await lireModeles()
    setTemplates(data ?? [])
  }, [])

  useEffect(() => {
    let vivant = true
    lireModeles().then(({ data }) => {
      if (!vivant) return
      setTemplates(data ?? [])
      setLoading(false)
    })
    return () => { vivant = false }
  }, [])

  async function save({ title, icon, description, content }) {
    const { data: { user } } = await supabase.auth.getUser()
    const { error } = await supabase.from('page_templates').insert({
      title: title.trim(), icon: icon || null, description: description?.trim() || null, content, created_by: user.id,
    })
    if (error) throw new Error(describeError(error))
    await fetchAll()
  }

  async function remove(id) {
    const { error } = await supabase.from('page_templates').delete().eq('id', id)
    if (error) throw new Error(describeError(error))
    setTemplates(prev => prev.filter(t => t.id !== id))
  }

  return { templates, loading, save, remove, refetch: fetchAll }
}
