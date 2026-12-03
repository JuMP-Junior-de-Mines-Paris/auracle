import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { useParcours } from '../hooks/useParcours'
import {
  ACTIONS_EVENEMENT, avancement, jourCourt, lienValide, parPhase, responsable, statutEtape,
} from '../lib/parcours'
import '../parcours.css'

const nom = p => [p?.prenom, p?.nom].filter(Boolean).join(' ') || 'Un ancien membre'
const enAttenteDe = e => (e.validation === 'quality.review' ? 'En relecture qualité' : `En attente : ${e.validation_label ?? e.validation}`)

/** Marquer une étape faite (avec son lien), sans objet (avec un motif), ou la refuser. */
function Formulaire({ etape: e, mode, onFini, onAnnuler }) {
  const [preuve, setPreuve] = useState(e.preuve_url ?? '')
  const [texte, setTexte] = useState('')
  const [envoi, setEnvoi] = useState(false)

  const sansObjet = mode === 'sans_objet'
  const refus = mode === 'refuser'
  const lienManquant = mode === 'faire' && e.preuve_requise && !lienValide(preuve)
  const texteManquant = (sansObjet || refus) && !texte.trim()

  async function envoyer(ev) {
    ev.preventDefault()
    if (lienManquant || texteManquant || envoi) return
    setEnvoi(true)
    const ok = await onFini({ preuve: preuve.trim() || null, texte: texte.trim() || null })
    setEnvoi(false)
    if (ok) onAnnuler()
  }

  return (
    <form className="pq-form" onSubmit={envoyer}>
      {mode === 'faire' && (
        <input className="field" type="url" value={preuve} onChange={ev => setPreuve(ev.target.value)} autoFocus
               placeholder={e.preuve_requise ? 'Lien vers le document (Drive…) — obligatoire' : 'Lien vers le document (facultatif)'}
               aria-label="Lien vers le document" />
      )}
      <input className="field" value={texte} onChange={ev => setTexte(ev.target.value)} autoFocus={mode !== 'faire'}
             placeholder={refus ? 'Ce qui doit être corrigé' : sansObjet ? 'Pourquoi cette étape est sans objet' : 'Note (facultatif)'}
             aria-label={refus ? 'Motif du refus' : sansObjet ? 'Motif' : 'Note'} />
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button type="button" className="btn-ghost" onClick={onAnnuler}>Annuler</button>
        <button type="submit" className={refus ? 'btn-ghost' : 'btn-ember'} disabled={lienManquant || texteManquant || envoi}
                style={refus ? { color: 'var(--bad)' } : undefined}>
          {envoi ? '…' : refus ? 'Renvoyer à corriger' : sansObjet ? 'Déclarer sans objet' : 'Marquer comme fait'}
        </button>
      </div>
    </form>
  )
}

