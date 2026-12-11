import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'
import { buildTree, positionAfterLast } from '../lib/pageTree'
import { ouvrirCanal } from '../lib/realtime'

// seed (contenu initial, possiblement lourd) et content_text ne servent
// pas à l'arbre : on ne les charge qu'à l'ouverture d'une page.
const COLONNES = 'id, notebook_id, parent_id, title, icon, cover, position, trashed_at, trashed_by, created_by, created_at, updated_at, updated_by'

/**
 * Les pages d'un carnet, en arbre, tenues à jour en direct.
 *
 * Quand quelqu'un crée, renomme, déplace ou jette une page, il le signale
 * sur le canal « notebook:<id> » ; les autres relisent la liste. Relire
 * plutôt que d'appliquer un delta : une liste de quelques dizaines de
 * pages coûte moins cher qu'un protocole de plus à garder juste.
 */
function lirePages(notebookId) {
  return supabase
    .from('notebook_pages')
    .select(COLONNES)
    .eq('notebook_id', notebookId)
    .order('position')
}

export function usePages(notebookId) {
  // L'état porte le carnet qu'il décrit : changer de carnet suffit à
  // repasser en chargement, sans remise à zéro dans un effet.
  const [etat, setEtat] = useState({ pour: null, pages: [], error: null })
  const loading = etat.pour !== notebookId
  const pages = useMemo(() => (etat.pour === notebookId ? etat.pages : []), [etat, notebookId])
  const error = etat.pour === notebookId ? etat.error : null
  const setPages = useCallback(f => setEtat(prev => ({ ...prev, pages: f(prev.pages) })), [])

  const channelRef = useRef(null)
  const liveRef = useRef(false)
  const refetchTimer = useRef(null)

  const recevoir = useCallback((pour, { data, error: err }) => {
    setEtat(prev => ({
      pour,
      pages: err ? (prev.pour === pour ? prev.pages : []) : (data ?? []),
      error: err ? describeError(err) : null,
    }))
  }, [])

  const fetchAll = useCallback(async () => {
    if (!notebookId) return
    recevoir(notebookId, await lirePages(notebookId))
  }, [notebookId, recevoir])

  useEffect(() => {
    if (!notebookId) return
    let vivant = true
    lirePages(notebookId).then(res => { if (vivant) recevoir(notebookId, res) })
    return () => { vivant = false }
  }, [notebookId, recevoir])

  useEffect(() => {
    if (!notebookId || typeof supabase.channel !== 'function') return
    let vivant = true
    let ch = null
    ouvrirCanal(supabase, `notebook:${notebookId}`, {
      config: { private: true, broadcast: { self: false } },
    }).then(c => {
      if (!vivant) { supabase.removeChannel(c); return }
      ch = c
      c.on('broadcast', { event: 'tree' }, () => {
        clearTimeout(refetchTimer.current)
        refetchTimer.current = setTimeout(fetchAll, 250)
      })
      c.subscribe(status => { if (channelRef.current === c) liveRef.current = status === 'SUBSCRIBED' })
      channelRef.current = c
    })
    return () => {
      vivant = false
      clearTimeout(refetchTimer.current)
      liveRef.current = false
      channelRef.current = null
      if (ch) supabase.removeChannel(ch)
    }
  }, [notebookId, fetchAll])

  const signal = useCallback(() => {
    if (liveRef.current) channelRef.current?.send({ type: 'broadcast', event: 'tree', payload: {} })
  }, [])

  const tree = useMemo(() => buildTree(pages), [pages])
  const trashed = useMemo(
    () => pages.filter(p => p.trashed_at).sort((a, b) => String(b.trashed_at).localeCompare(String(a.trashed_at))),
    [pages]
  )

  async function create({ parentId = null, title = '', icon = null, cover = null, seed = null } = {}) {
    const { data: { user } } = await supabase.auth.getUser()
    const soeurs = parentId ? (tree.byId.get(parentId)?.children ?? []) : tree.roots
    const ligne = {
      notebook_id: notebookId,
      parent_id: parentId,
      title,
      icon,
      cover,
      position: positionAfterLast(soeurs),
      created_by: user.id,
    }
    if (seed) ligne.seed = seed
    const { data, error: err } = await supabase.from('notebook_pages').insert(ligne).select(COLONNES).single()
    if (err) throw new Error(describeError(err))
    setPages(prev => [...prev, data])
    signal()
    return data
  }

  async function update(id, fields) {
    // Optimiste : un titre tapé doit s'afficher dans l'arbre à la frappe.
    setPages(prev => prev.map(p => (p.id === id ? { ...p, ...fields } : p)))
    const { error: err } = await supabase.from('notebook_pages').update(fields).eq('id', id)
    if (err) { await fetchAll(); throw new Error(describeError(err)) }
    signal()
  }

  async function move(id, { parent_id, position }) {
    return update(id, { parent_id, position })
  }

  async function trash(id) {
    const { error: err } = await supabase.rpc('set_page_trashed', { p: id, trashed: true })
    if (err) throw new Error(describeError(err))
    await fetchAll()
    signal()
  }

  async function restore(id) {
    const { error: err } = await supabase.rpc('set_page_trashed', { p: id, trashed: false })
    if (err) throw new Error(describeError(err))
    await fetchAll()
    signal()
  }

  async function destroy(id) {
    const { error: err } = await supabase.from('notebook_pages').delete().eq('id', id)
    if (err) throw new Error(describeError(err))
    await fetchAll()
    signal()
  }

  return { pages, tree, trashed, loading, error, create, update, move, trash, restore, destroy, refetch: fetchAll }
}

/** Ce qu'il faut pour ouvrir une page : le contenu initial éventuel et l'instantané. */
export async function fetchPageDetails(pageId) {
  const { data, error } = await supabase
    .from('notebook_pages')
    .select('id, seed, content_text, mentions')
    .eq('id', pageId)
    .maybeSingle()
  if (error) throw new Error(describeError(error))
  return data
}

/** Pages récentes et mentions, tous carnets confondus — l'accueil des carnets. */
export function usePagesOverview(userId) {
  const [recentes, setRecentes] = useState([])
  const [mentions, setMentions] = useState([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let vivant = true
    const sel = 'id, notebook_id, title, icon, updated_at, created_at, notebook:notebooks(title, icon, archived)'
    Promise.all([
      supabase.from('notebook_pages').select(sel).is('trashed_at', null)
        .order('updated_at', { ascending: false, nullsFirst: false }).limit(8),
      userId
        ? supabase.from('notebook_pages').select(sel).is('trashed_at', null)
            .contains('mentions', [userId]).order('updated_at', { ascending: false, nullsFirst: false }).limit(8)
        : Promise.resolve({ data: [] }),
    ]).then(([r, m]) => {
      if (!vivant) return
      setRecentes(r.data ?? [])
      setMentions(m.data ?? [])
      setLoading(false)
    })
    return () => { vivant = false }
  }, [userId])

  return { recentes, mentions, loading }
}
