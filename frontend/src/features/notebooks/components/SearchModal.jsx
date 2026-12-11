import { useState, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../../../shared/lib/supabase'
import { Icon } from '../../../shared/lib/icons'
import { Modal } from './Popover'
import { normalize, escapeLike, snippet } from '../lib/blocks'
import { pageLabel } from '../lib/pageTree'

/**
 * Le contenu de la recherche. Monté à chaque ouverture : la saisie et les
 * résultats repartent de zéro sans remise à zéro explicite.
 */
function Recherche({ onClose, notebookId }) {
  const [q, setQ] = useState('')
  // Résultats étiquetés par la requête qui les a produits : tant qu'ils ne
  // correspondent pas à la saisie courante, on est « en train de chercher ».
  const [reponse, setReponse] = useState({ cle: '', liste: [] })
  const [sel, setSel] = useState(0)
  const [ceCarnet, setCeCarnet] = useState(Boolean(notebookId))
  const navigate = useNavigate()
  const input = useRef(null)

  const terme = normalize(q).trim()
  const cle = `${ceCarnet ? notebookId : '*'}|${terme}`
  const assez = terme.length >= 2
  const resultats = assez && reponse.cle === cle ? reponse.liste : []
  const charge = assez && reponse.cle !== cle

  useEffect(() => { input.current?.focus() }, [])

  useEffect(() => {
    if (!assez) return
    let vivant = true
    const t = setTimeout(async () => {
      let req = supabase
        .from('notebook_pages')
        .select('id, notebook_id, title, icon, content_text, notebook:notebooks(title, icon)')
        .is('trashed_at', null)
        .like('search_blob', `%${escapeLike(terme)}%`)
        .order('updated_at', { ascending: false, nullsFirst: false })
        .limit(20)
      if (ceCarnet && notebookId) req = req.eq('notebook_id', notebookId)
      const { data } = await req
      if (!vivant) return
      // Le titre d'abord : c'est presque toujours ce qu'on cherche.
      const liste = (data ?? []).sort((a, b) =>
        Number(normalize(b.title).includes(terme)) - Number(normalize(a.title).includes(terme)))
      setReponse({ cle, liste })
      setSel(0)
    }, 180)
    return () => { vivant = false; clearTimeout(t) }
  }, [cle, assez, terme, ceCarnet, notebookId])

  function aller(r) {
    if (!r) return
    onClose()
    navigate(`/carnets/${r.notebook_id}/p/${r.id}`)
  }

  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', borderBottom: '1px solid var(--line)' }}>
        <Icon name="search" size={16} />
        <input
          ref={input}
          value={q}
          onChange={e => setQ(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(s + 1, resultats.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(s - 1, 0)) }
            if (e.key === 'Enter') aller(resultats[sel])
          }}
          placeholder="Rechercher dans les pages…"
          style={{ flex: 1, border: 'none', outline: 'none', background: 'transparent', fontSize: 15, color: 'var(--ink)' }}
          aria-label="Rechercher dans les pages"
        />
        {notebookId && (
          <button type="button" className="chip" style={{ cursor: 'pointer', background: ceCarnet ? 'var(--ember-soft)' : undefined }}
                  onClick={() => setCeCarnet(v => !v)}>
            {ceCarnet ? 'Ce carnet' : 'Tous les carnets'}
          </button>
        )}
        <span className="kbd">Échap</span>
      </div>

      <div style={{ padding: 6 }}>
        {!assez ? (
          <div style={{ padding: '18px 12px', fontSize: 13, color: 'var(--ink-4)' }}>
            Tapez au moins deux lettres. La recherche porte sur les titres et le contenu des pages.
          </div>
        ) : charge && resultats.length === 0 ? (
          <div style={{ padding: '18px 12px', fontSize: 13, color: 'var(--ink-4)' }}>Recherche…</div>
        ) : resultats.length === 0 ? (
          <div style={{ padding: '18px 12px', fontSize: 13, color: 'var(--ink-4)' }}>Aucune page ne correspond.</div>
        ) : resultats.map((r, i) => (
          <button
            key={r.id}
            type="button"
            onMouseEnter={() => setSel(i)}
            onClick={() => aller(r)}
            className="nb-search-hit"
            style={{ background: i === sel ? 'var(--paper-2)' : 'transparent' }}
          >
            <span style={{ fontSize: 18, width: 24, textAlign: 'center', flexShrink: 0 }}>{r.icon || '📄'}</span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{pageLabel(r)}</span>
              <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {snippet(r.content_text, q, 50) || ' '}
              </span>
            </span>
            <span style={{ fontSize: 11.5, color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>
              {r.notebook?.icon || '📓'} {r.notebook?.title}
            </span>
          </button>
        ))}
      </div>
    </>
  )
}

/**
 * Recherche dans toutes les pages qu'on a le droit de lire, tous carnets
 * confondus. La RLS fait le tri : on ne filtre rien ici.
 * La colonne search_blob est déjà sans accents et en minuscules ; on
 * normalise la requête de la même façon.
 */
export default function SearchModal({ open, onClose, notebookId = null }) {
  return (
    <Modal open={open} onClose={onClose} width={620}>
      <Recherche onClose={onClose} notebookId={notebookId} />
    </Modal>
  )
}

/** Ctrl/Cmd + K ouvre la recherche. */
export function useSearchShortcut(setOpen) {
  useEffect(() => {
    const f = e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen(true) }
    }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  }, [setOpen])
}
