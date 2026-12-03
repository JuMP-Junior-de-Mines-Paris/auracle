import { Link } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { roleMeta } from '../../../shared/lib/roles'
import { useAuth } from '../../auth/hooks/useAuth'
import { nomComplet } from '../../notebooks/lib/look'
import { useHandoversEnCours } from '../hooks/useHandovers'
import { enAttenteDe, progression } from '../lib/passation'

/**
 * Sur l'accueil : la passation qui me concerne, et ce qu'elle attend de moi.
 * L'entrant ne visite pas forcément l'écran des services — c'est ici qu'il
 * apprend qu'il a des accès à confirmer.
 */
export default function MaPassation() {
  const { user } = useAuth()
  const { handovers } = useHandoversEnCours()
  const miennes = handovers.filter(h => h.entrant_id === user?.id || h.sortant_id === user?.id)
  if (miennes.length === 0) return null

  return (
    <div style={{ marginBottom: 20 }}>
      {miennes.map(h => {
        const attente = enAttenteDe(h.items ?? [], h, user.id).length
        const p = progression(h.items ?? [])
        const entrant = h.entrant_id === user.id
        return (
          <Link key={h.id} to={`/passations/${h.id}`} className={`bandeau ${attente > 0 ? 'attente' : ''}`}>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600 }}>
                {entrant
                  ? `Vous reprenez le poste ${roleMeta(h.role_code).label.toLowerCase()}`
                  : `Vous transmettez le poste ${roleMeta(h.role_code).label.toLowerCase()} à ${nomComplet(h.entrant)}`}
              </span>
              <span style={{ display: 'block', fontSize: 12.5, color: 'var(--ink-3)' }}>
                {attente > 0
                  ? `${attente} élément${attente > 1 ? 's' : ''} ${entrant ? 'à confirmer' : 'à faire'} de votre côté`
                  : 'Rien ne vous attend pour l’instant'}
                {' · '}<span className="num">{p.finis} / {p.total}</span> validés
              </span>
            </span>
            <Icon name="arrowR" size={15} />
          </Link>
        )
      })}
    </div>
  )
}
