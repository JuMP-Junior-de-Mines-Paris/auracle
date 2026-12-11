import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { Modal } from './Popover'
import { BUILTIN_TEMPLATES } from '../lib/templates'
import { nomComplet } from '../lib/look'

/**
 * Les modèles, tous types confondus, sous une forme commune :
 *   { key, icon, title, description, make() -> { title, blocks }, custom? }
 */
export function allTemplates(customs = []) {
  return [
    ...BUILTIN_TEMPLATES,
    ...customs.map(t => ({
      key: `custom:${t.id}`,
      id: t.id,
      icon: t.icon || '📄',
      title: t.title,
      description: t.description || (t.auteur ? `Par ${nomComplet(t.auteur)}` : 'Modèle de la JuMP'),
      custom: true,
      created_by: t.created_by,
      make: () => ({ title: '', blocks: t.content ?? [] }),
    })),
  ]
}

/** Proposé sur une page vierge, comme Notion. */
export function TemplatePicker({ templates, onPick, onRemove, userId }) {
  return (
    <div style={{ padding: '4px 54px 0' }} className="nb-template-picker">
      <div style={{ fontSize: 12.5, color: 'var(--ink-4)', marginBottom: 8 }}>
        Commencer avec un modèle — ou écrivez directement, il disparaîtra.
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {templates.map(t => (
          <span key={t.key} style={{ position: 'relative', display: 'inline-flex' }} className="nb-template-chip-wrap">
            <button type="button" className="nb-template-chip" onClick={() => onPick(t)} title={t.description}>
              <span>{t.icon}</span> {t.title}
            </button>
            {t.custom && t.created_by === userId && onRemove && (
              <button type="button" className="nb-template-del" title="Supprimer ce modèle" onClick={() => onRemove(t)}>
                <Icon name="x" size={10} />
              </button>
            )}
          </span>
        ))}
      </div>
    </div>
  )
}

/** Enregistrer la page courante comme modèle pour toute la JuMP. */
export function SaveTemplateModal({ open, onClose, defaultTitle, defaultIcon, onSave }) {
  const [titre, setTitre] = useState(defaultTitle ?? '')
  const [desc, setDesc] = useState('')
  const [envoi, setEnvoi] = useState(false)

  async function valider(e) {
    e.preventDefault()
    if (!titre.trim() || envoi) return
    setEnvoi(true)
    const ok = await onSave({ title: titre, description: desc, icon: defaultIcon })
    setEnvoi(false)
    if (ok !== false) onClose()
  }

  return (
    <Modal open={open} onClose={onClose} width={460} top="18vh">
      <form onSubmit={valider} style={{ padding: 18, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ fontWeight: 500, fontSize: 15 }}>Enregistrer comme modèle</div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
          Le contenu actuel de la page devient un modèle proposé à tous les membres. Les tâches
          deviennent des cases à cocher : chaque page créée depuis le modèle aura les siennes.
        </div>
        <input className="field" value={titre} onChange={e => setTitre(e.target.value)} placeholder="Nom du modèle" autoFocus />
        <input className="field" value={desc} onChange={e => setDesc(e.target.value)} placeholder="À quoi sert-il ? (facultatif)" />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
          <button type="submit" className="btn-ember" disabled={!titre.trim() || envoi}>{envoi ? '…' : 'Enregistrer'}</button>
        </div>
      </form>
    </Modal>
  )
}
