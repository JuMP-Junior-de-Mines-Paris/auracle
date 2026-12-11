import { useMemo, useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { Modal } from '../../notebooks/components/Popover'
import { ROLE_META } from '../../../shared/lib/roles'
import { useModeleParcours } from '../hooks/useParcours'

// Les rôles qui peuvent porter une étape ; à défaut, le chef de projet de la mission.
const ROLES = Object.entries(ROLE_META)
  .filter(([, m]) => m.groupe === 'bureau' || m.groupe === 'bureau_etendu')
  .sort(([, a], [, b]) => a.rank - b.rank)

const nouveauCode = () => `e_${Math.random().toString(16).slice(2, 10)}`

/** Les prérequis qui ne sont pas placés avant l'étape : la base les refuserait. */
function conflitsOrdre(etapes) {
  const avant = new Set()
  const out = new Map()
  for (const e of etapes) {
    const mal = (e.prerequis ?? []).filter(c => !avant.has(c))
    if (mal.length) out.set(e.code, mal)
    avant.add(e.code)
  }
  return out
}

function Ligne({ e, i, etapes, conflits, onChange, onBouger, onRetirer }) {
  const [ouverte, setOuverte] = useState(!e.libelle)
  const libelles = Object.fromEntries(etapes.map(x => [x.code, x.libelle || 'Sans titre']))
  const avant = etapes.slice(0, i)

  return (
    <div className="pm-ligne" data-conflit={conflits ? 'true' : 'false'}>
      <div className="pm-haut">
        <span className="pm-num">{i + 1}</span>
        <input className="field pm-libelle" value={e.libelle} placeholder="Libellé de l’étape" aria-label={`Libellé de l’étape ${i + 1}`}
               onChange={ev => onChange({ libelle: ev.target.value })} />
        <input className="field pm-phase-champ" value={e.phase} list="pm-phases" placeholder="Phase" aria-label={`Phase de l’étape ${i + 1}`}
               onChange={ev => onChange({ phase: ev.target.value })} />
        <select className="field pm-resp" value={e.responsable_role ?? ''} aria-label={`Responsable de l’étape ${i + 1}`}
                onChange={ev => onChange({ responsable_role: ev.target.value || null })}>
          <option value="">Chef de projet</option>
          {ROLES.map(([code, m]) => <option key={code} value={code}>{m.short}</option>)}
        </select>
        <div className="pm-boutons">
          <button type="button" className="pm-icone" onClick={() => onBouger(-1)} disabled={i === 0} aria-label="Monter">↑</button>
          <button type="button" className="pm-icone" onClick={() => onBouger(1)} disabled={i === etapes.length - 1} aria-label="Descendre">↓</button>
          <button type="button" className="pm-icone" onClick={() => setOuverte(v => !v)} aria-label="Détails" aria-expanded={ouverte}>
            <Icon name={ouverte ? 'chevronD' : 'chevronR'} size={13} />
          </button>
          <button type="button" className="pm-icone" onClick={onRetirer} aria-label={`Retirer l’étape ${i + 1}`}><Icon name="x" size={13} /></button>
        </div>
      </div>

      <div className="pm-options">
        <label><input type="checkbox" checked={e.validation === 'quality.review'}
                      onChange={ev => onChange({ validation: ev.target.checked ? 'quality.review' : null })} /> Relue par la qualité</label>
        <label><input type="checkbox" checked={e.preuve_requise} onChange={ev => onChange({ preuve_requise: ev.target.checked })} /> Document demandé</label>
        <label><input type="checkbox" checked={e.sans_objet_possible} onChange={ev => onChange({ sans_objet_possible: ev.target.checked })} /> Peut être sans objet</label>
        <label>Délai
          <input className="field pm-delai" type="number" min={0} max={365} value={e.delai_jours ?? ''}
                 onChange={ev => onChange({ delai_jours: ev.target.value === '' ? null : Number(ev.target.value) })} /> j
        </label>
        {(e.prerequis?.length ?? 0) > 0 && (
          <span style={{ color: 'var(--ink-3)' }}>
            <Icon name="lock" size={10} /> après {e.prerequis.map(c => `« ${libelles[c] ?? '?'} »`).join(', ')}
          </span>
        )}
      </div>
      {conflits && (
        <div className="pm-erreur">
          Dépend de {conflits.map(c => `« ${libelles[c] ?? '?'} »`).join(', ')}, placée après elle : remontez-la ou retirez ce prérequis.
        </div>
      )}

      {ouverte && (
        <div className="pm-details">
          <textarea className="field" rows={2} value={e.aide ?? ''} placeholder="Ce qu’il faut faire, ce que la qualité vérifie…"
                    aria-label={`Aide de l’étape ${i + 1}`} onChange={ev => onChange({ aide: ev.target.value })} />
          <div>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 4 }}>
              Ne peut être faite qu’après (point de contrôle) :
            </div>
            {avant.length === 0 && <div style={{ fontSize: 12, color: 'var(--ink-4)' }}>Aucune étape avant celle-ci.</div>}
            <div className="pm-prerequis">
              {avant.map(x => (
                <label key={x.code}>
                  <input type="checkbox" checked={(e.prerequis ?? []).includes(x.code)}
                         onChange={ev => onChange({
                           prerequis: ev.target.checked
                             ? [...(e.prerequis ?? []), x.code]
                             : (e.prerequis ?? []).filter(c => c !== x.code),
                         })} />
                  {x.libelle || 'Sans titre'}
                </label>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Le parcours type des missions, tel que la qualité le règle : étapes,
 * responsables, relectures, documents demandés, délais et points de
 * contrôle. Les missions déjà lancées gardent leur parcours.
 */
export default function ModeleParcours({ onClose }) {
  const { etapes, enregistrer } = useModeleParcours()
  const [brouillon, setBrouillon] = useState(null)
  const [envoi, setEnvoi] = useState(false)
  const run = useAction()

  const liste = brouillon ?? etapes
  const conflits = useMemo(() => conflitsOrdre(liste ?? []), [liste])
  const phases = useMemo(() => [...new Set((liste ?? []).map(e => e.phase).filter(Boolean))], [liste])
  const incomplet = (liste ?? []).some(e => !e.libelle?.trim() || !e.phase?.trim())

  const modifier = fn => setBrouillon(fn([...(brouillon ?? etapes)]))
  const changer = (i, champs) => modifier(l => { l[i] = { ...l[i], ...champs }; return l })
  const bouger = (i, d) => modifier(l => { [l[i], l[i + d]] = [l[i + d], l[i]]; return l })
  const retirer = i => modifier(l => {
    const code = l[i].code
    return l.filter((_, j) => j !== i).map(e => ({ ...e, prerequis: (e.prerequis ?? []).filter(c => c !== code) }))
  })
  const ajouter = () => modifier(l => [...l, {
    code: nouveauCode(), phase: l.at(-1)?.phase ?? '', libelle: '', aide: '', responsable_role: null,
    validation: null, preuve_requise: false, sans_objet_possible: false, prerequis: [], delai_jours: null,
  }])

  async function sauver() {
    setEnvoi(true)
    const ok = await run(() => enregistrer(brouillon), { succes: 'Parcours type enregistré' })
    setEnvoi(false)
    if (ok !== undefined) setBrouillon(null)
  }

  return (
    <Modal open onClose={onClose} width={920} top="5vh">
      <div style={{ display: 'flex', flexDirection: 'column', maxHeight: '88vh' }}>
        <div style={{ padding: '18px 20px 12px', borderBottom: '1px solid var(--line)' }}>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Parcours type d’une mission</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 3 }}>
            Les nouvelles missions partent avec ce parcours ; celles déjà lancées gardent le leur.
          </div>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: '12px 20px', display: 'flex', flexDirection: 'column', gap: 6 }}>
          {!liste && <div style={{ color: 'var(--ink-3)', fontSize: 13 }}>Chargement…</div>}
          <datalist id="pm-phases">{phases.map(p => <option key={p} value={p} />)}</datalist>
          {liste?.map((e, i) => (
            <div key={e.code}>
              {(i === 0 || liste[i - 1].phase !== e.phase) && <div className="pm-phase">{e.phase || 'Sans phase'}</div>}
              <Ligne e={e} i={i} etapes={liste} conflits={conflits.get(e.code)}
                     onChange={c => changer(i, c)} onBouger={d => bouger(i, d)} onRetirer={() => retirer(i)} />
            </div>
          ))}
          {liste && (
            <button type="button" className="btn-ghost" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={ajouter}>
              <Icon name="plus" size={13} /> Ajouter une étape
            </button>
          )}
        </div>

        <div style={{ padding: '12px 20px', borderTop: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ flex: 1, fontSize: 12.5, color: conflits.size || incomplet ? 'var(--bad)' : 'var(--ink-3)' }}>
            {conflits.size ? 'Une étape dépend d’une autre placée après elle.'
              : incomplet ? 'Chaque étape a besoin d’un libellé et d’une phase.'
              : brouillon ? 'Modifications non enregistrées.' : `${liste?.length ?? 0} étapes.`}
          </span>
          <button type="button" className="btn-ghost" onClick={onClose}>{brouillon ? 'Annuler' : 'Fermer'}</button>
          <button type="button" className="btn-ember" disabled={!brouillon || envoi || conflits.size > 0 || incomplet} onClick={sauver}>
            {envoi ? '…' : 'Enregistrer'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
