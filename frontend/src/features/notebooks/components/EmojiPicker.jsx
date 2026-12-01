import { useState } from 'react'
import { Popover } from './Popover'
import { EMOJIS } from '../lib/look'

/**
 * Choix d'une icône : une grille courte des plus utiles, et un champ libre
 * pour coller n'importe quel emoji — le clavier emoji du système (Win + .)
 * fait le reste.
 */
export default function EmojiPicker({ open, onClose, onPick, onRemove, align }) {
  const [libre, setLibre] = useState('')
  return (
    <Popover open={open} onClose={onClose} width={300} align={align}>
      {/* minmax(0, 1fr) : sans lui, la largeur propre des emojis élargit les
          colonnes et les deux dernières débordent du panneau. */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(10, minmax(0, 1fr))', gap: 2 }}>
        {EMOJIS.map(e => (
          <button
            key={e}
            type="button"
            onClick={() => { onPick(e); onClose() }}
            className="nb-emoji"
            aria-label={`Icône ${e}`}
          >
            {e}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
        <input
          className="field"
          style={{ fontSize: 13, padding: '5px 8px' }}
          placeholder="Ou collez un emoji…"
          value={libre}
          onChange={e => setLibre(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && libre.trim()) { onPick([...libre.trim()].slice(0, 2).join('')); onClose() }
          }}
        />
        {onRemove && (
          <button type="button" className="btn-ghost" style={{ fontSize: 12, padding: '4px 8px', whiteSpace: 'nowrap' }}
                  onClick={() => { onRemove(); onClose() }}>
            Retirer
          </button>
        )}
      </div>
    </Popover>
  )
}
