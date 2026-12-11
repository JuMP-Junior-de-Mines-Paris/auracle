import { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { STATUSES as PIPELINE, statusMeta, normalizeStatus } from '../../../shared/lib/prospect'

// « — » d'abord : retirer le statut reste une action possible.
const STATUSES = [{ code: null, label: '—' }, ...PIPELINE]
export { STATUSES }


export default function ContactStatusBadge({ status, onChange }) {
  const [open, setOpen] = useState(false)
  const [pos, setPos] = useState({ top: 0, left: 0 })
  const ref = useRef()

  const code = normalizeStatus(status ?? null)
  const current = statusMeta(code)

  function handleClick(e) {
    e.stopPropagation()
    if (!onChange) return
    const rect = ref.current.getBoundingClientRect()
    setPos({ top: rect.bottom + 4, left: rect.left })
    setOpen(v => !v)
  }

  useEffect(() => {
    if (!open) return
    function close() { setOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  return (
    <>
      <span
        ref={ref}
        onClick={handleClick}
        className={`st ${code ? '' : 'vide'}`}
        style={{
          color: code ? current.fg : undefined,
          cursor: onChange ? 'pointer' : 'default',
          userSelect: 'none',
        }}
        title={onChange ? 'Changer le statut' : undefined}
      >
        {code ? current.label : 'Sans statut'}
      </span>

      {open && createPortal(
        <div
          onMouseDown={e => e.stopPropagation()}
          style={{
            position: 'fixed', top: pos.top, left: pos.left, zIndex: 200,
            background: 'var(--surface)', border: '1px solid var(--line-2)',
            borderRadius: 3, padding: 4, minWidth: 160,
            boxShadow: '0 8px 24px rgba(15,23,32,.12)',
          }}
        >
          {STATUSES.map(s => (
            <button
              key={s.code ?? '__none__'}
              onClick={e => { e.stopPropagation(); onChange(s.code); setOpen(false) }}
              style={{
                display: 'flex', alignItems: 'center', gap: 8,
                width: '100%', padding: '6px 10px', fontSize: 13, borderRadius: 2,
                border: 'none', cursor: 'pointer', textAlign: 'left',
                background: s.code === code ? 'var(--paper-2)' : 'transparent',
                fontWeight: s.code === code ? 600 : 400,
              }}
              onMouseEnter={e => e.currentTarget.style.background = 'var(--paper-2)'}
              onMouseLeave={e => e.currentTarget.style.background = s.code === code ? 'var(--paper-2)' : 'transparent'}
            >
              <span style={{ display: 'inline-block', width: 7, height: 7, background: s.code ? statusMeta(s.code).fg : 'transparent', border: s.code ? 'none' : '1px solid var(--ink-4)', flexShrink: 0 }} />
              {s.label}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  )
}
