import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAction, useToast } from '../../../shared/components/ToastProvider'
import { Modal } from '../../notebooks/components/Popover'
import { verserDansListe, useConflits } from '../hooks/useAnnuaire'
import { versFiltresSql } from '../lib/annuaire'
import AlerteConflits from './AlerteConflits'

const PLAFOND = 1000
const fr = n => Number(n ?? 0).toLocaleString('fr-FR')
const fiches = n => `${fr(n)} fiche${n > 1 ? 's' : ''}`

/**
 * Ajoute des fiches à une campagne, nouvelle ou existante : tous les
 * résultats d'un filtre (au plus 1 000, les plus prometteurs d'abord,
 * cf. 030), ou une sélection (ids). Avant, signale les doublons (031) et
 * propose de les écarter.
 *
 *   onVerse  appelé avec { listId, n, nom } ; à défaut, ouvre la campagne.
 */
export default function VerserCampagne({ filtres, ids = null, total, lists, createList, onClose, onVerse }) {
  const [cible, setCible] = useState(lists[0]?.id ?? '__nouvelle__')
  const [nom, setNom] = useState('')
  const [ecarter, setEcarter] = useState(true)
  const [envoi, setEnvoi] = useState(false)
  const run = useAction()
  const { succes } = useToast()
  const navigate = useNavigate()

  const selection = Boolean(ids)
  const nouvelle = cible === '__nouvelle__'
  const pret = nouvelle ? nom.trim() : cible
  const filtresSql = useMemo(() => (selection ? { ids } : versFiltresSql(filtres)), [selection, ids, filtres])
  const { conflits, moi } = useConflits(filtresSql, nouvelle ? null : cible)
  const nbConflits = conflits ? new Set(conflits.map(k => k.contact_id)).size : 0

  async function verser(e) {
    e.preventDefault()
    if (!pret || envoi || conflits === null) return
    setEnvoi(true)
    const sansConflits = ecarter && nbConflits > 0
    const r = await run(async () => {
      const listId = nouvelle ? (await createList(nom.trim())).id : cible
      return { listId, n: await verserDansListe(filtresSql, listId, { sansConflits }) }
    })
    setEnvoi(false)
    if (!r) return
    const nomListe = nouvelle ? nom.trim() : lists.find(l => l.id === cible)?.name ?? ''
    succes(`${fiches(r.n)} ajoutée${r.n > 1 ? 's' : ''} à « ${nomListe} »${sansConflits ? ` · ${fiches(nbConflits)} écartée${nbConflits > 1 ? 's' : ''}` : ''}`)
    onClose()
    if (onVerse) onVerse({ ...r, nom: nomListe })
    else navigate(`/annuaire/listes/${r.listId}`)
  }

  return (
    <Modal open onClose={onClose} width={500} top="12vh">
      <form onSubmit={verser} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>{selection ? 'Ajouter à une campagne' : 'Verser dans une campagne'}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 3 }}>
            {selection
              ? `${fiches(total)} sélectionnée${total > 1 ? 's' : ''}. Celles déjà dans la campagne n’y sont pas ajoutées deux fois.`
              : total > PLAFOND
                ? `${fr(total)} fiches correspondent : les ${fr(PLAFOND)} plus prometteuses seront versées (décideurs et clients d’abord).`
                : `Les ${fiches(total)} qui correspondent à vos filtres. Celles déjà dans la campagne n’y sont pas ajoutées deux fois.`}
          </div>
        </div>
        <select className="field" value={cible} onChange={e => setCible(e.target.value)} aria-label="Campagne">
          {lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          <option value="__nouvelle__">Nouvelle campagne…</option>
        </select>
        {nouvelle && (
          <input autoFocus className="field" value={nom} onChange={e => setNom(e.target.value)} placeholder="Nom de la campagne" aria-label="Nom de la campagne" />
        )}
        <AlerteConflits conflits={conflits} moi={moi} ecarter={ecarter} onEcarter={setEcarter} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn-ember" disabled={!pret || envoi || conflits === null}>
            {envoi ? '…' : selection ? 'Ajouter' : 'Verser'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
