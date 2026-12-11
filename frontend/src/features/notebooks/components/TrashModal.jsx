import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { Modal } from './Popover'
import { pageLabel } from '../lib/pageTree'
import { nomComplet } from '../lib/look'

/**
 * Corbeille du carnet. Restaurer est ouvert à tout rédacteur ; supprimer
 * pour de bon, la base le réserve à l'auteur de la page, à celui du carnet
 * et au bureau — l'erreur éventuelle est affichée telle quelle.
 */
export default function TrashModal({ open, onClose, trashed, membersById, onRestore, onDestroy, onOpen }) {
  const [confirmer, setConfirmer] = useState(null)
  const run = useAction()

  // Seules les pages jetées pour elles-mêmes : leurs sous-pages partent et
  // reviennent avec elles, inutile de les lister une à une.
  const ids = new Set(trashed.map(p => p.id))
  const tetes = trashed.filter(p => !p.parent_id || !ids.has(p.parent_id) ||
    trashed.find(x => x.id === p.parent_id)?.trashed_at !== p.trashed_at)

  return (
    <Modal open={open} onClose={onClose} width={560}>
      <div style={{ padding: '14px 16px', borderBottom: '1px solid var(--line)', display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="trash" size={15} />
        <span style={{ fontWeight: 500, fontSize: 15, flex: 1 }}>Corbeille</span>
        <button type="button" onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-3)' }} aria-label="Fermer">
          <Icon name="x" size={15} />
        </button>
      </div>
      <div style={{ padding: 8 }}>
        {tetes.length === 0 ? (
          <div style={{ padding: '24px 12px', textAlign: 'center', fontSize: 13.5, color: 'var(--ink-4)' }}>
            La corbeille est vide.
          </div>
        ) : tetes.map(p => {
          const qui = membersById.get(p.trashed_by)
          const nbSous = trashed.filter(x => x.id !== p.id && x.trashed_at === p.trashed_at).length
          return (
            <div key={p.id} className="nb-trash-row">
              <span style={{ fontSize: 17 }}>{p.icon || '📄'}</span>
              <button type="button" onClick={() => onOpen(p.id)}
                      style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}>
                <span style={{ display: 'block', fontSize: 14, color: 'var(--ink)' }}>{pageLabel(p)}</span>
                <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-4)' }}>
                  {qui ? `Par ${nomComplet(qui)} · ` : ''}
                  {new Date(p.trashed_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                  {nbSous > 0 && ` · avec ${nbSous} sous-page${nbSous > 1 ? 's' : ''}`}
                </span>
              </button>
              <button type="button" className="btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }}
                      onClick={() => run(() => onRestore(p.id), { succes: 'Page restaurée' })}>
                Restaurer
              </button>
              {confirmer === p.id ? (
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px', color: 'var(--bad)', borderColor: 'var(--bad)' }}
                        onClick={() => { setConfirmer(null); run(() => onDestroy(p.id), { succes: 'Page supprimée définitivement' }) }}>
                  Confirmer
                </button>
              ) : (
                <button type="button" title="Supprimer définitivement" onClick={() => setConfirmer(p.id)}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--ink-4)', padding: 4 }}>
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
