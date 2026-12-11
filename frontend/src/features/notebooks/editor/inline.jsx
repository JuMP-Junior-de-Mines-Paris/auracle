import { createReactInlineContentSpec } from '@blocknote/react'
import { useEditorEnv } from './env'
import { colorFor, nomComplet } from '../lib/look'
import { pageLabel } from '../lib/pageTree'

/**
 * Mention d'un membre. Le libellé est gardé dans le document (il reste
 * lisible si le membre part), mais on affiche le nom à jour s'il existe.
 */
function MentionChip({ userId, label }) {
  const { membersById } = useEditorEnv()
  const m = membersById.get(userId)
  const nom = m ? nomComplet(m) : label
  return (
    <span
      className="nb-mention"
      style={{ '--mention': colorFor(userId) }}
      title={m?.email ?? undefined}
    >
      @{nom}
    </span>
  )
}

export const Mention = createReactInlineContentSpec(
  {
    type: 'mention',
    propSchema: { userId: { default: '' }, label: { default: '' } },
    content: 'none',
  },
  {
    render: ({ inlineContent }) => (
      <MentionChip userId={inlineContent.props.userId} label={inlineContent.props.label} />
    ),
  }
)

/** Lien vers une autre page du carnet — titre et icône suivent les renommages. */
function PageLinkChip({ pageId, label }) {
  const { pagesById, openPage } = useEditorEnv()
  const p = pagesById.get(pageId)
  return (
    <span
      className={`nb-pagelink ${p ? '' : 'nb-pagelink-dead'}`}
      onMouseDown={e => e.preventDefault()}
      onClick={() => { if (p) openPage(pageId) }}
      role="link"
      title={p ? 'Ouvrir la page' : 'Page supprimée ou à la corbeille'}
    >
      <span style={{ marginRight: 3 }}>{p?.icon || '📄'}</span>
      {p ? pageLabel(p) : label || 'Page introuvable'}
    </span>
  )
}

export const PageLink = createReactInlineContentSpec(
  {
    type: 'pageLink',
    propSchema: { pageId: { default: '' }, label: { default: '' } },
    content: 'none',
  },
  {
    render: ({ inlineContent }) => (
      <PageLinkChip pageId={inlineContent.props.pageId} label={inlineContent.props.label} />
    ),
  }
)
