import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { taskPriority } from '../../tasks/hooks/useTasks'
import { pageLabel } from '../lib/pageTree'

function Ligne({ t, members, pagesById, notebookId, canWrite, onUpdate, onRemove }) {
  const fait = t.status === 'termine'
  const enRetard = !fait && t.due_date && t.due_date < new Date().toISOString().split('T')[0]
  const pr = taskPriority(t.priority)
  const page = t.page_id ? pagesById.get(t.page_id) : null

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 8px', borderRadius: 8, background: 'var(--paper-2)', border: '1px solid var(--line)' }}>
      <input
        type="checkbox"
        checked={fait}
        disabled={!canWrite}
        onChange={e => onUpdate(t.id, { status: e.target.checked ? 'termine' : 'a_faire' })}
        style={{ width: 15, height: 15, cursor: 'pointer', accentColor: 'var(--ember)', flexShrink: 0 }}
      />
      <span style={{ flex: 1, fontSize: 13.5, color: fait ? 'var(--ink-4)' : 'var(--ink)', textDecoration: fait ? 'line-through' : 'none', minWidth: 0 }}>
        {t.title}
        {page && (
          <Link to={`/carnets/${notebookId}/p/${page.id}`} className="nb-task-page" title="Ouvrir la page d'où vient la tâche">
            {page.icon || '📄'} {pageLabel(page)}
          </Link>
        )}
      </span>
      {t.priority !== 'normale' && (
        <span style={{ fontSize: 10.5, color: pr.fg, fontWeight: 500 }}>{pr.label}</span>
      )}
      <select
        className="field"
        style={{ fontSize: 11.5, padding: '2px 5px', width: 112 }}
        value={t.assigned_to ?? ''}
        disabled={!canWrite}
        onChange={e => onUpdate(t.id, { assigned_to: e.target.value || null })}
      >
        <option value="">personne</option>
        {members.map(m => <option key={m.id} value={m.id}>{m.prenom} {m.nom}</option>)}
      </select>
      {t.due_date && (
        <span style={{ fontSize: 11.5, color: enRetard ? 'var(--bad)' : 'var(--ink-3)', whiteSpace: 'nowrap' }}>
          {new Date(t.due_date + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
        </span>
      )}
      {canWrite && (
        <button onClick={() => onRemove(t.id)} title="Supprimer"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-4)', padding: 3, flexShrink: 0 }}>
          <Icon name="x" size={12} />
        </button>
      )}
    </div>
  )
}

/**
 * Toutes les tâches du carnet, qu'elles aient été prises dans une page ou
 * ajoutées ici. Ce sont des lignes de `tasks` : elles remontent aussi dans
 * « Mes tâches » de la personne assignée.
 */
export default function NotebookTasks({ notebookId, tasks, members, pagesById, canWrite }) {
  const { tasks: liste, loading, create, update, remove } = tasks
  const run = useAction()
  const [titre, setTitre] = useState('')
  const [qui, setQui] = useState('')
  const [quand, setQuand] = useState('')
  const [voirFaits, setVoirFaits] = useState(false)

  const ouverts = liste.filter(t => t.status !== 'termine' && t.status !== 'annule')
  const faits = liste.filter(t => t.status === 'termine' || t.status === 'annule')

  async function ajouter(e) {
    e.preventDefault()
    if (!titre.trim()) return
    const ok = await run(() => create({ title: titre, assignedTo: qui, dueDate: quand, notebookId }),
                         { succes: 'Point ajouté' })
    if (ok) { setTitre(''); setQui(''); setQuand('') }
  }

  const props = {
    members, pagesById, notebookId, canWrite,
    onUpdate: (id, f) => run(() => update(id, f)),
    onRemove: id => run(() => remove(id)),
  }

  return (
    <div>
      <div className="nb-section-title">
        À faire {ouverts.length > 0 && `· ${ouverts.length}`}
      </div>

      {canWrite && (
        <form onSubmit={ajouter} style={{ display: 'flex', gap: 6, marginBottom: 10, flexWrap: 'wrap' }}>
          <input className="field" style={{ flex: 1, minWidth: 170, fontSize: 13 }}
                 placeholder="Un point à traiter…" value={titre} onChange={e => setTitre(e.target.value)} />
          <select className="field" style={{ fontSize: 12.5, width: 128 }} value={qui} onChange={e => setQui(e.target.value)}>
            <option value="">personne</option>
            {members.map(m => <option key={m.id} value={m.id}>{m.prenom} {m.nom}</option>)}
          </select>
          <input className="field" type="date" style={{ fontSize: 12.5, width: 138 }} value={quand} onChange={e => setQuand(e.target.value)} />
          <button type="submit" className="btn-ember" disabled={!titre.trim()} style={{ fontSize: 13 }} aria-label="Ajouter le point">
            <Icon name="plus" size={12} />
          </button>
        </form>
      )}

      {loading ? (
        <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>Chargement…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          {ouverts.map(t => <Ligne key={t.id} t={t} {...props} />)}
          {ouverts.length === 0 && faits.length === 0 && (
            <div style={{ fontSize: 13, color: 'var(--ink-4)', textAlign: 'center', padding: '8px 0' }}>
              Rien à faire pour l'instant. Dans une page, tapez /tâche pour en créer une.
            </div>
          )}
          {faits.length > 0 && (
            <>
              <button className="btn-ghost flex items-center gap-1.5" style={{ fontSize: 12.5, alignSelf: 'flex-start', marginTop: 4 }}
                      onClick={() => setVoirFaits(v => !v)}>
                <Icon name={voirFaits ? 'chevronD' : 'chevronR'} size={12} />
                {faits.length} fait{faits.length > 1 ? 's' : ''}
              </button>
              {voirFaits && faits.map(t => <Ligne key={t.id} t={t} {...props} />)}
            </>
          )}
        </div>
      )}
    </div>
  )
}
