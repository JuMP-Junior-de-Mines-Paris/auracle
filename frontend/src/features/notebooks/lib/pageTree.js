/**
 * Arborescence des pages d'un carnet.
 *
 * La base stocke une liste plate (parent_id, position) ; tout ce qui est
 * « arbre » se calcule ici, en fonctions pures, pour être testé sans base.
 * Les positions sont fractionnaires : insérer entre deux pages ne touche
 * qu'une ligne, au lieu de renuméroter toutes les sœurs.
 */

const parOrdre = (a, b) =>
  (a.position - b.position) || String(a.created_at ?? '').localeCompare(String(b.created_at ?? ''))

/** { roots, byId } — byId contient les nœuds vivants, avec leurs enfants triés. */
export function buildTree(pages) {
  const byId = new Map()
  for (const p of pages) {
    if (!p.trashed_at) byId.set(p.id, { ...p, children: [] })
  }
  const roots = []
  for (const n of byId.values()) {
    const parent = n.parent_id ? byId.get(n.parent_id) : null
    // Un parent absent (corbeille, droits) : la page remonte à la racine
    // plutôt que de disparaître.
    if (parent) parent.children.push(n)
    else roots.push(n)
  }
  for (const n of byId.values()) n.children.sort(parOrdre)
  roots.sort(parOrdre)
  return { roots, byId }
}

/** Chemin de la racine jusqu'au parent de la page (exclue). */
export function ancestorsOf(byId, id) {
  const chemin = []
  const vus = new Set()
  let n = byId.get(id)
  while (n?.parent_id && byId.has(n.parent_id) && !vus.has(n.parent_id)) {
    vus.add(n.parent_id)
    n = byId.get(n.parent_id)
    chemin.unshift(n)
  }
  return chemin
}

export function descendantIds(byId, id) {
  const out = new Set()
  const pile = [...(byId.get(id)?.children ?? [])]
  while (pile.length) {
    const n = pile.pop()
    if (out.has(n.id)) continue
    out.add(n.id)
    pile.push(...n.children)
  }
  return out
}

/** Une position strictement entre deux autres (null = pas de voisin). */
export function positionBetween(avant, apres) {
  if (avant == null && apres == null) return 0
  if (avant == null) return apres - 1
  if (apres == null) return avant + 1
  return (avant + apres) / 2
}

/** Position d'une nouvelle page placée en dernier parmi ces sœurs. */
export function positionAfterLast(siblings) {
  if (!siblings?.length) return 0
  return Math.max(...siblings.map(s => s.position)) + 1
}

/**
 * Où ranger `dragId` lâché sur `targetId`.
 *   where : 'before' | 'after' | 'inside'
 * Renvoie { parent_id, position }, ou null si le geste est impossible
 * (sur elle-même, dans sa propre descendance).
 */
export function computeMove({ roots, byId }, dragId, targetId, where) {
  if (!byId.has(dragId) || !byId.has(targetId) || dragId === targetId) return null
  if (descendantIds(byId, dragId).has(targetId)) return null

  const cible = byId.get(targetId)

  if (where === 'inside') {
    const enfants = cible.children.filter(c => c.id !== dragId)
    return { parent_id: targetId, position: positionAfterLast(enfants) }
  }

  const parentId = cible.parent_id && byId.has(cible.parent_id) ? cible.parent_id : null
  const soeurs = (parentId ? byId.get(parentId).children : roots).filter(c => c.id !== dragId)
  const i = soeurs.findIndex(s => s.id === targetId)
  const avant = where === 'before' ? soeurs[i - 1] : soeurs[i]
  const apres = where === 'before' ? soeurs[i] : soeurs[i + 1]
  return { parent_id: parentId, position: positionBetween(avant?.position ?? null, apres?.position ?? null) }
}

/** Titre affichable — une page sans titre reste cliquable. */
export const pageLabel = p => (p?.title?.trim() ? p.title.trim() : 'Sans titre')
