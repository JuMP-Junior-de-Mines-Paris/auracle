import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import Can from '../../../shared/components/Can'
import { useSuiviParcours, useMesEtapes } from '../hooks/useParcours'
import { jourCourt, statutEtape } from '../lib/parcours'
import ModeleParcours from './ModeleParcours'
import '../parcours.css'

const STATUTS_MISSION = { draft: 'Brouillon', active: 'En cours', completed: 'Terminée', archived: 'Archivée' }

const th = { padding: '10px 14px', textAlign: 'left', fontSize: 12, fontWeight: 500, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.04em' }
const td = { padding: '11px 14px', fontSize: 13, color: 'var(--ink-2)', verticalAlign: 'top' }

/**
 * Le suivi qualité : où en est le parcours de chaque mission, ce qui est
 * en retard, ce qui attend une relecture. Pour la qualité, ses relectures
 * en tête ; pour elle aussi, le réglage du parcours type.
 */
export default function SuiviQualite() {
  const { lignes, loading, error } = useSuiviParcours()
  const aRelire = useMesEtapes().filter(e => e.action === 'valider')
  const [modele, setModele] = useState(false)
  const navigate = useNavigate()

  const enCours = lignes.filter(l => l.status !== 'archived')
  const retards = enCours.reduce((n, l) => n + Number(l.nb_en_retard), 0)
  const ouvrir = id => navigate(`/missions/${id}?onglet=parcours`)

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, fontSize: 13, color: 'var(--ink-3)' }}>
          {loading ? 'Chargement…' : (
            <>
              {enCours.length} mission{enCours.length > 1 ? 's' : ''} suivie{enCours.length > 1 ? 's' : ''}
              {retards > 0 && <> · <b style={{ color: 'var(--bad)' }}>{retards} étape{retards > 1 ? 's' : ''} en retard</b></>}
            </>
          )}
        </div>
        <Can perm="quality.manage_process">
          <button className="btn-ghost flex items-center gap-1.5" onClick={() => setModele(true)}>
            <Icon name="settings" size={13} /> Parcours type
          </button>
        </Can>
      </div>

      {aRelire.length > 0 && (
        <div className="card" style={{ padding: 14 }}>
          <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 8 }}>
            À relire par vous <span className="pq-compte" style={{ background: 'var(--tint-warn)', color: 'var(--warn)' }}>{aRelire.length}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {aRelire.map(e => (
              <button key={e.id} type="button" className="pq-relire" onClick={() => ouvrir(e.mission_id)}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ fontWeight: 500 }}>{e.libelle}</span>
                  <span style={{ color: 'var(--ink-3)' }}> · {e.mission_titre}</span>
                </span>
                <span style={{ fontSize: 12, color: e.en_retard ? 'var(--bad)' : 'var(--ink-3)', fontWeight: e.en_retard ? 600 : 400 }}>
                  {e.fait_par_nom ?? 'Un ancien membre'}, le {jourCourt(e.fait_at)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <div className="card" style={{ padding: 16, color: 'var(--bad)', fontSize: 13.5 }}>{error}</div>}

      {!loading && enCours.length === 0 ? (
        <div className="card" style={{ padding: '40px 32px', textAlign: 'center', color: 'var(--ink-3)', fontSize: 13.5 }}>
          Aucune mission en cours n’a de parcours. Les nouvelles missions en reçoivent un automatiquement ;
          pour une mission existante, ouvrez son onglet « Parcours ».
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--line)' }}>
                <th style={th}>Mission</th>
                <th style={th}>Avancement</th>
                <th style={th}>Prochaine étape</th>
                <th style={{ ...th, textAlign: 'center' }}>À valider</th>
                <th style={{ ...th, textAlign: 'center' }}>En retard</th>
              </tr>
            </thead>
            <tbody>
              {enCours.map(l => {
                const pct = l.nb_etapes ? Math.round((l.nb_terminees / l.nb_etapes) * 100) : 0
                const st = l.prochaine_statut ? statutEtape(l.prochaine_statut) : null
                return (
                  <tr key={l.mission_id} onClick={() => ouvrir(l.mission_id)} className="pq-rangee">
                    <td style={td}>
                      <div style={{ fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{l.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', display: 'flex', gap: 8, alignItems: 'center', marginTop: 2 }}>
                        {[l.client_name, l.chef_nom, STATUTS_MISSION[l.status]].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td style={td}>
                      <div className="pq-mini" aria-label={`${pct} %`}><span style={{ width: `${pct}%` }} /></div>
                      <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 4 }}>
                        {l.nb_terminees} / {l.nb_etapes}{l.phase ? ` · ${l.phase}` : ' · terminé'}
                      </div>
                    </td>
                    <td style={td}>
                      {l.prochaine ? (
                        <>
                          <div style={{ color: 'var(--ink)' }}>{l.prochaine}</div>
                          {st && <span className="pq-compte" style={{ background: st.bg, color: st.fg, marginTop: 3 }}>{st.label}</span>}
                        </>
                      ) : <span style={{ color: 'var(--ok)' }}>Parcours complet</span>}
                    </td>
                    <td style={{ ...td, textAlign: 'center' }}>
                      {Number(l.nb_a_valider) > 0
                        ? <span className="pq-compte" style={{ background: 'var(--tint-warn)', color: 'var(--warn)' }}>{l.nb_a_valider}</span>
                        : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                    </td>
                    <td style={{ ...td, textAlign: 'center' }}>
                      {Number(l.nb_en_retard) > 0
                        ? <span className="pq-compte" style={{ background: 'var(--tint-bad)', color: 'var(--bad)' }}>{l.nb_en_retard}</span>
                        : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {modele && <ModeleParcours onClose={() => setModele(false)} />}
    </div>
  )
}
