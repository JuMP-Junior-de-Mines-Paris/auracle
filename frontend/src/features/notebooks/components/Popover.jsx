import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'

/** Garde la dernière valeur à portée des écouteurs, sans les réabonner. */
export function useLatest(value) {
  const ref = useRef(value)
  useLayoutEffect(() => { ref.current = value })
  return ref
}

/** Ferme au clic extérieur et à Échap. */
export function useDismiss(ref, onClose, active = true) {
  const cb = useLatest(onClose)
  useEffect(() => {
    if (!active) return
    const clic = e => { if (ref.current && !ref.current.contains(e.target)) cb.current() }
    const touche = e => { if (e.key === 'Escape') cb.current() }
    // mousedown plutôt que click : le clic qui a ouvert ne doit pas refermer.
    document.addEventListener('mousedown', clic)
    document.addEventListener('keydown', touche)
    return () => {
      document.removeEventListener('mousedown', clic)
      document.removeEventListener('keydown', touche)
    }
  }, [ref, active, cb])
}

/** Petit panneau flottant, ancré sous son parent (qui doit être en position relative). */
export function Popover({ open, onClose, children, align = 'left', width = 280, style }) {
  const ref = useRef(null)
  useDismiss(ref, onClose, open)
  if (!open) return null
  return (
    <div
      ref={ref}
      className="card fade-up"
      style={{
        position: 'absolute', top: 'calc(100% + 6px)', [align]: 0, zIndex: 60, width,
        padding: 8, boxShadow: '0 12px 32px rgba(26,22,20,.12)', ...style,
      }}
    >
      {children}
    </div>
  )
}

/**
 * Fenêtre modale centrée. Rendue dans <body> : les pages ont une animation
 * d'entrée qui laisse un transform sur leur conteneur, et un élément
 * « fixed » se calerait alors sur la page au lieu de l'écran.
 */
export function Modal({ open, onClose, children, width = 560, top = '12vh' }) {
  const ref = useRef(null)
  useDismiss(ref, onClose, open)
  if (!open) return null
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 80, background: 'rgba(26,22,20,.28)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: `${top} 16px 16px` }}>
      <div ref={ref} className="card fade-up" role="dialog" aria-modal="true"
           style={{ width: '100%', maxWidth: width, maxHeight: '76vh', overflow: 'auto', boxShadow: '0 24px 60px rgba(26,22,20,.22)' }}>
        {children}
      </div>
    </div>,
    document.body
  )
}

/** Élément de menu. */
export function MenuItem({ icon, children, onClick, danger, disabled }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="nb-menu-item"
      style={{ color: danger ? 'var(--bad)' : 'var(--ink-2)' }}
    >
      {icon}
      <span style={{ flex: 1, textAlign: 'left' }}>{children}</span>
    </button>
  )
}
