import { useState, useEffect, useRef } from 'react'
import { createReactBlockSpec } from '@blocknote/react'
import { useEditorEnv } from './env'
import { colorFor, initiales } from '../lib/look'

/**
 * Bloc « Tâche » : une vraie ligne de la table `tasks`, pas une case à
 * cocher décorative. Le document ne garde que son identifiant ; titre,
 * responsable, échéance et état vivent en base. C'est ce qui fait remonter
 * une action notée en réunion dans « Mes tâches » de la personne.
 *
 * Effacer le bloc n'efface pas la tâche : un retour arrière malheureux ne
 * doit pas faire disparaître le travail de quelqu'un. Elle reste listée sur
 * l'accueil du carnet et dans « Mes tâches ».
 */

const ligne = {
  display: 'flex', alignItems: 'center', gap: 8, width: '100%',
  padding: '5px 8px', borderRadius: 8, background: 'var(--paper-2)', border: '1px solid var(--line)',
  fontSize: 14.5, lineHeight: 1.4,
}

const nu = {
  border: 'none', background: 'transparent', outline: 'none', font: 'inherit', color: 'inherit', padding: 0,
}

/**
 * Blocs tâche tout juste insérés par le menu « / » : eux seuls prennent le
 * focus. Un bloc vierge venu d'un modèle ou d'un autre membre ne doit pas
 * voler le curseur à celui qui écrit ailleurs dans la page.
 */
export const tachesAFocaliser = new Set()

function NouvelleTache({ blockId, onCreate, canWrite }) {
  const [titre, setTitre] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const [err, setErr] = useState(null)
  const ref = useRef(null)

  useEffect(() => {
    if (canWrite && tachesAFocaliser.delete(blockId)) ref.current?.focus()
  }, [canWrite, blockId])

  async function valider() {
    if (!titre.trim() || envoi) return
    setEnvoi(true); setErr(null)
    try { await onCreate(titre.trim()) }
    catch (e) { setErr(e.message); setEnvoi(false) }
  }

  return (
    <div style={{ ...ligne, borderStyle: 'dashed' }} contentEditable={false}>
      <span style={{ width: 15, height: 15, borderRadius: 4, border: '1.5px solid var(--line-2)', flexShrink: 0 }} />
      <input
        ref={ref}
        style={{ ...nu, flex: 1 }}
        placeholder={canWrite ? 'Nouvelle tâche — Entrée pour la créer' : 'Tâche vide'}
        value={titre}
        disabled={!canWrite || envoi}
        onChange={e => setTitre(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); valider() }
          e.stopPropagation()
        }}
      />
      {err && <span style={{ fontSize: 12, color: 'var(--bad)' }}>{err}</span>}
      <span style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>tâche</span>
    </div>
  )
}

function Tache({ task, env }) {
  const [titre, setTitre] = useState(task.title)
  // Renommée ailleurs (autre membre, « Mes tâches ») : on reprend le titre.
  const [vu, setVu] = useState(task.title)
  if (task.title !== vu) { setVu(task.title); setTitre(task.title) }

  const fait = task.status === 'termine'
  const aujourdhui = new Date().toISOString().split('T')[0]
  const enRetard = !fait && task.due_date && task.due_date < aujourdhui
  const resp = task.assigned_to ? env.membersById.get(task.assigned_to) : null

  const maj = fields => env.updateTask(task.id, fields)

  function enregistrerTitre() {
    const t = titre.trim()
    if (t && t !== task.title) maj({ title: t })
    else setTitre(task.title)
  }

  return (
    <div style={ligne} contentEditable={false}>
      <input
        type="checkbox"
        checked={fait}
        disabled={!env.canWrite}
        onChange={e => maj({ status: e.target.checked ? 'termine' : 'a_faire' })}
        style={{ width: 15, height: 15, cursor: 'pointer', accentColor: 'var(--ember)', flexShrink: 0 }}
        aria-label="Fait"
      />
      <input
        style={{ ...nu, flex: 1, minWidth: 80, color: fait ? 'var(--ink-4)' : 'var(--ink)', textDecoration: fait ? 'line-through' : 'none' }}
        value={titre}
        disabled={!env.canWrite}
        onChange={e => setTitre(e.target.value)}
        onBlur={enregistrerTitre}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() }
          if (e.key === 'Escape') { setTitre(task.title); e.currentTarget.blur() }
          e.stopPropagation()
        }}
        aria-label="Titre de la tâche"
      />

      <label title="Responsable" style={{ display: 'flex', alignItems: 'center', gap: 5, position: 'relative', cursor: env.canWrite ? 'pointer' : 'default' }}>
        <span
          className="avatar"
          style={{
            width: 20, height: 20, fontSize: 9.5,
            background: resp ? colorFor(resp.id) : 'transparent',
            color: resp ? '#fff' : 'var(--ink-4)',
            border: resp ? 'none' : '1px dashed var(--line-2)',
          }}
        >
          {resp ? initiales(resp.prenom, resp.nom, resp.email) : '?'}
        </span>
        <select
          value={task.assigned_to ?? ''}
          disabled={!env.canWrite}
          onChange={e => maj({ assigned_to: e.target.value || null })}
          style={{ ...nu, fontSize: 12.5, color: resp ? 'var(--ink-2)' : 'var(--ink-4)', maxWidth: 120, cursor: 'inherit' }}
        >
          <option value="">Personne</option>
          {env.members.map(m => <option key={m.id} value={m.id}>{m.prenom} {m.nom}</option>)}
        </select>
      </label>

      <input
        type="date"
        value={task.due_date ?? ''}
        disabled={!env.canWrite}
        onChange={e => maj({ due_date: e.target.value || null })}
        title="Échéance"
        style={{ ...nu, fontSize: 12.5, width: 118, color: enRetard ? 'var(--bad)' : task.due_date ? 'var(--ink-2)' : 'var(--ink-4)' }}
      />
    </div>
  )
}

function TaskView({ block, editor }) {
  const env = useEditorEnv()
  const taskId = block.props.taskId

  if (!taskId) {
    return (
      <NouvelleTache
        blockId={block.id}
        canWrite={env.canWrite}
        onCreate={async titre => {
          const t = await env.createTask(titre)
          if (t) editor.updateBlock(block, { props: { taskId: t.id } })
        }}
      />
    )
  }

  const task = env.tasksById.get(taskId)
  if (!task) {
    return (
      <div style={{ ...ligne, color: 'var(--ink-4)', fontSize: 13 }} contentEditable={false}>
        {env.tasksLoaded ? (
          <>
            Tâche supprimée.
            {env.canWrite && (
              <button
                onClick={() => editor.removeBlocks([block])}
                style={{ ...nu, color: 'var(--ember)', cursor: 'pointer', fontSize: 13 }}
              >
                Retirer le bloc
              </button>
            )}
          </>
        ) : 'Chargement de la tâche…'}
      </div>
    )
  }

  return <Tache task={task} env={env} />
}

export const TaskBlock = createReactBlockSpec(
  {
    type: 'task',
    propSchema: { taskId: { default: '' } },
    content: 'none',
  },
  {
    render: props => <TaskView {...props} />,
  }
)
