import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import Can from '../../../shared/components/Can'
import { useMissions } from '../hooks/useMissions'
import { useMembers } from '../../members/hooks/useMembers'
import MissionForm from '../components/MissionForm'
import SuiviQualite from '../components/SuiviQualite'

const STATUS_LABELS = { draft: 'Brouillon', active: 'En cours', completed: 'Terminée', archived: 'Archivée' }
const STATUS_COLORS = {
  draft:     'var(--ink-3)',
  active:    'var(--ember)',
  completed: 'var(--ok)',
  archived:  'var(--ink-4)',
}

function StatusBadge({ status }) {
  return (
    <span className="st" style={{ color: STATUS_COLORS[status] ?? STATUS_COLORS.draft }}>
      {STATUS_LABELS[status] ?? status}
    </span>
  )
}

export { StatusBadge }

export default function MissionsPage() {
  const { missions, loading, error, createMission } = useMissions()
  const { members, loading: loadingMembers } = useMembers()
  const [showForm, setShowForm] = useState(false)
  const navigate = useNavigate()
  // Deux vues : la liste des missions, et le suivi de leur parcours qualité.
  const [params, setParams] = useSearchParams()
  const vue = params.get('vue') === 'qualite' ? 'qualite' : 'missions'
  // Les missions archivées (dont les conventions enregistrées) vivent dans /archives.
  const actives = missions.filter(m => m.status !== 'archived')

  return (
    <div className="px-8 py-6 fade-up">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <h1 className="page-title">Missions</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn-ghost flex items-center gap-1.5" onClick={() => navigate('/archives')}>
            <Icon name="inbox" size={14} /> Archives
          </button>
          <Can perm="missions.create">
            <button className="btn-ember flex items-center gap-1.5" onClick={() => setShowForm(true)}>
              <Icon name="plus" size={14} /> Nouvelle mission
            </button>
          </Can>
        </div>
      </div>

      <div className="cp-onglets" role="tablist" aria-label="Vue des missions" style={{ marginBottom: 16 }}>
        <button type="button" role="tab" aria-selected={vue === 'missions'} onClick={() => setParams({}, { replace: true })}>
          <Icon name="briefcase" size={13} /> Missions
        </button>
        <button type="button" role="tab" aria-selected={vue === 'qualite'} onClick={() => setParams({ vue: 'qualite' }, { replace: true })}>
          <Icon name="shield" size={13} /> Suivi qualité
        </button>
      </div>

      {vue === 'qualite' ? (
        <SuiviQualite />
      ) : loading ? (
        <div style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>
      ) : error ? (
        <div className="card" style={{ padding: 32, textAlign: 'center', color: 'var(--bad)', fontSize: 14 }}>
          {error}
        </div>
      ) : actives.length === 0 ? (
        <div className="card" style={{ padding: '60px 40px', textAlign: 'center', color: 'var(--ink-3)' }}>
          Aucune mission pour le moment.
        </div>
      ) : (
        <div className="feuille">
          <table className="tbl">
            <thead>
              <tr>
                <th>Mission</th>
                <th>Chef de projet</th>
                <th style={{ width: 150 }}>Statut</th>
                <th style={{ width: 110 }}>Fin</th>
              </tr>
            </thead>
            <tbody>
              {actives.map(m => (
                <tr key={m.id} onClick={() => navigate(`/missions/${m.id}`)} style={{ cursor: 'pointer' }}>
                  <td>
                    <div style={{ fontWeight: 700, color: 'var(--ink)' }}>{m.title}</div>
                    {m.client_name && <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>{m.client_name}</div>}
                  </td>
                  <td style={{ color: 'var(--ink-2)' }}>{m.chef ? `${m.chef.prenom} ${m.chef.nom}` : <span style={{ color: 'var(--ink-4)' }}>—</span>}</td>
                  <td><StatusBadge status={m.status} /></td>
                  <td className="num" style={{ color: 'var(--ink-2)' }}>
                    {m.end_date ? new Date(m.end_date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {showForm && (
        <MissionForm
          members={members}
          loadingMembers={loadingMembers}
          onClose={() => setShowForm(false)}
          onSave={createMission}
        />
      )}
    </div>
  )
}
