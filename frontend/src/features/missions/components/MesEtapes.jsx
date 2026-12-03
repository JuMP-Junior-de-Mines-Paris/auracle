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
    <section className="card" style={{ padding: '18px 18px 10px', marginBottom: 16 }}>
      <div className="titre-section">
        <span>
          Étapes de mission{' '}
          <span className="num" style={retards ? { background: 'var(--tint-bad)', color: 'var(--bad)' } : undefined}>{etapes.length}</span>
        </span>
        <button type="button" className="lien" style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0 }}
                onClick={() => navigate('/missions?vue=qualite')}>
          Suivi qualité
        </button>
      </div>
      {etapes.slice(0, MAX).map(e => (
        <button key={e.id} type="button" className="pq-relire" onClick={() => navigate(`/missions/${e.mission_id}?onglet=parcours`)}>
          <span className={`tag ${e.action === 'valider' ? 'warn' : 'bleu'}`}>{e.action === 'valider' ? 'À relire' : 'À faire'}</span>
          <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {e.libelle}<span style={{ color: 'var(--ink-3)' }}> · {e.mission_titre}</span>
          </span>
          {(e.en_retard || e.echeance_effective) && (
            <span className="num" style={{ fontSize: 12, color: e.en_retard ? 'var(--bad)' : 'var(--ink-3)', fontWeight: e.en_retard ? 500 : 400, flexShrink: 0 }}>
              {e.en_retard ? 'en retard' : jourCourt(e.echeance_effective)}
            </span>
          )}
        </button>
      ))}
      {etapes.length > MAX && (
        <div style={{ fontSize: 12, color: 'var(--ink-3)', paddingTop: 6 }}>… et {etapes.length - MAX} autres dans le suivi qualité.</div>
      )}
    </section>
  )
}
