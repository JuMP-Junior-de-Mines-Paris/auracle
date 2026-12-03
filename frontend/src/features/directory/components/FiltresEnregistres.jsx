import { useState } from 'react'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { Popover } from '../../notebooks/components/Popover'
import { useFiltresEnregistres } from '../hooks/useAnnuaire'
import { nbFiltresActifs } from '../lib/annuaire'

/**
 * Les filtres qu'on rejoue souvent — « Énergie, décideurs, promos
 * récentes » — enregistrés sous un nom. Ils remplacent l'écran Segments :
 * même idée (un jeu de critères qui se recalcule à chaque ouverture), sans
 * second écran à apprendre.
 */
export default function FiltresEnregistres({ filtres, userId, onAppliquer }) {
  const { filtresEnregistres, enregistrer, supprimer } = useFiltresEnregistres()
  const [ouvert, setOuvert] = useState(false)
  const [nom, setNom] = useState(null)          // null = formulaire fermé
  const [partage, setPartage] = useState(true)
  const run = useAction()
  const peutEnregistrer = nbFiltresActifs(filtres) > 0 || Boolean(filtres.q?.trim())

  async function valider(e) {
    e.preventDefault()
    if (!nom?.trim()) return
    const ok = await run(() => enregistrer({ name: nom, filtres, partage }), { succes: `Filtres « ${nom.trim()} » enregistrés` })
    if (ok !== undefined) setNom(null)
  }

  return (
    <span style={{ position: 'relative' }}>
      <button type="button" className="an-puce menu" onClick={() => setOuvert(v => !v)} aria-expanded={ouvert}>
        <Icon name="bookmark" size={11} /> Filtres enregistrés{filtresEnregistres.length ? ` (${filtresEnregistres.length})` : ''}
        <Icon name="chevronD" size={10} />
      </button>
      <Popover open={ouvert} onClose={() => { setOuvert(false); setNom(null) }} width={300}>
        {filtresEnregistres.length === 0 && (
          <div style={{ padding: '6px 9px 8px', fontSize: 12.5, color: 'var(--ink-3)' }}>
            Aucun pour l’instant. Posez des filtres, puis enregistrez-les pour les retrouver d’un clic.
          </div>
        )}
        {filtresEnregistres.map(s => (
          <div key={s.id} className="an-enregistre">
            <button type="button" className="an-enregistre-nom" onClick={() => { onAppliquer(s.criteria.filtres); setOuvert(false) }}>
              <span style={{ display: 'block', fontSize: 13.5, color: 'var(--ink)' }}>{s.name}</span>
              {s.created_by !== userId && s.auteur && (
                <span style={{ display: 'block', fontSize: 11, color: 'var(--ink-4)' }}>par {s.auteur.prenom} {s.auteur.nom}</span>
              )}
            </button>
            {s.created_by === userId && (
              <button type="button" className="an-icone" style={{ width: 24, height: 24 }} title="Supprimer"
                      aria-label={`Supprimer « ${s.name} »`}
                      onClick={() => run(() => supprimer(s.id), { succes: 'Filtres supprimés' })}>
                <Icon name="x" size={11} />
              </button>
            )}
          </div>
        ))}

        <div style={{ borderTop: '1px solid var(--line)', marginTop: 6, paddingTop: 6 }}>
          {nom === null ? (
            <button type="button" className="nb-menu-item" disabled={!peutEnregistrer}
                    style={{ color: peutEnregistrer ? 'var(--ember)' : 'var(--ink-4)' }} onClick={() => setNom('')}>
              <Icon name="plus" size={12} />
              <span style={{ flex: 1, textAlign: 'left' }}>
                {peutEnregistrer ? 'Enregistrer les filtres actuels' : 'Posez d’abord des filtres'}
              </span>
            </button>
          ) : (
            <form onSubmit={valider} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 4 }}>
              <input autoFocus className="field" style={{ fontSize: 13, padding: '6px 9px' }} value={nom}
                     onChange={e => setNom(e.target.value)} placeholder="Ex. Énergie, décideurs, promos récentes" aria-label="Nom des filtres" />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: 'var(--ink-2)' }}>
                <input type="checkbox" checked={partage} onChange={e => setPartage(e.target.checked)} />
                Visible par toute l’équipe
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }} onClick={() => setNom(null)}>Annuler</button>
                <button type="submit" className="btn-ember" style={{ fontSize: 12.5, padding: '4px 10px' }} disabled={!nom.trim()}>Enregistrer</button>
              </div>
            </form>
          )}
        </div>
      </Popover>
    </span>
  )
}
