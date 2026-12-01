import { useSearchParams } from 'react-router-dom'
import { useFollowups } from '../hooks/useFollowups'
import ListsPage from './ListsPage'
import FollowupsPage from './FollowupsPage'
import './annuaire.css'

/**
 * Campagnes et relances sur un seul écran : une relance n'existe que dans
 * le fil d'une campagne. L'onglet est dans l'adresse (?onglet=relances),
 * pour que l'accueil et les anciens liens y mènent directement.
 */
export default function CampagnesPage() {
  const [params, setParams] = useSearchParams()
  const onglet = params.get('onglet') === 'relances' ? 'relances' : 'campagnes'
  // Les relances quittent le menu : leur retard doit rester visible ici.
  const { enRetard } = useFollowups({ mine: true })

  return (
    <div className="px-8 py-6 fade-up">
      <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', marginBottom: 18 }}>
        <h1 className="page-title">Campagnes</h1>
        <div className="cp-onglets" role="tablist" aria-label="Campagnes et relances">
          <button type="button" role="tab" aria-selected={onglet === 'campagnes'} onClick={() => setParams({})}>
            Campagnes
          </button>
          <button type="button" role="tab" aria-selected={onglet === 'relances'} onClick={() => setParams({ onglet: 'relances' })}>
            Mes relances
            {enRetard > 0 && <span className="cp-retard" title={`${enRetard} en retard`}>{enRetard}</span>}
          </button>
        </div>
      </div>
      {onglet === 'relances' ? <FollowupsPage embarque /> : <ListsPage embarque />}
    </div>
  )
}
