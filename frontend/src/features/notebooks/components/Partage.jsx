import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { PORTEES, porteeMeta } from '../hooks/useNotebooks'

/** Portée du carnet et invitations nominatives — modifiables par son auteur. */
export default function Partage({ notebook, shares, membres, onUpdate, onInvite, onRevoke, estAuteur }) {
  const [ouvert, setOuvert] = useState(false)
  const run = useAction()
  const p = porteeMeta(notebook.visibility)
  const invites = new Set(shares.map(s => s.profile_id))

  return (
    <div className="card" style={{ padding: 14 }}>
      <button
        onClick={() => setOuvert(v => !v)}
        style={{ display: 'flex', alignItems: 'center', gap: 8, width: '100%', background: 'none', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left' }}
      >
        <span style={{ background: p.bg, color: p.fg, borderRadius: 99, padding: '2px 9px', fontSize: 11.5, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          <Icon name={p.icon} size={11} /> {p.label}
        </span>
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)', flex: 1 }}>
          {p.aide}{shares.length > 0 && ` + ${shares.length} invité${shares.length > 1 ? 's' : ''}`}
        </span>
        {estAuteur && <Icon name={ouvert ? 'chevronD' : 'chevronR'} size={13} />}
      </button>

      {ouvert && estAuteur && (
        <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div>
            <div style={{ fontSize: 11, color: 'var(--ink-3)', marginBottom: 6 }}>Portée</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {PORTEES.map(x => (
                <button key={x.code} type="button" title={x.aide}
                        onClick={() => run(() => onUpdate({ visibility: x.code }), { succes: `Carnet ${x.label.toLowerCase()}` })}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 5, fontSize: 12.5, padding: '4px 10px',
                          borderRadius: 99, cursor: 'pointer',
                          background: notebook.visibility === x.code ? x.bg : 'transparent',
                          color: notebook.visibility === x.code ? x.fg : 'var(--ink-3)',
                          border: `1px solid ${notebook.visibility === x.code ? `color-mix(in srgb, ${x.fg} 35%, transparent)` : 'var(--line)'}`,
                        }}>
                  <Icon name={x.icon} size={11} /> {x.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <div style={{ fontSize: 11, color: 'var(--ink-3)', marginBottom: 6 }}>
              Inviter quelqu'un en plus de la portée
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {membres.filter(m => m.id !== notebook.created_by).map(m => {
                const dedans = invites.has(m.id)
                return (
                  <button key={m.id} type="button"
                          onClick={() => run(() => dedans ? onRevoke(m.id) : onInvite(m.id),
                                             { succes: dedans ? 'Invitation retirée' : `${m.prenom} invité·e` })}
                          style={{
                            fontSize: 12, padding: '3px 9px', borderRadius: 99, cursor: 'pointer',
                            background: dedans ? 'var(--ember-soft)' : 'transparent',
                            color: dedans ? 'var(--ember-2)' : 'var(--ink-3)',
                            border: `1px solid ${dedans ? 'var(--ember-line)' : 'var(--line)'}`,
                          }}>
                    {dedans && <Icon name="check" size={10} />} {m.prenom} {m.nom}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
