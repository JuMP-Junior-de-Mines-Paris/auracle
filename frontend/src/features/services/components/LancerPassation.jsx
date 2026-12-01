import { useState, useMemo } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { roleMeta } from '../../../shared/lib/roles'
import { Modal } from '../../notebooks/components/Popover'
import { nomComplet } from '../../notebooks/lib/look'
import { genererChecklist } from '../lib/passation'
import { categorie } from '../lib/catalogue'

/**
 * Désigner l'entrant d'un poste et voir, avant de lancer, la checklist que
 * le registre va produire.
 */
export default function LancerPassation({ poste, services, members, onClose, onStart }) {
  const titulaires = members.filter(m => m.role === poste)
  const [sortantId, setSortantId] = useState(titulaires[0]?.id ?? '')
  const [entrantId, setEntrantId] = useState('')
  const [date, setDate] = useState('')
  const [guide, setGuide] = useState('')
  const [envoi, setEnvoi] = useState(false)

  const sortant = members.find(m => m.id === sortantId) ?? null
  const entrant = members.find(m => m.id === entrantId) ?? null
  const duPoste = services.filter(s => s.role_code === poste)

  const items = useMemo(
    () => (entrant ? genererChecklist(services, { poste, sortant, entrant }) : []),
    [services, poste, sortant, entrant]
  )

  async function lancer(e) {
    e.preventDefault()
    if (!entrant || envoi) return
    setEnvoi(true)
    await onStart({ poste, entrantId, sortantId, date, items, guide })
    setEnvoi(false)
  }

  const nomServ = id => services.find(s => s.id === id)

  return (
    <Modal open onClose={onClose} width={620} top="8vh">
      <form onSubmit={lancer} style={{ padding: 20, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div>
          <div style={{ fontSize: 17, fontWeight: 600 }}>Passation — {roleMeta(poste).label}</div>
          <div style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 2 }}>
            La checklist est tirée du registre des services du poste. Chaque ligne se valide à deux :
            le sortant la fait, l’entrant confirme que ça marche.
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-2)' }}>Qui transmet</span>
            <select className="field" value={sortantId} onChange={e => setSortantId(e.target.value)} aria-label="Sortant">
              <option value="">Personne (poste vacant)</option>
              {members.map(m => (
                <option key={m.id} value={m.id}>{nomComplet(m)}{m.role === poste ? ` — ${roleMeta(m.role).short}` : ''}</option>
              ))}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-2)' }}>Qui reprend le poste</span>
            <select className="field" value={entrantId} onChange={e => setEntrantId(e.target.value)} aria-label="Entrant">
              <option value="">Choisir…</option>
              {members.filter(m => m.id !== sortantId).map(m => <option key={m.id} value={m.id}>{nomComplet(m)}</option>)}
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-2)' }}>Prise de fonction</span>
            <input className="field" type="date" value={date} onChange={e => setDate(e.target.value)} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-2)' }}>Page de passation (facultatif)</span>
            <input className="field" type="url" value={guide} onChange={e => setGuide(e.target.value)} placeholder="Lien vers le carnet, OneDrive…" />
          </label>
        </div>

        {duPoste.length === 0 && (
          <div className="sv-secret">
            <Icon name="shield" size={15} />
            <span>Le registre de ce poste est vide : la checklist le serait aussi. Commencez par y entrer les services.</span>
          </div>
        )}

        <div>
          <div className="sv-section-title">
            Aperçu de la checklist {entrant ? `· ${items.length} élément${items.length > 1 ? 's' : ''}` : ''}
          </div>
          {!entrant ? (
            <div style={{ fontSize: 13, color: 'var(--ink-4)' }}>Choisissez qui reprend le poste pour voir la checklist.</div>
          ) : (
            <div className="sv-apercu">
              {items.map((it, i) => {
                const s = it.service_id ? nomServ(it.service_id) : null
                return (
                  <div key={i} style={{ display: 'flex', gap: 8, fontSize: 13, padding: '5px 0', borderBottom: '1px solid var(--line)' }}>
                    <span style={{ width: 20, textAlign: 'center' }}>{s ? categorie(s.categorie).icone : '🔐'}</span>
                    <span style={{ color: 'var(--ink-3)', minWidth: 120, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {s ? s.name : 'Bitwarden'}
                    </span>
                    <span style={{ flex: 1 }}>{it.label}</span>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn-ember" disabled={!entrant || envoi}>
            {envoi ? '…' : 'Lancer la passation'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
