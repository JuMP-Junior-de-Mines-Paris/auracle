import { useNavigate } from 'react-router-dom'
import { useMesEtapes } from '../hooks/useParcours'
import { jourCourt } from '../lib/parcours'
import '../parcours.css'

const MAX = 6

/**
 * Sur l'accueil : les étapes de process qui attendent la personne — ses
 * relectures si elle est à la qualité, les étapes dont elle a la charge
 * sinon (CE à signer pour la présidence, factures pour la trésorerie…).
 * Rien ne s'affiche s'il n'y a rien.
 */
export default function MesEtapes() {
  const etapes = useMesEtapes()
  const navigate = useNavigate()
  if (!etapes.length) return null

  const retards = etapes.filter(e => e.en_retard).length

  return (
    <div className="card" style={{ padding: 16, marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <div style={{ fontSize: 14, fontWeight: 500, display: 'flex', alignItems: 'center', gap: 7 }}>
          Étapes de mission
          <span className="pq-compte" style={{ background: retards ? '#fee2e2' : 'var(--paper-2)', color: retards ? 'var(--bad)' : 'var(--ink-3)' }}>
            {etapes.length}
          </span>
        </div>
        <button type="button" className="pq-lien" style={{ fontSize: 12 }} onClick={() => navigate('/missions?vue=qualite')}>
          Suivi qualité →
        </button>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
        {etapes.slice(0, MAX).map(e => (
          <button key={e.id} type="button" className="pq-relire" onClick={() => navigate(`/missions/${e.mission_id}?onglet=parcours`)}>
            <span className="pq-compte" style={e.action === 'valider'
              ? { background: '#fef3c7', color: '#92400e' }
              : { background: '#dbeafe', color: '#1d4ed8' }}>
              {e.action === 'valider' ? 'À relire' : 'À faire'}
            </span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {e.libelle}<span style={{ color: 'var(--ink-3)' }}> · {e.mission_titre}</span>
            </span>
            {(e.en_retard || e.echeance_effective) && (
              <span style={{ fontSize: 11.5, color: e.en_retard ? 'var(--bad)' : 'var(--ink-3)', fontWeight: e.en_retard ? 600 : 400, flexShrink: 0 }}>
                {e.en_retard ? 'en retard' : jourCourt(e.echeance_effective)}
              </span>
            )}
          </button>
        ))}
        {etapes.length > MAX && (
          <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>… et {etapes.length - MAX} autres dans le suivi qualité.</div>
        )}
      </div>
    </div>
  )
}
