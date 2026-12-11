import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { messageAcces } from '../lib/comptes'
import '../membres.css'

async function copier(texte) {
  try {
    await navigator.clipboard.writeText(texte)
    return true
  } catch {
    return false
  }
}

/**
 * Le message à envoyer au membre : identifiant et mot de passe, prêts à
 * copier-coller. Le texte reste modifiable avant d'être copié. Le mot de
 * passe ne sera plus jamais affiché : la fenêtre le dit.
 */
export default function MessageAcces({ membre, email, motDePasse, nouveau = true, onFini }) {
  const [texte, setTexte] = useState(() => messageAcces({
    prenom: membre?.prenom, email, motDePasse, url: window.location.origin, nouveau,
  }))
  const [copie, setCopie] = useState(null)   // 'message' | 'mdp' | 'echec'

  async function copierEt(quoi, valeur) {
    setCopie((await copier(valeur)) ? quoi : 'echec')
  }

  return (
    <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span className="ico-rond" style={{ color: 'var(--ok)' }}><Icon name="check" size={16} /></span>
        <div>
          <div style={{ fontSize: 17, fontWeight: 800 }}>{nouveau ? 'Compte créé' : 'Nouveau mot de passe généré'}</div>
          <div style={{ fontSize: 13.5, color: 'var(--ink-3)', marginTop: 2 }}>
            Envoyez ce message à {membre?.prenom || email}. Le mot de passe ne sera plus affiché ensuite.
          </div>
        </div>
      </div>

      <div className="mdp-ligne">
        <span style={{ color: 'var(--ink-3)', fontSize: 12.5, fontWeight: 600 }}>Mot de passe</span>
        <code className="mdp" aria-label="Mot de passe généré">{motDePasse}</code>
        <button type="button" className="btn-ghost" style={{ minHeight: 30, padding: '0 12px' }}
                onClick={() => copierEt('mdp', motDePasse)}>
          <Icon name={copie === 'mdp' ? 'check' : 'bookmark'} size={13} /> {copie === 'mdp' ? 'Copié' : 'Copier'}
        </button>
      </div>

      <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink-3)' }}>Message à envoyer</span>
        <textarea className="field" rows={11} value={texte} onChange={e => setTexte(e.target.value)}
                  aria-label="Message à envoyer" style={{ resize: 'vertical', lineHeight: 1.5 }} />
      </label>

      {copie === 'echec' && (
        <div style={{ fontSize: 12.5, color: 'var(--bad)' }}>
          Le navigateur a refusé la copie : sélectionnez le texte et copiez-le à la main.
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn-ghost" onClick={onFini}>Terminé</button>
        <button type="button" className="btn-ember" onClick={() => copierEt('message', texte)}>
          <Icon name={copie === 'message' ? 'check' : 'send'} size={13} /> {copie === 'message' ? 'Message copié' : 'Copier le message'}
        </button>
      </div>
    </div>
  )
}
