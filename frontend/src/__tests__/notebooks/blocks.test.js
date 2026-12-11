import { describe, it, expect } from 'vitest'
import {
  blocksToText, extractMentions, normalize, escapeLike, snippet, blocksForTemplate,
} from '../../features/notebooks/lib/blocks'

const DOC = [
  { id: '1', type: 'heading', props: { level: 2 }, content: [{ type: 'text', text: 'Décisions', styles: {} }], children: [] },
  {
    id: '2', type: 'paragraph', children: [],
    content: [
      { type: 'text', text: 'Validé avec ', styles: {} },
      { type: 'mention', props: { userId: 'u2', label: 'Léah Toledano' } },
      { type: 'text', text: ', voir ', styles: {} },
      { type: 'link', href: 'https://x.fr', content: [{ type: 'text', text: 'le devis', styles: {} }] },
    ],
  },
  {
    id: '3', type: 'bulletListItem', content: [{ type: 'text', text: 'Parent', styles: {} }],
    children: [{ id: '4', type: 'paragraph', content: [{ type: 'mention', props: { userId: 'u3', label: 'Tom' } }], children: [] }],
  },
  { id: '5', type: 'task', props: { taskId: 't1' }, children: [] },
  {
    id: '6', type: 'table', children: [],
    content: { type: 'tableContent', rows: [{ cells: [[{ type: 'text', text: 'A', styles: {} }], { type: 'tableCell', content: [{ type: 'mention', props: { userId: 'u2', label: 'Léah' } }] }] }] },
  },
]

describe('blocksToText', () => {
  it('aplatit le document, mentions, liens, enfants et tâches compris', () => {
    const t = blocksToText(DOC, { t1: 'Relancer le client' })
    expect(t).toBe('Décisions\nValidé avec @Léah Toledano, voir le devis\nParent\n@Tom\nRelancer le client\nA | @Léah')
  })
})

describe('extractMentions', () => {
  it('trouve chaque membre cité une seule fois, jusque dans les enfants et les tableaux', () => {
    expect(extractMentions(DOC).sort()).toEqual(['u2', 'u3'])
  })
})

describe('recherche', () => {
  it('normalise comme immutable_unaccent(lower()) en base', () => {
    expect(normalize('Réunion de Bureau — Élection')).toBe('reunion de bureau — election')
  })
  it('échappe les jokers LIKE', () => {
    expect(escapeLike('100%_sûr\\')).toBe('100\\%\\_sûr\\\\')
  })
  it('extrait le passage autour du terme, accents ignorés', () => {
    const s = snippet('Un long texte avant. La réunion a validé le budget. Puis encore du texte après.', 'reunion', 15)
    expect(s).toContain('réunion')
    expect(s.startsWith('…')).toBe(true)
  })
})

describe('blocksForTemplate', () => {
  it('une tâche liée devient une case à cocher ; une vierge reste une tâche', () => {
    const r = blocksForTemplate([
      { id: 'a', type: 'task', props: { taskId: 't1' }, children: [] },
      { id: 'b', type: 'task', props: { taskId: '' }, children: [] },
      { id: 'c', type: 'paragraph', content: [], children: [] },
    ], { t1: 'Réserver la salle' })
    expect(r[0]).toMatchObject({ type: 'checkListItem', content: 'Réserver la salle' })
    expect(r[1]).toMatchObject({ type: 'task', props: { taskId: '' } })
    // Les identifiants de blocs ne sont pas recopiés : chaque page a les siens.
    expect(r[2].id).toBeUndefined()
  })
})
