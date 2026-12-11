/**
 * Lecture des blocs BlockNote, sans éditeur.
 *
 * Sert à tenir l'instantané texte d'une page (recherche, aperçu) et la
 * liste des membres mentionnés, à partir de `editor.document`.
 */

function inlineToText(items) {
  if (!Array.isArray(items)) return ''
  return items.map(it => {
    if (!it) return ''
    if (typeof it === 'string') return it
    switch (it.type) {
      case 'text': return it.text ?? ''
      case 'link': return inlineToText(it.content)
      case 'mention': return '@' + (it.props?.label ?? '')
      case 'pageLink': return it.props?.label ?? ''
      default: return inlineToText(it.content)
    }
  }).join('')
}

function contentToText(content) {
  if (!content) return ''
  if (Array.isArray(content)) return inlineToText(content)
  if (content.type === 'tableContent') {
    return (content.rows ?? [])
      .map(r => (r.cells ?? []).map(c => inlineToText(Array.isArray(c) ? c : c?.content)).join(' | '))
      .join('\n')
  }
  return ''
}

/** Texte brut d'un document, un bloc par ligne. */
export function blocksToText(blocks, taskTitles = {}) {
  const lignes = []
  const visiter = liste => {
    for (const b of liste ?? []) {
      if (b.type === 'task') {
        const t = taskTitles[b.props?.taskId]
        if (t) lignes.push(t)
      } else {
        const t = contentToText(b.content)
        if (t.trim()) lignes.push(t)
      }
      visiter(b.children)
    }
  }
  visiter(blocks)
  return lignes.join('\n')
}

/** Identifiants des membres cités par @mention, sans doublon. */
export function extractMentions(blocks) {
  const ids = new Set()
  const inline = items => {
    for (const it of Array.isArray(items) ? items : []) {
      if (it?.type === 'mention' && it.props?.userId) ids.add(it.props.userId)
      else if (it?.content) inline(it.content)
    }
  }
  const visiter = liste => {
    for (const b of liste ?? []) {
      if (Array.isArray(b.content)) inline(b.content)
      else if (b.content?.type === 'tableContent') {
        for (const r of b.content.rows ?? []) for (const c of r.cells ?? []) inline(Array.isArray(c) ? c : c?.content)
      }
      visiter(b.children)
    }
  }
  visiter(blocks)
  return [...ids]
}

/** Minuscules sans accents — comme immutable_unaccent(lower()) en base. */
export function normalize(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

/** Échappe % _ et \ pour un motif LIKE. */
export function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, m => '\\' + m)
}

/** Extrait autour de la première occurrence, pour les résultats de recherche. */
export function snippet(text, query, rayon = 60) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (!t) return ''
  const i = query ? normalize(t).indexOf(normalize(query).trim()) : -1
  if (i < 0) return t.length > rayon * 2 ? t.slice(0, rayon * 2) + '…' : t
  const debut = Math.max(0, i - rayon)
  const fin = Math.min(t.length, i + query.trim().length + rayon)
  return (debut > 0 ? '…' : '') + t.slice(debut, fin) + (fin < t.length ? '…' : '')
}

/**
 * Prépare des blocs pour en faire un modèle : un bloc tâche pointe vers
 * une tâche précise, qu'on ne veut pas partager entre pages — il redevient
 * un bloc tâche vierge, avec le titre en case à cocher juste avant.
 */
export function blocksForTemplate(blocks, taskTitles = {}) {
  return (blocks ?? []).map(b => {
    const enfants = blocksForTemplate(b.children, taskTitles)
    if (b.type === 'task') {
      const titre = taskTitles[b.props?.taskId]
      return titre
        ? { type: 'checkListItem', props: { checked: false }, content: titre, children: enfants }
        : { type: 'task', props: { taskId: '' }, children: enfants }
    }
    // eslint-disable-next-line no-unused-vars
    const { id, ...reste } = b
    return { ...reste, children: enfants }
  })
}
