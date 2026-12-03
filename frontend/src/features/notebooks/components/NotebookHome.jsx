import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import EmojiPicker from './EmojiPicker'
import Partage from './Partage'
import NotebookTasks from './NotebookTasks'
import { pageLabel } from '../lib/pageTree'
import { ilYa } from '../lib/look'

/** Titre ou description modifiable sur place, par l'auteur du carnet. */
function Editable({ value, onSave, enabled, placeholder, style, multiline }) {
  const [edition, setEdition] = useState(false)
  const [v, setV] = useState(value ?? '')
  if (!enabled || !edition) {
    return (
      <div
        style={{ ...style, cursor: enabled ? 'text' : 'default', color: value ? style?.color : 'var(--ink-4)' }}
        onClick={() => { if (enabled) { setV(value ?? ''); setEdition(true) } }}
        title={enabled ? 'Cliquer pour modifier' : undefined}
      >
        {value || (enabled ? placeholder : '')}
      </div>
    )
  }
  const Tag = multiline ? 'textarea' : 'input'
  const valider = () => { setEdition(false); if (v.trim() !== (value ?? '').trim()) onSave(v.trim()) }
  return (
    <Tag
      autoFocus
      value={v}
      onChange={e => setV(e.target.value)}
      onBlur={valider}
      onKeyDown={e => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); valider() }
        if (e.key === 'Escape') setEdition(false)
      }}
      style={{ ...style, width: '100%', border: 'none', outline: 'none', background: 'transparent', padding: 0, resize: 'none', font: 'inherit' }}
    />
  )
}

/** L'accueil d'un carnet : ce qu'il contient, qui le voit, ce qu'il reste à faire. */
export default function NotebookHome({
  notebook, shares, members, estAuteur, canWrite, notebookApi, tree, tasks, templates, onCreatePage, onOpen,
}) {
  const run = useAction()
  const [emoji, setEmoji] = useState(false)

  return (
    <div style={{ minHeight: '100%', background: 'var(--surface)' }}>
      <div style={{ maxWidth: 900, margin: '0 auto', padding: '44px 40px 80px' }}>
        <div style={{ position: 'relative', display: 'inline-block' }}>
          <button type="button" className="nb-page-icon" disabled={!estAuteur} onClick={() => setEmoji(v => !v)} aria-label="Icône du carnet">
            {notebook.icon || '📓'}
          </button>
          <EmojiPicker open={emoji} onClose={() => setEmoji(false)}
                       onPick={e => run(() => notebookApi.update({ icon: e }))} />
        </div>

        <Editable
          value={notebook.title}
          enabled={estAuteur}
          placeholder="Titre du carnet"
          onSave={v => v && run(() => notebookApi.update({ title: v }), { succes: 'Carnet renommé' })}
          style={{ fontSize: 34, fontWeight: 650, letterSpacing: '-0.03em', lineHeight: 1.15, margin: '6px 0 4px', color: 'var(--ink)' }}
        />
        <Editable
          value={notebook.description}
          enabled={estAuteur}
          multiline
          placeholder="Ajouter une description…"
          onSave={v => run(() => notebookApi.update({ description: v || null }))}
          style={{ fontSize: 14, color: 'var(--ink-3)', marginBottom: 18, lineHeight: 1.5 }}
        />

        {notebook.archived && (
          <div className="card-flat" style={{ padding: '10px 14px', fontSize: 13, color: 'var(--ink-2)', marginBottom: 14 }}>
            Ce carnet est archivé : il reste lisible, mais on ne peut plus y écrire.
          </div>
        )}

        <div style={{ marginBottom: 28 }}>
          <Partage
            notebook={notebook} shares={shares} membres={members} estAuteur={estAuteur}
            onUpdate={notebookApi.update} onInvite={notebookApi.invite} onRevoke={notebookApi.revoke}
          />
        </div>

        <div className="nb-section-title">Pages</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 10, marginBottom: 14 }}>
          {tree.roots.map(p => (
            <button key={p.id} type="button" className="nb-page-card" onClick={() => onOpen(p.id)}>
              <span style={{ fontSize: 22 }}>{p.icon || '📄'}</span>
              <span style={{ fontSize: 14, fontWeight: 500, color: p.title?.trim() ? 'var(--ink)' : 'var(--ink-4)' }}>{pageLabel(p)}</span>
              <span style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>
                {p.children.length > 0 && `${p.children.length} sous-page${p.children.length > 1 ? 's' : ''} · `}
                {ilYa(p.updated_at ?? p.created_at)}
              </span>
            </button>
          ))}
          {canWrite && (
            <button type="button" className="nb-page-card nb-page-card-new" onClick={() => onCreatePage(null)}>
              <Icon name="plus" size={18} />
              <span style={{ fontSize: 13.5 }}>Nouvelle page</span>
            </button>
          )}
        </div>

        {canWrite && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 34 }}>
            <span style={{ fontSize: 12.5, color: 'var(--ink-4)', marginRight: 4 }}>Ou partir d’un modèle :</span>
            {templates.map(t => (
              <button key={t.key} type="button" className="nb-template-chip" title={t.description} onClick={() => onCreatePage(null, t)}>
                <span>{t.icon}</span> {t.title}
              </button>
            ))}
          </div>
        )}

        <NotebookTasks
          notebookId={notebook.id}
          tasks={tasks}
          members={members}
          pagesById={tree.byId}
          canWrite={canWrite}
        />
      </div>
    </div>
  )
}
