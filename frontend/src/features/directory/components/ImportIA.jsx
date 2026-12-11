import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAction } from '../../../shared/components/ToastProvider'
import { Modal } from '../../notebooks/components/Popover'
import { fichesParNumero, useConflits, verserDansListe } from '../hooks/useAnnuaire'
import { numerosCites } from '../lib/annuaire'
import AlerteConflits from './AlerteConflits'

const nomParDefaut = () =>
  `Sélection IA — ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}`

/**
 * Le retour de l'IA : on colle sa réponse, l'Oracle y retrouve les #numéros
 * de fiche et en fait une campagne. Le circuit export → IA → campagne se
 * boucle sans recopier un seul nom à la main.
 */
export default function ImportIA({ numerosExportes, onClose, createList }) {
  const [texte, setTexte] = useState('')
  const [fiches, setFiches] = useState(null)       // null = pas encore lu
  const [manquants, setManquants] = useState([])
  const [nom, setNom] = useState(nomParDefaut)
  const [envoi, setEnvoi] = useState(false)
  const [ecarter, setEcarter] = useState(true)
  const run = useAction()
  // Les doublons se cherchent dès que les fiches sont retrouvées (031).
  const cible = useMemo(() => (fiches?.length ? { ids: fiches.map(f => f.id) } : null), [fiches])
  const { conflits, moi } = useConflits(cible)
  const nbConflits = cible && conflits ? new Set(conflits.map(k => k.contact_id)).size : 0
  const navigate = useNavigate()

  async function lire() {
    const numeros = numerosCites(texte, numerosExportes ? new Set(numerosExportes) : null)
    const trouvees = await run(() => fichesParNumero(numeros))
    if (!trouvees) return
    const connus = new Set(trouvees.map(f => String(f.id_profil)))
    setFiches(trouvees)
    setManquants(numeros.filter(n => !connus.has(n)))
  }

  async function creer() {
    if (!fiches?.length || !nom.trim()) return
    setEnvoi(true)
    const sansConflits = ecarter && nbConflits > 0
    const n = fiches.length - (sansConflits ? nbConflits : 0)
    const liste = await run(async () => {
      const l = await createList(nom.trim())
      await verserDansListe(cible, l.id, { sansConflits })
      return l
    }, { succes: `Campagne « ${nom.trim()} » créée avec ${n} contact${n > 1 ? 's' : ''}` })
    setEnvoi(false)
    if (liste) { onClose(); navigate(`/annuaire/listes/${liste.id}`) }
  }

  return (
    <Modal open onClose={onClose} width={620} top="8vh">
      <div style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Créer une campagne depuis la réponse de l’IA</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 3 }}>
            Collez la réponse telle quelle : l’Oracle y repère les numéros de fiche (#14474…).
          </div>
        </div>

        <textarea className="field" rows={8} value={texte} onChange={e => { setTexte(e.target.value); setFiches(null) }}
                  placeholder="#14474 | Ayoub Aalilija | Société Générale | Responsable R&D, décideur…" aria-label="Réponse de l’IA"
                  style={{ fontSize: 13, resize: 'vertical' }} />

        {fiches === null ? (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
            <button type="button" className="btn-ember" disabled={!texte.trim()} onClick={lire}>Lire la réponse</button>
          </div>
        ) : (
          <>
            <div style={{ fontSize: 13.5 }}>
              <strong>{fiches.length}</strong> fiche{fiches.length > 1 ? 's' : ''} retrouvée{fiches.length > 1 ? 's' : ''}
              {manquants.length > 0 && (
                <span style={{ color: 'var(--warn)' }}> · {manquants.length} numéro{manquants.length > 1 ? 's' : ''} inconnu{manquants.length > 1 ? 's' : ''} ({manquants.slice(0, 5).map(n => `#${n}`).join(', ')}{manquants.length > 5 ? '…' : ''})</span>
              )}
            </div>
            {fiches.length > 0 && (
              <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 10 }}>
                {fiches.map((f, i) => (
                  <div key={f.id} style={{ display: 'flex', gap: 10, padding: '6px 10px', fontSize: 13, borderBottom: '1px solid var(--line)' }}>
                    <span style={{ color: 'var(--ink-4)', width: 22, textAlign: 'right' }}>{i + 1}.</span>
                    <span style={{ fontWeight: 500 }}>{f.prenom} {f.nom}</span>
                    <span style={{ color: 'var(--ink-3)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {f.titre_poste ? `${f.titre_poste} · ` : ''}{f.groupe ?? f.entreprise_actuelle ?? ''}
                    </span>
                  </div>
                ))}
              </div>
            )}
            {fiches.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>
                Aucun numéro reconnu. Demandez à l’IA d’écrire chaque numéro précédé de # (le prompt le précise).
              </div>
            ) : (
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-2)' }}>Nom de la campagne</span>
                <input className="field" value={nom} onChange={e => setNom(e.target.value)} />
              </label>
            )}
            {fiches.length > 0 && <AlerteConflits conflits={conflits} moi={moi} ecarter={ecarter} onEcarter={setEcarter} />}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="btn-ghost" onClick={() => setFiches(null)}>Modifier le texte</button>
              <button type="button" className="btn-ember" disabled={!fiches.length || !nom.trim() || envoi || conflits === null} onClick={creer}>
                {envoi ? '…' : `Créer la campagne (${fiches.length})`}
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  )
}
