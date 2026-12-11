import { useState } from 'react'
import { Modal } from '../../notebooks/components/Popover'
import { roleMeta } from '../../../shared/lib/roles'
import { creerCompte } from '../hooks/useComptes'
import { autresTitulaires, nomCourt, promoRecente, promosConnues } from '../lib/comptes'
import MessageAcces from './MessageAcces'
import '../membres.css'

const ROLE_PAR_DEFAUT = 'chef_de_projet'

/**
 * Ajouter un membre : nom, adresse, rôle. Le mot de passe est généré par
 * le backend ; la fenêtre affiche ensuite le message à lui envoyer.
 *
 * Un poste peut avoir plusieurs titulaires : pendant une passation, le
 * nouveau président a les mêmes droits que l'ancien. La fenêtre le signale,
 * sans l'empêcher.
 */
export default function NouveauMembre({ roles, membres, onClose, onCree }) {
  // La promo proposée est la plus récente : un nouveau membre en est presque toujours.
  const [champs, setChamps] = useState(() => ({ prenom: '', nom: '', email: '', promo: promoRecente(membres), role: ROLE_PAR_DEFAUT }))
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)
  const [cree, setCree] = useState(null)      // { email, password }

  const changer = (k, v) => { setChamps(c => ({ ...c, [k]: v })); setErreur(null) }
  const emailValide = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(champs.email.trim())
  const pret = champs.prenom.trim() && champs.nom.trim() && emailValide && champs.role
  const deja = champs.role === ROLE_PAR_DEFAUT ? [] : autresTitulaires(membres, champs.role)

  async function creer(e) {
    e.preventDefault()
    if (!pret || envoi) return
    setEnvoi(true)
    try {
      const r = await creerCompte(champs)
      setCree({ email: r.email ?? champs.email.trim(), password: r.password })
      onCree?.()
    } catch (err) {
      setErreur(err.message)
    } finally {
      setEnvoi(false)
    }
  }

  return (
    // Une fois le compte créé, un clic à côté ne ferme pas la fenêtre : le mot
    // de passe serait perdu. On sort par « Terminé ».
    <Modal open onClose={cree ? () => {} : onClose} width={520} top="10vh">
      {cree ? (
        <MessageAcces membre={champs} email={cree.email} motDePasse={cree.password} nouveau onFini={onClose} />
      ) : (
        <form onSubmit={creer} style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>Ajouter un membre</div>
            <div style={{ fontSize: 13.5, color: 'var(--ink-3)', marginTop: 2 }}>
              Le mot de passe est généré automatiquement ; vous aurez ensuite un message à lui envoyer.
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <input className="field" placeholder="Prénom" aria-label="Prénom" autoFocus
                   value={champs.prenom} onChange={e => changer('prenom', e.target.value)} />
            <input className="field" placeholder="Nom" aria-label="Nom"
                   value={champs.nom} onChange={e => changer('nom', e.target.value)} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 10 }}>
            <input className="field" type="email" placeholder="prenom.nom@jump-mines.fr" aria-label="Adresse e-mail"
                   value={champs.email} onChange={e => changer('email', e.target.value)} autoComplete="off" />
            <input className="field" placeholder="P26" aria-label="Promo" list="promos-connues"
                   value={champs.promo} onChange={e => changer('promo', e.target.value.toUpperCase())} />
            <datalist id="promos-connues">{promosConnues(membres).map(p => <option key={p} value={p} />)}</datalist>
          </div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-3)' }}>Rôle</span>
            <select className="field" aria-label="Rôle" value={champs.role} onChange={e => changer('role', e.target.value)}>
              {roles.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
            </select>
          </label>

          {deja.length > 0 && (
            <div className="bandeau-info">
              <b>{roleMeta(champs.role).label}</b> est déjà tenu par {deja.map(nomCourt).join(', ')}.
              Les deux auront les mêmes droits, ce qui est utile pendant une passation.
              Une fois celle-ci finie, changez le rôle de l’ancien titulaire.
            </div>
          )}

          {erreur && <div style={{ fontSize: 13, color: 'var(--bad)' }}>{erreur}</div>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
            <button type="submit" className="btn-ember" disabled={!pret || envoi}>
              {envoi ? 'Création…' : 'Créer le compte'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  )
}
