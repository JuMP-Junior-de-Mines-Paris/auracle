import { Icon } from '../../../shared/lib/icons'
import { secteurLabel } from '../lib/annuaire'

const TRIS_ENTREPRISES = [
  { code: 'decideurs', label: 'Plus de décideurs' },
  { code: 'fiches',    label: 'Plus de fiches' },
  { code: 'recentes',  label: 'Approchées récemment' },
  { code: 'nom',       label: 'Ordre alphabétique' },
]

const fr = n => Number(n ?? 0).toLocaleString('fr-FR')
const HORS_CIBLE = ['ecole', 'independant', 'sans_activite']

/**
 * La vue Entreprises de l'annuaire : une ligne par entreprise, avec ce qui
 * décide si on y va (décideurs, déjà cliente, mission en cours) et ce qui
 * dit si quelqu'un y est déjà (dernière approche).
 */
export default function TableEntreprises({ entreprises, loading, tri, onTri, onOuvrir, vide }) {
  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 8, margin: '0 0 8px' }}>
        <label style={{ fontSize: 12.5, color: 'var(--ink-3)' }} htmlFor="tri-entreprises">Trier</label>
        <select id="tri-entreprises" className="field an-select" style={{ width: 'auto' }} value={tri} onChange={e => onTri(e.target.value)}>
          {TRIS_ENTREPRISES.map(t => <option key={t.code} value={t.code}>{t.label}</option>)}
        </select>
      </div>
      <div className="feuille" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
        <table className="tbl an-table">
          <thead>
            <tr>
              <th>Entreprise</th>
              <th style={{ width: 170 }}>Personnes</th>
              <th style={{ width: 190 }}>Dernière approche</th>
              <th style={{ width: 32 }} aria-label="Ouvrir" />
            </tr>
          </thead>
          <tbody>
            {entreprises.map(e => (
              <tr key={e.groupe} style={{ cursor: 'pointer' }} onClick={() => onOuvrir(e)}>
                <td>
                  <button type="button" className="an-personne" onClick={ev => { ev.stopPropagation(); onOuvrir(e) }}>
                    <span style={{ lineHeight: 1.35, textAlign: 'left' }}>
                      <span style={{ display: 'block', fontWeight: 600, fontSize: 13.5, color: 'var(--ink)' }}>{e.groupe}</span>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12, color: 'var(--ink-3)' }}>
                        {e.secteur && !HORS_CIBLE.includes(e.secteur) && <span>{secteurLabel(e.secteur)}</span>}
                        {e.deja_client && (
                          <span className="an-client" title={`${e.nb_missions} mission${e.nb_missions > 1 ? 's' : ''} avec la JuMP`}>client</span>
                        )}
                        {e.mission_en_cours && <span className="an-mission">mission en cours</span>}
                      </span>
                    </span>
                  </button>
                </td>
                <td>
                  <div style={{ lineHeight: 1.3 }}>
                    <div className="num" style={{ fontSize: 13.5, color: 'var(--ink)' }}>{fr(e.nb)}</div>
                    {e.nb_decideurs > 0 && (
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>dont {fr(e.nb_decideurs)} décideur{e.nb_decideurs > 1 ? 's' : ''}</div>
                    )}
                  </div>
                </td>
                <td>
                  {e.derniere_approche ? (
                    <div style={{ lineHeight: 1.3 }}>
                      <div style={{ fontSize: 13, color: 'var(--ink)' }}>{e.derniere_approche_par ?? 'Un ancien membre'}</div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>
                        <span className="num">{new Date(e.derniere_approche).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</span>
                        {e.approches_90j > 1 && ` · ${e.approches_90j} en 90 j`}
                      </div>
                    </div>
                  ) : (
                    <span style={{ fontSize: 12.5, color: 'var(--ink-4)' }}>Jamais approchée</span>
                  )}
                </td>
                <td style={{ color: 'var(--ink-4)' }}><Icon name="chevronR" size={14} /></td>
              </tr>
            ))}
            {!loading && entreprises.length === 0 && (
              <tr>
                <td colSpan={4} style={{ textAlign: 'center', padding: '44px 0', color: 'var(--ink-3)' }}>{vide}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  )
}
