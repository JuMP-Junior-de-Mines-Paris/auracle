import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAction } from '../../../shared/components/ToastProvider'
import { Modal } from '../../notebooks/components/Popover'
import { verserDansListe } from '../hooks/useAnnuaire'

const PLAFOND = 1000

/**
 * Tous les résultats filtrés vers une campagne, sans les cocher un par un.
 * Au-delà de 1 000, les plus prometteurs d'abord (cf. 030).
 */
export default function VerserCampagne({ filtres, total, lists, createList, onClose }) {
  const [cible, setCible] = useState(lists[0]?.id ?? '__nouvelle__')
  const [nom, setNom] = useState('')
  const [envoi, setEnvoi] = useState(false)
  const run = useAction()
  const navigate = useNavigate()
  const nouvelle = cible === '__nouvelle__'
  const pret = nouvelle ? nom.trim() : cible

  async function verser(e) {
    e.preventDefault()
    if (!pret || envoi) return
    setEnvoi(true)
    const r = await run(async () => {
      const listId = nouvelle ? (await createList(nom.trim())).id : cible
      return { listId, n: await verserDansListe(filtres, listId) }
    })
    setEnvoi(false)
    if (!r) return
    onClose()
    navigate(`/annuaire/listes/${r.listId}`, { state: { verses: r.n } })
  }

  return (
    <Modal open onClose={onClose} width={460} top="16vh">
      <form onSubmit={verser} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div>
          <div style={{ fontSize: 16, fontWeight: 600 }}>Verser dans une campagne</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 3 }}>
            {total > PLAFOND
              ? `${total.toLocaleString('fr-FR')} fiches correspondent : les ${PLAFOND.toLocaleString('fr-FR')} plus prometteuses seront versées (décideurs et clients d’abord).`
              : `Les ${total.toLocaleString('fr-FR')} fiches qui correspondent à vos filtres. Celles déjà dans la campagne n’y sont pas ajoutées deux fois.`}
          </div>
        </div>
        <select className="field" value={cible} onChange={e => setCible(e.target.value)} aria-label="Campagne">
          {lists.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          <option value="__nouvelle__">Nouvelle campagne…</option>
        </select>
        {nouvelle && (
          <input autoFocus className="field" value={nom} onChange={e => setNom(e.target.value)} placeholder="Nom de la campagne" aria-label="Nom de la campagne" />
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn-ember" disabled={!pret || envoi}>{envoi ? '…' : 'Verser'}</button>
        </div>
      </form>
    </Modal>
  )
}
