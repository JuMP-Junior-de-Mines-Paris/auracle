import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../../shared/lib/icons'
import { channelMeta } from '../../../shared/lib/prospect'
import { ficheEntreprise } from '../hooks/useAnnuaire'
import { NIVEAU_COURT, deNom, secteurLabel } from '../lib/annuaire'

const STATUT_MISSION = { draft: 'En préparation', active: 'En cours', completed: 'Terminée', archived: 'Archivée' }
const fr = n => Number(n ?? 0).toLocaleString('fr-FR')
const jour = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })
const personnes = n => `${fr(n)} personne${n > 1 ? 's' : ''}`

function Section({ titre, children }) {
  return (
    <section>
      <div className="ent-titre">{titre}</div>
      {children}
    </section>
  )
}

/**
 * La fiche d'une entreprise (entreprise_fiche, 031) : ce que la JuMP y a
 * déjà fait, qui s'en occupe en ce moment, et à qui écrire.
 *
 *   nb               fiches de l'entreprise retenues par les filtres de l'écran
 *   onOuvrirContact  (id) ouvre le volet d'une personne par-dessus
 */
export default function EntrepriseDrawer({ groupe, nb, onClose, onVoirPersonnes, onVerser, onOuvrirContact }) {
  const [fiche, setFiche] = useState(null)
  const [erreur, setErreur] = useState(null)

  // Le parent donne key={groupe} : une autre entreprise, un autre volet.
  useEffect(() => {
    let vivant = true
    ficheEntreprise(groupe)
      .then(f => { if (vivant) setFiche(f) })
      .catch(e => { if (vivant) setErreur(e.message) })
    return () => { vivant = false }
  }, [groupe])

  const enCours = (fiche?.missions ?? []).filter(m => m.statut === 'active' || m.statut === 'draft')
  const passees = (fiche?.missions ?? []).filter(m => m.statut !== 'active' && m.statut !== 'draft')
  const rienEnCours = fiche && !fiche.suivis.length && !fiche.campagnes.length && !fiche.approches.length

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, display: 'flex', justifyContent: 'flex-end', background: 'rgba(26,22,20,.18)' }}
         onClick={onClose}>
      <div className="fade-up" role="dialog" aria-label={`Entreprise ${groupe}`}
           style={{ height: '100%', width: 480, maxWidth: '100vw', display: 'flex', flexDirection: 'column', background: 'var(--surface)', borderLeft: '1px solid var(--line)' }}
           onClick={e => e.stopPropagation()}>
        <div style={{ padding: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--line)' }}>
          <div style={{ lineHeight: 1.3, minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 17 }}>{groupe}</div>
            <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2 }}>
              {fiche ? [secteurLabel(fiche.secteur), `${fr(fiche.nb_fiches)} fiches dans l’annuaire`].join(' · ') : 'Chargement…'}
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="an-icone"><Icon name="x" size={16} /></button>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 20 }}>
          {erreur && <div style={{ color: 'var(--bad)', fontSize: 13 }}>{erreur}</div>}
          {fiche && (
            <>
              <div className="ent-chiffres">
                <div className="ent-chiffre"><strong>{fr(fiche.nb_prospectables)}</strong><span>prospectables</span></div>
                <div className="ent-chiffre"><strong>{fr(fiche.nb_decideurs)}</strong><span>décideurs</span></div>
                <div className="ent-chiffre"><strong>{fr(fiche.nb_approches)}</strong><span>approche{fiche.nb_approches > 1 ? 's' : ''} enregistrée{fiche.nb_approches > 1 ? 's' : ''}</span></div>
              </div>

              {enCours.map(m => (
                <div key={m.id} className="an-alerte" role="status">
                  <div className="an-alerte-titre"><Icon name="briefcase" size={13} /> Mission {m.statut === 'draft' ? 'en préparation' : 'en cours'} : « {m.titre} »</div>
                  <div>
                    {m.chef ? `Chef de projet : ${m.chef}. ` : ''}Voyez avec l’équipe de la mission avant d’écrire à quelqu’un de chez {groupe}.
                  </div>
                </div>
              ))}

              <Section titre="Avec la JuMP">
                {passees.length === 0 && enCours.length === 0 && (
                  <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Jamais cliente de la JuMP.</div>
                )}
                {passees.map(m => (
                  <div key={m.id} className="ent-ligne">
                    <span className="an-client">{STATUT_MISSION[m.statut] ?? m.statut}</span>
                    <span style={{ fontWeight: 500 }}>{m.titre}</span>
                    <span style={{ color: 'var(--ink-3)', fontSize: 12 }}>
                      {[m.client !== groupe && m.client, (m.debut || m.creee) && new Date(m.debut || m.creee).getFullYear()].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                ))}
              </Section>

              <Section titre="Qui s’en occupe">
                {rienEnCours && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Personne n’a encore approché cette entreprise.</div>}
                {fiche.suivis.map(s => (
                  <div key={s.par_id ?? 'x'} className="ent-ligne">
                    <Icon name="user" size={12} /> <span><strong>{s.par ?? 'Un ancien membre'}</strong> suit {personnes(s.nb)}</span>
                  </div>
                ))}
                {/* Les campagnes illisibles arrivent déjà fondues par membre (031). */}
                {fiche.campagnes.map((c, i) => {
                  const qui = c.par ?? 'un ancien membre'
                  return (
                    <div key={c.id ?? `c${i}`} className="ent-ligne">
                      <Icon name="bookmark" size={12} />
                      <span>
                        {c.nom ? <>Campagne « {c.nom} »</> : c.nb_campagnes > 1 ? `${c.nb_campagnes} campagnes` : 'Une campagne'}{' '}
                        {deNom(qui).slice(0, -qui.length)}<strong>{qui}</strong> : {personnes(c.nb)}
                      </span>
                    </div>
                  )
                })}
                {fiche.approches.length > 0 && (
                  <div style={{ marginTop: fiche.suivis.length || fiche.campagnes.length ? 8 : 0 }}>
                    {fiche.approches.map((a, i) => (
                      <div key={i} className="ent-ligne" style={{ fontSize: 12.5 }}>
                        <span style={{ color: 'var(--ink-3)', width: 92, flexShrink: 0 }}>{jour(a.quand)}</span>
                        <span>
                          {a.par ?? 'Un ancien membre'} →{' '}
                          <button type="button" className="an-lien" onClick={() => onOuvrirContact(a.contact_id)}>{a.prenom} {a.nom}</button>
                          <span style={{ color: 'var(--ink-3)' }}> · {channelMeta(a.canal).label}</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section titre="À qui écrire">
                {fiche.personnes.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>Aucune fiche prospectable.</div>}
                {fiche.personnes.map(p => (
                  <div key={p.id} className="ent-ligne" style={{ alignItems: 'center' }}>
                    <div style={{ flex: 1, minWidth: 0, lineHeight: 1.3 }}>
                      <button type="button" className="an-lien" style={{ fontWeight: 500 }} onClick={() => onOuvrirContact(p.id)}>
                        {p.prenom} {p.nom}
                      </button>
                      {(p.niveau === 'dirigeant' || p.niveau === 'directeur') && <span className="an-niveau">{NIVEAU_COURT[p.niveau]}</span>}
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {[p.titre_poste, p.annee && `Promo ${p.annee}`].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    {p.linkedin && (
                      <a href={p.linkedin} target="_blank" rel="noopener noreferrer" className="an-linkedin" aria-label={`LinkedIn de ${p.prenom} ${p.nom}`}>in</a>
                    )}
                  </div>
                ))}
              </Section>

              {fiche.libelles.length > 1 && (
                <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>
                  Regroupe : {fiche.libelles.map(l => `${l.nom} (${fr(l.nb)})`).join(', ')}{fiche.libelles.length >= 6 ? '…' : ''}
                </div>
              )}
            </>
          )}
        </div>

        <div style={{ padding: 16, display: 'flex', gap: 8, borderTop: '1px solid var(--line)' }}>
          <button type="button" className="btn-ghost" style={{ flex: 1 }} onClick={onVoirPersonnes}>
            Voir {nb > 1 ? `les ${fr(nb)} personnes` : 'la personne'}
          </button>
          <button type="button" className="btn-ember flex items-center gap-1.5" style={{ flex: 1, justifyContent: 'center' }} onClick={onVerser}>
            <Icon name="bookmark" size={13} /> Verser dans une campagne
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
