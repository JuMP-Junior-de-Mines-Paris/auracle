import { describe, it, expect } from 'vitest'
import { BlockNoteEditor } from '@blocknote/core'
import { blocksToYDoc, yDocToBlocks } from '@blocknote/core/yjs'
import { schema, FRAGMENT } from '../../features/notebooks/editor/schema'
import { BUILTIN_TEMPLATES } from '../../features/notebooks/lib/templates'
import { blocksForTemplate } from '../../features/notebooks/lib/blocks'

/**
 * Tout contenu versé dans une page passe par le document Yjs. On vérifie
 * ici, avec le vrai schéma, que ce que produisent les modèles et la
 * migration 022 y entre et en ressort intact — un type ou une propriété
 * inconnus feraient perdre du contenu sans erreur visible.
 */
const editor = BlockNoteEditor.create({ schema })
const allerRetour = blocs => yDocToBlocks(editor, blocksToYDoc(editor, blocs, FRAGMENT), FRAGMENT)

describe('schéma des pages', () => {
  it('connaît les blocs du carnet', () => {
    expect(Object.keys(editor.schema.blockSchema)).toContain('task')
    expect(Object.keys(editor.schema.inlineContentSchema)).toEqual(expect.arrayContaining(['mention', 'pageLink']))
  })

  for (const t of BUILTIN_TEMPLATES) {
    it(`le modèle « ${t.title} » passe dans le document collaboratif`, () => {
      const { blocks } = t.make()
      const r = allerRetour(blocks)
      expect(r.map(b => b.type)).toEqual(blocks.map(b => b.type))
    })
  }

  it('les tâches, mentions et liens de page survivent à l’aller-retour', () => {
    const r = allerRetour([
      { type: 'task', props: { taskId: 'abc' } },
      { type: 'paragraph', content: [
        { type: 'mention', props: { userId: 'u1', label: 'Léah' } },
        { type: 'text', text: ' voir ', styles: {} },
        { type: 'pageLink', props: { pageId: 'p9', label: 'Budget' } },
      ] },
    ])
    expect(r[0].props.taskId).toBe('abc')
    expect(r[1].content[0]).toMatchObject({ type: 'mention', props: { userId: 'u1', label: 'Léah' } })
    expect(r[1].content[2]).toMatchObject({ type: 'pageLink', props: { pageId: 'p9' } })
  })

  it('accepte le format de la reprise des anciennes notes (migration 022)', () => {
    // Exactement la forme produite par le jsonb_build_object de la migration.
    const reprise = [
      { type: 'paragraph', content: [
        { type: 'text', text: '📌 Léah Toledano', styles: { bold: true } },
        { type: 'text', text: ' · 10/09/2026 12:00', styles: { textColor: 'gray' } },
      ] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Budget validé\nÀ présenter en AG', styles: {} }] },
      { type: 'paragraph', content: [] },
    ]
    const r = allerRetour(reprise)
    expect(r).toHaveLength(3)
    expect(r[0].content[0]).toMatchObject({ text: '📌 Léah Toledano', styles: { bold: true } })
    expect(r[0].content[1].styles.textColor).toBe('gray')
    // Les retours à la ligne d'une note restent dans le même bloc.
    const texte = r[1].content.map(c => c.text ?? '\n').join('')
    expect(texte).toContain('Budget validé')
    expect(texte).toContain('À présenter en AG')
  })

  it('un modèle enregistré depuis une page se rejoue', () => {
    const page = allerRetour(BUILTIN_TEMPLATES[0].make().blocks)
    const modele = blocksForTemplate(page, {})
    expect(allerRetour(modele)).toHaveLength(page.length)
  })
})
