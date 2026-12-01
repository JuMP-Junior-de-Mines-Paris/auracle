import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { Modal } from '../../notebooks/components/Popover'
import { exporterContacts } from '../hooks/useAnnuaire'
import { versCsv, nomFichier, MODELES_PROMPT, PITCH_DEFAUT } from '../lib/annuaire'

const CLE_PITCH = 'prospection:pitch'
const PLAFOND = 300

function lirePitch() {
  try { return localStorage.getItem(CLE_PITCH) || PITCH_DEFAUT } catch { return PITCH_DEFAUT }
}

export function telecharger(nom, texte) {
  // BOM : sans lui, Excel lit l'UTF-8 comme du Windows-1252 et casse les accents.
  const blob = new Blob(['﻿' + texte], { type: 'text/csv;charset=utf-8' })
  if (typeof URL.createObjectURL !== 'function') return
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = nom
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * Exporter une partie de l'annuaire vers son IA, avec le prompt qui va
 * avec. Chacun a la sienne : on fournit un CSV propre et un prompt à
 * coller, rien de plus. L'export est plafonné et journalisé en base.
 */
export default function ExportIA({ filtres, ids, total, onClose, onExporte, onImporter }) {
  const [modele, setModele] = useState('choisir')
  const [objectif, setObjectif] = useState('')
  const [combien, setCombien] = useState(20)
  const [pitch, setPitch] = useState(lirePitch)
  const [voirPitch, setVoirPitch] = useState(false)
  const [export_, setExport] = useState(null)        // { nb, disponibles, fichier }
  const [envoi, setEnvoi] = useState(false)
  const [copie, setCopie] = useState(false)
  const run = useAction()

  const attendus = ids?.length ? ids.length : total
  const m = MODELES_PROMPT.find(x => x.code === modele)
  const prompt = m.rediger({ pitch, objectif: objectif.trim(), nb: export_?.nb ?? Math.min(attendus ?? 0, PLAFOND), combien })

  function changerPitch(v) {
    setPitch(v)
    try { localStorage.setItem(CLE_PITCH, v) } catch { /* navigation privée */ }
  }

  async function exporter() {
    setEnvoi(true)
    const r = await run(() => exporterContacts(filtres, ids))
    setEnvoi(false)
    if (!r) return
    const fichier = nomFichier(filtres)
    telecharger(fichier, versCsv(r.lignes))
    setExport({ nb: r.lignes.length, disponibles: r.disponibles, fichier, numeros: r.lignes.map(l => String(l.numero)) })
    onExporte?.(r.lignes.map(l => String(l.numero)))
  }

  async function copier() {
    const ok = await run(() => navigator.clipboard.writeText(prompt), { succes: 'Prompt copié' })
    if (ok !== undefined) setCopie(true)
  }

  return (
    <Modal open onClose={onClose} width={680} top="6vh">
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Exporter pour l’IA</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 3 }}>
            {ids?.length
              ? `Les ${ids.length} fiches sélectionnées.`
              : attendus > PLAFOND
                ? `${attendus.toLocaleString('fr-FR')} fiches correspondent à vos filtres : l’export prend les ${PLAFOND} plus prometteuses (décideurs, déjà clients, jamais démarchés d’abord).`
                : `Les ${(attendus ?? 0).toLocaleString('fr-FR')} fiches qui correspondent à vos filtres.`}
          </div>
        </div>

        <div>
          <div className="ex-label">Que demander à l’IA ?</div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {MODELES_PROMPT.map(x => (
              <button key={x.code} type="button" className="ex-choix" aria-pressed={modele === x.code} onClick={() => setModele(x.code)}>
                {x.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: modele === 'choisir' ? '1fr 120px' : '1fr', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span className="ex-label">Votre objectif (facultatif)</span>
            <input className="field" value={objectif} onChange={e => setObjectif(e.target.value)}
                   placeholder="Ex. trouver des études sur l’hydrogène, préparer le forum entreprises…" />
          </label>
          {modele === 'choisir' && (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span className="ex-label">Combien</span>
              <input className="field" type="number" min={1} max={100} value={combien}
                     onChange={e => setCombien(Math.max(1, Math.min(100, Number(e.target.value) || 1)))} />
            </label>
          )}
        </div>

        <div>
          <button type="button" className="ex-lien" onClick={() => setVoirPitch(v => !v)}>
            <Icon name={voirPitch ? 'chevronD' : 'chevronR'} size={12} /> Présentation de la JuMP glissée dans le prompt
          </button>
          {voirPitch && (
            <textarea className="field" rows={3} style={{ marginTop: 6, resize: 'vertical', fontSize: 13 }}
                      value={pitch} onChange={e => changerPitch(e.target.value)} />
          )}
        </div>

        <div className="ex-etapes">
          <div className={`ex-etape ${export_ ? 'faite' : ''}`}>
            <span className="ex-num">{export_ ? <Icon name="check" size={12} /> : 1}</span>
            <span style={{ flex: 1 }}>
              {export_
                ? <>CSV téléchargé : <strong>{export_.fichier}</strong> ({export_.nb} fiches)</>
                : 'Télécharger le CSV'}
            </span>
            <button type="button" className={export_ ? 'btn-ghost' : 'btn-ember'} style={{ fontSize: 13 }} disabled={envoi || !attendus} onClick={exporter}>
              {envoi ? '…' : export_ ? 'Retélécharger' : 'Télécharger'}
            </button>
          </div>
          <div className={`ex-etape ${copie ? 'faite' : ''}`}>
            <span className="ex-num">{copie ? <Icon name="check" size={12} /> : 2}</span>
            <span style={{ flex: 1 }}>Copier le prompt, puis coller le prompt et le fichier dans votre IA</span>
            <button type="button" className={export_ && !copie ? 'btn-ember' : 'btn-ghost'} style={{ fontSize: 13 }} onClick={copier}>
              Copier le prompt
            </button>
          </div>
          {modele === 'choisir' && (
            <div className="ex-etape">
              <span className="ex-num">3</span>
              <span style={{ flex: 1 }}>L’IA répond avec des #numéros : collez sa réponse ici pour créer la campagne</span>
              <button type="button" className="btn-ghost" style={{ fontSize: 13 }} onClick={onImporter}>
                Coller la réponse
              </button>
            </div>
          )}
        </div>

        <details>
          <summary style={{ fontSize: 12.5, color: 'var(--ink-3)', cursor: 'pointer' }}>Voir le prompt</summary>
          <textarea className="field font-mono" readOnly rows={12} value={prompt}
                    style={{ marginTop: 6, fontSize: 11.5, lineHeight: 1.5, resize: 'vertical' }} aria-label="Prompt" />
        </details>

        <div style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>
          Les exports sont plafonnés à {PLAFOND} fiches et enregistrés (qui, quand, combien) : la base d’alumni ne sort pas en entier.
          Ne partagez le fichier qu’avec votre IA.
        </div>
      </div>
    </Modal>
  )
}