function Etape({ etape: e, chefNom, canEdit, historique, ouverte, onOuvrir, p }) {
  const [mode, setMode] = useState(null)       // faire | sans_objet | refuser
  const run = useAction()
  const st = statutEtape(e.statut)
  const echeance = e.echeance_effective

  const faire = ({ preuve, texte }) =>
    run(() => p.faire(e.id, { preuve: mode === 'sans_objet' ? null : preuve, note: texte, sansObjet: mode === 'sans_objet' }),
        { succes: mode === 'sans_objet' ? 'Étape déclarée sans objet' : e.validation ? 'Étape faite, en attente de validation' : 'Étape faite' })
      .then(r => r !== undefined)
  const refuser = ({ texte }) =>
    run(() => p.valider(e.id, false, texte), { succes: 'Étape renvoyée à corriger' }).then(r => r !== undefined)

  return (
    <div className="pq-etape" data-statut={e.statut} data-retard={e.en_retard ? 'true' : 'false'}>
      <span className="pq-pill" style={{ background: st.bg, color: st.fg }}>{st.label}</span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <button type="button" className="pq-libelle" onClick={onOuvrir} aria-expanded={ouverte}>
            {e.libelle}
          </button>
          <div className="pq-actions">
            {e.statut === 'a_faire' && e.je_peux_faire && !mode && (
              <>
                {e.sans_objet_possible && (
                  <button type="button" className="pq-lien" onClick={() => setMode('sans_objet')}>Sans objet…</button>
                )}
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} onClick={() => setMode('faire')}>
                  <Icon name="check" size={12} /> Fait
                </button>
              </>
            )}
            {e.statut === 'a_valider' && e.je_peux_valider && !mode && (
              <>
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px', color: 'var(--bad)' }} onClick={() => setMode('refuser')}>
                  Refuser
                </button>
                <button type="button" className="btn-ember" style={{ fontSize: 12.5, padding: '4px 10px' }}
                        onClick={() => run(() => p.valider(e.id, true), { succes: 'Étape validée' })}>
                  <Icon name="check" size={12} /> Valider
                </button>
              </>
            )}
            {e.statut === 'a_valider' && !e.je_peux_valider && (
              <span style={{ fontSize: 12, color: 'var(--warn)' }}>{enAttenteDe(e)}</span>
            )}
          </div>
        </div>

        <div className="pq-meta">
          <span>{responsable(e, chefNom)}</span>
          {e.validation && e.statut !== 'terminee' && <span>· relue par la qualité</span>}
          {e.preuve_requise && e.statut !== 'terminee' && e.statut !== 'sans_objet' && <span>· document demandé</span>}
          {echeance && !['terminee', 'sans_objet'].includes(e.statut) && (
            <span style={{ color: e.en_retard ? 'var(--bad)' : undefined, fontWeight: e.en_retard ? 600 : undefined }}>
              · {e.en_retard ? 'en retard, ' : ''}pour le {jourCourt(echeance)}
            </span>
          )}
          {e.statut === 'a_valider' && e.en_retard && (
            <span style={{ color: 'var(--bad)', fontWeight: 600 }}>· à relire depuis le {jourCourt(e.fait_at)}</span>
          )}
        </div>

        {e.fait_at && (
          <div className="pq-meta">
            <span>{e.sans_objet ? 'Déclarée sans objet' : 'Faite'} par {e.fait_par_nom ?? 'un ancien membre'} le {jourCourt(e.fait_at)}</span>
            {e.preuve_url && (
              <a href={e.preuve_url} target="_blank" rel="noopener noreferrer" className="pq-doc">
                <Icon name="external" size={11} /> Document
              </a>
            )}
            {e.valide_at && <span>· validée par {e.valide_par_nom ?? 'un ancien membre'} le {jourCourt(e.valide_at)}</span>}
          </div>
        )}
        {e.note && (e.fait_at || e.sans_objet) && <div className="pq-meta" style={{ fontStyle: 'italic' }}>« {e.note} »</div>}
        {e.refus_motif && e.statut === 'a_faire' && <div className="pq-refus">Renvoyée à corriger : {e.refus_motif}</div>}
        {e.statut === 'bloquee' && (
          <div className="pq-meta"><Icon name="lock" size={11} /> Après {e.manquants.map(m => `« ${m} »`).join(', ')}</div>
        )}

        {mode && (
          <Formulaire etape={e} mode={mode} onAnnuler={() => setMode(null)} onFini={mode === 'refuser' ? refuser : faire} />
        )}

        {ouverte && (
          <div className="pq-detail">
            {e.aide && <div>{e.aide}</div>}
            {canEdit && !['terminee', 'sans_objet'].includes(e.statut) && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ color: 'var(--ink-3)' }}>Échéance</span>
                <input type="date" className="field" style={{ width: 'auto', padding: '4px 8px', fontSize: 12.5 }}
                       value={e.echeance ?? ''} aria-label="Échéance"
                       onChange={ev => run(() => p.fixerEcheance(e.id, ev.target.value))} />
                {!e.echeance && e.delai_jours != null && (
                  <span style={{ color: 'var(--ink-4)' }}>par défaut, {e.delai_jours} j après les étapes qui la précèdent</span>
                )}
              </label>
            )}
            {historique.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {historique.map(h => (
                  <div key={h.id} style={{ color: 'var(--ink-3)' }}>
                    {jourCourt(h.at)} · {nom(h.auteur)} {ACTIONS_EVENEMENT[h.action] ?? h.action}
                    {h.action === 'echeance' ? ` cette étape : ${h.note}` : h.note ? ` — ${h.note}` : ''}
                  </div>
                ))}
              </div>
            )}
            {e.fait_at && (e.je_peux_faire || e.je_peux_valider) && (
              <button type="button" className="pq-lien" style={{ alignSelf: 'flex-start', color: 'var(--ink-3)' }}
                      onClick={() => run(() => p.annuler(e.id), { succes: 'Étape rouverte' })}>
                Rouvrir cette étape
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * L'onglet « Parcours » d'une mission : les étapes du modèle qualité, par
 * phase, avec ce qui reste à faire, à relire, et ce qui est bloqué.
 */
export default function Parcours({ missionId, chefNom, canEdit, peutDemarrer }) {
  const p = useParcours(missionId)
  const run = useAction()
  const [ouverte, setOuverte] = useState(null)

  if (p.loading) return <div style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>
  if (p.error) return <div style={{ color: 'var(--bad)', fontSize: 14 }}>{p.error}</div>

  if (!p.etapes.length) {
    return (
      <div className="card" style={{ padding: 28, maxWidth: 560 }}>
        <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 6 }}>Pas encore de parcours qualité</div>
        <div style={{ fontSize: 13.5, color: 'var(--ink-3)', marginBottom: 14 }}>
          Le parcours suit la mission de la proposition commerciale à l’archivage : relecture qualité de la PC et de la CE,
          signatures, récapitulatifs de mission, PV de recette, factures…
        </div>
        {peutDemarrer
          ? <button className="btn-ember" onClick={() => run(p.demarrer, { succes: 'Parcours démarré' })}>Démarrer le parcours</button>
          : <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>Le chef de projet ou la qualité peut le démarrer.</div>}
      </div>
    )
  }

  const a = avancement(p.etapes)

  return (
    <div className="pq">
      <div className="pq-entete">
        <div className="pq-barre" role="progressbar" aria-valuenow={a.pct} aria-valuemin={0} aria-valuemax={100} aria-label="Avancement du parcours">
          <span style={{ width: `${a.pct}%` }} />
        </div>
        <div style={{ fontSize: 13, color: 'var(--ink-2)', display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
          <span><strong>{a.faites}</strong> / {a.total} étapes</span>
          {a.aValider > 0 && <span style={{ color: 'var(--warn)' }}>{a.aValider} à valider</span>}
          {a.enRetard > 0 && <span style={{ color: 'var(--bad)', fontWeight: 600 }}>{a.enRetard} en retard</span>}
          {a.prochaine && <span style={{ color: 'var(--ink-3)' }}>Prochaine : « {a.prochaine.libelle} »</span>}
        </div>
      </div>

      {parPhase(p.etapes).map(ph => (
        <section key={ph.phase}>
          <div className="pq-phase-titre">
            {ph.phase}
            <span>{ph.faites} / {ph.etapes.length}</span>
          </div>
          {ph.etapes.map(e => (
            <Etape
              key={e.id}
              etape={e}
              chefNom={chefNom}
              canEdit={canEdit}
              historique={p.evenements.filter(h => h.etape_id === e.id)}
              ouverte={ouverte === e.id}
              onOuvrir={() => setOuverte(o => (o === e.id ? null : e.id))}
              p={p}
            />
          ))}
        </section>
      ))}
    </div>
  )
}
