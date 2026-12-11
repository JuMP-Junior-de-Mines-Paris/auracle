import { Icon } from '../../../shared/lib/icons'
import { resumerConflits } from '../lib/annuaire'

const VISIBLES = 4

/**
 * Avant d'ajouter des fiches à une campagne : celles que quelqu'un vient
 * d'approcher, qu'un autre membre suit, qui sont déjà dans une campagne en
 * cours, ou dont l'entreprise est en mission avec la JuMP (cf. 031).
 *
 * N'affiche rien s'il n'y a rien à dire. La case « ne pas les ajouter »
 * est cochée par défaut par le parent ; elle se décoche pour passer outre.
 */
export default function AlerteConflits({ conflits, moi, ecarter, onEcarter }) {
  if (conflits === null) {
    return <div style={{ fontSize: 12.5, color: 'var(--ink-4)' }}>Recherche de doublons…</div>
  }
  const r = resumerConflits(conflits, moi)
  if (!r.n) return null

  return (
    <div className="an-alerte" role="status" aria-label="Doublons">
      <div className="an-alerte-titre">
        <Icon name="bell" size={13} />
        {r.n} fiche{r.n > 1 ? 's' : ''} demande{r.n > 1 ? 'nt' : ''} attention
      </div>
      {r.groupes.map(g => (
        <details key={g.motif} open={r.groupes.length === 1}>
          <summary>{g.titre}</summary>
          <ul>
            {g.lignes.slice(0, VISIBLES).map(l => (
              <li key={l.cle}><strong>{l.nom}</strong> — {l.detail}</li>
            ))}
            {g.lignes.length > VISIBLES && <li style={{ color: 'var(--ink-3)' }}>… et {g.lignes.length - VISIBLES} autres</li>}
          </ul>
        </details>
      ))}
      <label className="an-alerte-choix">
        <input type="checkbox" checked={ecarter} onChange={e => onEcarter(e.target.checked)} />
        Ne pas {r.n > 1 ? 'les ajouter' : 'l’ajouter'}
      </label>
    </div>
  )
}
