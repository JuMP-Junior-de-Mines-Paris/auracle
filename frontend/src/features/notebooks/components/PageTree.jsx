import { useState, useEffect } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { Popover, MenuItem } from './Popover'
import { ancestorsOf, computeMove, pageLabel } from '../lib/pageTree'

const cleOuvertes = id => `carnet:${id}:ouvertes`

function lireOuvertes(notebookId) {
  try { return new Set(JSON.parse(localStorage.getItem(cleOuvertes(notebookId)) ?? '[]')) }
  catch { return new Set() }
}

function zone(e) {
  const r = e.currentTarget.getBoundingClientRect()
  const y = (e.clientY - r.top) / r.height
  return y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'inside'
}

/**
 * Une ligne de l'arbre. Composant de premier niveau, pas une fonction
 * déclarée dans PageTree : sinon chaque survol pendant un glisser-déposer
 * recréerait toutes les lignes, y compris celle qu'on tient — et le
 * navigateur abandonne un glisser dont la source a disparu du DOM.
 */
function TreeRow({ node, depth, ctx }) {
  const { activeId, ouvertes, cible, glisse, menu, canWrite } = ctx
  const actif = node.id === activeId
  const ouvert = ouvertes.has(node.id)
  const aEnfants = node.children.length > 0
  const ici = cible?.id === node.id ? cible.where : null

  return (
    <>
      <div
        className={`nb-tree-row ${actif ? 'active' : ''} ${ici === 'inside' ? 'drop-inside' : ''}`}
        style={{ paddingLeft: 6 + depth * 14 }}
        draggable={canWrite}
        onDragStart={e => {
          ctx.setGlisse(node.id)
          e.dataTransfer.effectAllowed = 'move'
          e.dataTransfer.setData('text/x-page', node.id)
        }}
        onDragEnd={() => { ctx.setGlisse(null); ctx.setCible(null) }}
        onDragOver={e => {
          if (!glisse || glisse === node.id) return
          e.preventDefault()
          const where = zone(e)
          if (cible?.id !== node.id || cible?.where !== where) ctx.setCible({ id: node.id, where })
        }}
        onDrop={e => ctx.lacher(e, node.id)}
        onClick={() => ctx.onOpen(node.id)}
        title={pageLabel(node)}
        data-page-id={node.id}
      >
        {ici === 'before' && <span className="nb-drop-line" style={{ top: -1 }} />}
        {ici === 'after' && <span className="nb-drop-line" style={{ bottom: -1 }} />}

        <button
          type="button"
          className="nb-tree-toggle"
          onClick={e => { e.stopPropagation(); ctx.basculer(node.id) }}
          aria-label={ouvert ? 'Replier' : 'Déplier'}
          style={{ visibility: aEnfants ? 'visible' : 'hidden' }}
        >
          <Icon name={ouvert ? 'chevronD' : 'chevronR'} size={12} />
        </button>
        <span style={{ fontSize: 14, width: 18, textAlign: 'center', flexShrink: 0 }}>{node.icon || '📄'}</span>
        <span className="nb-tree-label" style={{ color: node.title?.trim() ? undefined : 'var(--ink-4)' }}>
          {pageLabel(node)}
        </span>

        {canWrite && (
          <span className={`nb-tree-actions ${menu === node.id ? 'open' : ''}`} onClick={e => e.stopPropagation()} style={{ position: 'relative' }}>
            <button type="button" className="nb-tree-btn" title="Plus d'actions"
                    onClick={() => ctx.setMenu(menu === node.id ? null : node.id)}>
              <Icon name="more" size={14} />
            </button>
            <button type="button" className="nb-tree-btn" title="Ajouter une sous-page"
                    onClick={() => ctx.creerDans(node.id)}>
              <Icon name="plus" size={13} />
            </button>
            <Popover open={menu === node.id} onClose={() => ctx.setMenu(null)} width={210} align="right">
              <MenuItem icon={<Icon name="plus" size={13} />} onClick={() => { ctx.setMenu(null); ctx.creerDans(node.id) }}>
                Ajouter une sous-page
              </MenuItem>
              <MenuItem icon={<Icon name="trash" size={13} />} danger onClick={() => { ctx.setMenu(null); ctx.onTrash(node.id) }}>
                Mettre à la corbeille
              </MenuItem>
            </Popover>
          </span>
        )}
      </div>

      {ouvert && aEnfants && node.children.map(c => <TreeRow key={c.id} node={c} depth={depth + 1} ctx={ctx} />)}
      {ouvert && !aEnfants && (
        <div style={{ fontSize: 12.5, color: 'var(--ink-4)', padding: `3px 0 3px ${34 + depth * 14}px` }}>
          Aucune sous-page
        </div>
      )}
    </>
  )
}

