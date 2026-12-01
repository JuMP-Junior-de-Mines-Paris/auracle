import { BlockNoteSchema } from '@blocknote/core'
import { TaskBlock } from './TaskBlock'
import { Mention, PageLink } from './inline'

/**
 * Les blocs d'une page de carnet : ceux de BlockNote, plus la tâche
 * (liée à la table `tasks`), la mention d'un membre et le lien de page.
 *
 * Ne retirer ni renommer aucun type : les documents déjà écrits les
 * contiennent, et un type inconnu du schéma est perdu à l'ouverture.
 */
export const schema = BlockNoteSchema.create().extend({
  blockSpecs: { task: TaskBlock() },
  inlineContentSpecs: { mention: Mention, pageLink: PageLink },
})

/** Le fragment Yjs qui porte le document — même nom partout. */
export const FRAGMENT = 'document-store'
