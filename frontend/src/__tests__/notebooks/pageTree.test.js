import { describe, it, expect } from 'vitest'
import {
  buildTree, ancestorsOf, descendantIds, positionBetween, positionAfterLast, computeMove, pageLabel,
} from '../../features/notebooks/lib/pageTree'

//   A
//   ├─ A1
//   │   └─ A1a
//   └─ A2
//   B
//   C (à la corbeille)
const PAGES = [
  { id: 'B', parent_id: null, position: 1, title: 'B' },
  { id: 'A', parent_id: null, position: 0, title: 'A' },
  { id: 'A2', parent_id: 'A', position: 5, title: 'A2' },
  { id: 'A1', parent_id: 'A', position: 2, title: 'A1' },
  { id: 'A1a', parent_id: 'A1', position: 0, title: 'A1a' },
  { id: 'C', parent_id: null, position: 2, title: 'C', trashed_at: '2026-11-01T10:00:00Z' },
]

describe('buildTree', () => {
  it('range et trie, sans les pages à la corbeille', () => {
    const { roots, byId } = buildTree(PAGES)
    expect(roots.map(r => r.id)).toEqual(['A', 'B'])
    expect(byId.get('A').children.map(c => c.id)).toEqual(['A1', 'A2'])
    expect(byId.has('C')).toBe(false)
  })

  it('remonte à la racine une page dont le parent est invisible', () => {
    const { roots } = buildTree([{ id: 'X', parent_id: 'absent', position: 0 }])
    expect(roots.map(r => r.id)).toEqual(['X'])
  })
})

describe('parenté', () => {
  const t = buildTree(PAGES)
  it('donne le chemin depuis la racine', () => {
    expect(ancestorsOf(t.byId, 'A1a').map(a => a.id)).toEqual(['A', 'A1'])
    expect(ancestorsOf(t.byId, 'A')).toEqual([])
  })
  it('liste toute la descendance', () => {
    expect([...descendantIds(t.byId, 'A')].sort()).toEqual(['A1', 'A1a', 'A2'])
  })
})

describe('positions', () => {
  it('se glisse strictement entre deux voisins', () => {
    expect(positionBetween(1, 2)).toBe(1.5)
    expect(positionBetween(null, 3)).toBeLessThan(3)
    expect(positionBetween(3, null)).toBeGreaterThan(3)
    expect(positionBetween(null, null)).toBe(0)
  })
  it('place une nouvelle page en dernier', () => {
    expect(positionAfterLast([])).toBe(0)
    expect(positionAfterLast([{ position: 4 }, { position: 9 }])).toBe(10)
  })
})

describe('computeMove', () => {
  const t = buildTree(PAGES)

  it('range dans une page, en dernier', () => {
    expect(computeMove(t, 'B', 'A', 'inside')).toEqual({ parent_id: 'A', position: 6 })
  })

  it('place avant ou après une sœur', () => {
    const avant = computeMove(t, 'A2', 'A1', 'before')
    expect(avant.parent_id).toBe('A')
    expect(avant.position).toBeLessThan(2)

    const apres = computeMove(t, 'B', 'A1', 'after')
    expect(apres.parent_id).toBe('A')
    expect(apres.position).toBeGreaterThan(2)
    expect(apres.position).toBeLessThan(5)
  })

  it('remonte une sous-page à la racine', () => {
    const d = computeMove(t, 'A1a', 'B', 'after')
    expect(d.parent_id).toBeNull()
    expect(d.position).toBeGreaterThan(1)
  })

  it('refuse de ranger une page dans sa propre descendance', () => {
    expect(computeMove(t, 'A', 'A1a', 'inside')).toBeNull()
    expect(computeMove(t, 'A', 'A1', 'before')).toBeNull()
    expect(computeMove(t, 'A', 'A', 'inside')).toBeNull()
  })
})

describe('pageLabel', () => {
  it('donne « Sans titre » à une page vide', () => {
    expect(pageLabel({ title: '   ' })).toBe('Sans titre')
    expect(pageLabel({ title: ' Passation ' })).toBe('Passation')
  })
})