/**
 * Arborescence des pages, à la Notion : dérouler, ajouter une sous-page au
 * survol, glisser-déposer pour réordonner ou ranger dans une autre page.
 *
 * Lâcher sur le haut ou le bas d'une ligne place avant ou après ; sur le
 * milieu, range dedans.
 */
export default function PageTree({ tree, notebookId, activeId, canWrite, onOpen, onCreate, onMove, onTrash }) {
  const [ouvertes, setOuvertes] = useState(() => lireOuvertes(notebookId))
  const [glisse, setGlisse] = useState(null)       // id de la page déplacée
  const [cible, setCible] = useState(null)         // { id, where }
  const [menu, setMenu] = useState(null)           // page dont le menu est ouvert

  // La page ouverte est toujours visible : on déroule ses ancêtres, une fois
  // par page ouverte (on peut ensuite les replier à la main).
  const [derouleePour, setDerouleePour] = useState(null)
  if (activeId && activeId !== derouleePour && tree.byId.has(activeId)) {
    setDerouleePour(activeId)
    const aDerouler = ancestorsOf(tree.byId, activeId).map(a => a.id)
    if (!aDerouler.every(id => ouvertes.has(id))) setOuvertes(new Set([...ouvertes, ...aDerouler]))
  }

  useEffect(() => {
    try { localStorage.setItem(cleOuvertes(notebookId), JSON.stringify([...ouvertes])) } catch { /* navigation privée */ }
  }, [ouvertes, notebookId])

  const ouvrir = id => setOuvertes(prev => (prev.has(id) ? prev : new Set([...prev, id])))

  const ctx = {
    activeId, ouvertes, cible, glisse, menu, canWrite,
    setGlisse, setCible, setMenu, onOpen, onTrash,
    basculer: id => setOuvertes(prev => {
      const s = new Set(prev)
      if (s.has(id)) s.delete(id); else s.add(id)
      return s
    }),
    creerDans: id => { ouvrir(id); onCreate(id) },
    lacher: (e, targetId) => {
      e.preventDefault()
      const id = glisse ?? e.dataTransfer.getData('text/x-page')
      const where = cible?.id === targetId ? cible.where : 'inside'
      setGlisse(null); setCible(null)
      const dest = computeMove(tree, id, targetId, where)
      if (!dest) return
      if (where === 'inside') ouvrir(targetId)
      onMove(id, dest)
    },
  }

  return (
    <div onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setCible(null) }}>
      {tree.roots.map(n => <TreeRow key={n.id} node={n} depth={0} ctx={ctx} />)}

      {/* Lâcher ici : la page remonte à la racine, en dernier. */}
      {glisse && (
        <div
          className="nb-tree-rootdrop"
          onDragOver={e => { e.preventDefault(); setCible(null) }}
          onDrop={e => {
            e.preventDefault()
            const id = glisse
            setGlisse(null); setCible(null)
            const derniere = tree.roots.filter(r => r.id !== id).at(-1)
            const dest = derniere ? computeMove(tree, id, derniere.id, 'after') : { parent_id: null, position: 0 }
            if (dest) onMove(id, dest)
          }}
        >
          Déposer à la racine
        </div>
      )}

      {tree.roots.length === 0 && (
        <div style={{ fontSize: 12.5, color: 'var(--ink-4)', padding: '6px 8px' }}>
          Aucune page pour l’instant.
        </div>
      )}
    </div>
  )
}
