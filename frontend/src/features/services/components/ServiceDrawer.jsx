import { useState, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../../shared/lib/icons'
import { roleMeta } from '../../../shared/lib/roles'
import { useAction } from '../../../shared/components/ToastProvider'
import { useDismiss } from '../../notebooks/components/Popover'
import { colorFor, initiales, nomComplet } from '../../notebooks/lib/look'
import { useServiceEvents } from '../hooks/useServices'
import {
  CATEGORIES, ACCES, NIVEAUX, POSTES, acces as accesMeta, niveau as niveauMeta, horsPoste,
} from '../lib/catalogue'

const VIDE = {
  name: '', url: '', categorie: 'outils', role_code: null, acces: 'nominatif', coffre: '',
  double_auth: '', procedure: '', identifiant: '', cout_annuel: '', renouvellement: '', notes: '',
}

const versFormulaire = s => {
  const f = { ...VIDE }
  for (const k of Object.keys(VIDE)) if (s?.[k] != null) f[k] = s[k]
  return f
}

function Champ({ label, aide, children }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span style={{ fontSize: 12, fontWeight: 500, color: 'var(--ink-2)' }}>{label}</span>
      {children}
      {aide && <span style={{ fontSize: 11.5, color: 'var(--ink-4)', lineHeight: 1.4 }}>{aide}</span>}
    </label>
  )
}

function Avatar({ m, externe, size = 26 }) {
  return (
    <span className="avatar" style={{
      width: size, height: size, fontSize: size * 0.4,
      background: m ? colorFor(m.id) : 'var(--paper-2)', color: m ? '#fff' : 'var(--ink-3)',
      border: m ? 'none' : '1px dashed var(--line-2)',
    }}>
      {m ? initiales(m.prenom, m.nom, m.email) : (externe?.[0] ?? '?').toUpperCase()}
    </span>
  )
}

/** Une ligne de titulaire : qui, à quel niveau, depuis quand. */
function Titulaire({ t, service, peutGerer, onNiveau, onRetirer }) {
  const hp = horsPoste(t, service)
  const nom = t.membre ? nomComplet(t.membre) : t.titulaire_externe
  return (
    <div className="sv-titulaire">
      <Avatar m={t.membre} externe={t.titulaire_externe} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13.5, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {nom}
          {t.membre ? (
            <span style={{ fontSize: 11, color: roleMeta(t.membre.role).fg }}>{roleMeta(t.membre.role).short}</span>
          ) : (
            <span style={{ fontSize: 11, color: 'var(--ink-4)' }}>extérieur</span>
          )}
          {hp && (
            <span className="sv-chip-warn" title="N'occupe pas le poste qui répond de ce service : à vérifier lors d'une passation.">
              hors poste
            </span>
          )}
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>
          depuis le {new Date(t.depuis + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}
        </div>
      </div>
      {service.acces !== 'physique' && (
        peutGerer ? (
          <select className="field" style={{ width: 132, fontSize: 12, padding: '4px 6px' }}
                  value={t.niveau} onChange={e => onNiveau(e.target.value)} aria-label={`Niveau d'accès de ${nom}`}>
            {NIVEAUX.map(n => <option key={n.code} value={n.code}>{n.label}</option>)}
          </select>
        ) : (
          <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{niveauMeta(t.niveau).label}</span>
        )
      )}
      {peutGerer && (
        <button type="button" className="sv-icon-btn" onClick={onRetirer} title="Retirer l'accès" aria-label={`Retirer l'accès de ${nom}`}>
          <Icon name="x" size={13} />
        </button>
      )}
    </div>
  )
}

function AjoutTitulaire({ service, members, onAjouter }) {
  const [qui, setQui] = useState('')
  const [externe, setExterne] = useState('')
  const [niveau, setNiveau] = useState('utilisateur')
  const deja = new Set((service.titulaires ?? []).map(t => t.profile_id).filter(Boolean))
  // Les titulaires du poste d'abord : c'est presque toujours à eux qu'on donne l'accès.
  const tries = [...members].sort((a, b) =>
    Number(b.role === service.role_code) - Number(a.role === service.role_code)
    || (a.nom ?? '').localeCompare(b.nom ?? '', 'fr'))
  const estExterne = qui === '__externe'
  const pret = estExterne ? externe.trim() : qui

  async function valider(e) {
    e.preventDefault()
    if (!pret) return
    const ok = await onAjouter(estExterne ? { externe } : { profileId: qui }, niveau)
    if (ok !== undefined) { setQui(''); setExterne('') }
  }

  return (
    <form onSubmit={valider} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
      <select className="field" style={{ flex: 1, minWidth: 170, fontSize: 12.5 }} value={qui} onChange={e => setQui(e.target.value)}
              aria-label="Membre à qui donner l'accès">
        <option value="">{service.acces === 'physique' ? 'Remis à…' : 'Donner l’accès à…'}</option>
        {tries.filter(m => !deja.has(m.id)).map(m => (
          <option key={m.id} value={m.id}>
            {nomComplet(m)}{m.role === service.role_code ? ` — ${roleMeta(m.role).short}` : ''}
          </option>
        ))}
        <option value="__externe">Personne extérieure…</option>
      </select>
      {estExterne && (
        <input className="field" style={{ flex: 1, minWidth: 150, fontSize: 12.5 }} placeholder="Ex. Cabinet comptable, ancien trésorier"
               value={externe} onChange={e => setExterne(e.target.value)} autoFocus />
      )}
      {service.acces !== 'physique' && (
        <select className="field" style={{ width: 132, fontSize: 12.5 }} value={niveau} onChange={e => setNiveau(e.target.value)} aria-label="Niveau d'accès">
          {NIVEAUX.map(n => <option key={n.code} value={n.code}>{n.label}</option>)}
        </select>
      )}
      <button type="submit" className="btn-ember" disabled={!pret} style={{ fontSize: 12.5 }}>Ajouter</button>
    </form>
  )
}

function phrase(e) {
  const qui = e.auteur ? `${e.auteur.prenom ?? ''} ${e.auteur.nom ?? ''}`.trim() : 'Quelqu’un'
  const cible = e.membre ? `${e.membre.prenom ?? ''} ${e.membre.nom ?? ''}`.trim() : (e.titulaire_externe || 'une personne')
  if (e.action === 'ajout') return `${qui} a donné l’accès à ${cible}${e.niveau ? ` (${niveauMeta(e.niveau).label.toLowerCase()})` : ''}`
  if (e.action === 'retrait') return `${qui} a retiré l’accès de ${cible}`
  return `${qui} a passé ${cible} en ${niveauMeta(e.niveau).label.toLowerCase()}`
}

/**
 * Fiche d'un service : ce que c'est, comment l'accès se transmet, qui le
 * détient, et l'historique des accès. Sert aussi à la création.
 */
export default function ServiceDrawer({ service, initial, members, monRole, gereTout, api, onClose, onCreated }) {
  const creation = !service
  const peutGerer = creation || gereTout || Boolean(service.role_code && service.role_code === monRole)
  const [f, setF] = useState(() => versFormulaire(service ?? { ...initial, role_code: initial?.role_code ?? (gereTout ? null : monRole) }))
  const [envoi, setEnvoi] = useState(false)
  const [supprimer, setSupprimer] = useState(false)
  const [version, setVersion] = useState(0)
  const run = useAction()
  const ref = useRef(null)
  useDismiss(ref, onClose, true)
  const { events } = useServiceEvents(service?.id, version)

  const set = (k, v) => setF(p => ({ ...p, [k]: v }))
  const modifie = creation || JSON.stringify(f) !== JSON.stringify(versFormulaire(service))
  const a = accesMeta(f.acces)
  const postes = gereTout ? POSTES : POSTES.filter(p => p === monRole)

  async function enregistrer(e) {
    e.preventDefault()
    if (!f.name.trim() || envoi) return
    setEnvoi(true)
    if (creation) {
      const s = await run(() => api.create(f), { succes: `« ${f.name.trim()} » ajouté` })
      setEnvoi(false)
      if (s) onCreated?.(s)
    } else {
      await run(() => api.update(service.id, f), { succes: 'Fiche enregistrée' })
      setEnvoi(false)
    }
  }

  const apresAcces = () => setVersion(v => v + 1)

  // Rendu dans <body> : les pages ont une animation d'entrée qui laisse un
  // transform sur leur conteneur, et un élément « fixed » se calerait alors
  // sur la page au lieu de l'écran.
  return createPortal(
    <div className="sv-overlay">
      <aside ref={ref} className="sv-drawer" role="dialog" aria-label={creation ? 'Nouveau service' : service.name}>
        <div className="sv-drawer-head">
          <span style={{ fontSize: 15, fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {creation ? 'Nouveau service' : service.name}
          </span>
          {!creation && service.url && (
            <a href={service.url} target="_blank" rel="noreferrer noopener" className="btn-ghost"
               style={{ fontSize: 12.5, padding: '4px 10px', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              Ouvrir <Icon name="external" size={12} />
            </a>
          )}
          <button type="button" className="sv-icon-btn" onClick={onClose} aria-label="Fermer"><Icon name="x" size={15} /></button>
        </div>

        <div className="sv-drawer-body">
          {peutGerer && (
            <div className="sv-secret">
              <Icon name="shield" size={15} />
              <span>
                <strong>Aucun mot de passe ici.</strong> Il va dans le coffre Bitwarden de la JuMP ;
                cette fiche dit seulement <em>où</em> le trouver.
              </span>
            </div>
          )}

          <form onSubmit={enregistrer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <fieldset disabled={!peutGerer} style={{ border: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Champ label="Nom">
                <input className="field" value={f.name} onChange={e => set('name', e.target.value)} placeholder="Ex. Banque en ligne" autoFocus={creation} />
              </Champ>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Champ label="Poste qui en répond">
                  <select className="field" value={f.role_code ?? ''} onChange={e => set('role_code', e.target.value || null)}>
                    {gereTout && <option value="">Transverse (aucun poste)</option>}
                    {postes.map(p => <option key={p} value={p}>{roleMeta(p).label}</option>)}
                  </select>
                </Champ>
                <Champ label="Catégorie">
                  <select className="field" value={f.categorie} onChange={e => set('categorie', e.target.value)}>
                    {CATEGORIES.map(c => <option key={c.code} value={c.code}>{c.icone} {c.label}</option>)}
                  </select>
                </Champ>
              </div>

              <Champ label="Comment l’accès se transmet" aide={a.aide}>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {ACCES.map(x => (
                    <button key={x.code} type="button" onClick={() => set('acces', x.code)}
                            className="sv-choice" aria-pressed={f.acces === x.code}
                            style={f.acces === x.code ? { background: x.bg, color: x.fg, borderColor: `color-mix(in srgb, ${x.fg} 35%, transparent)` } : undefined}>
                      {x.label}
                    </button>
                  ))}
                </div>
              </Champ>

              {f.acces !== 'physique' && (
                <Champ label="Lien">
                  <input className="field" type="url" value={f.url} onChange={e => set('url', e.target.value)} placeholder="https://…" />
                </Champ>
              )}

              {f.acces === 'partage' && (
                <>
                  <Champ label="Identifiant de connexion" aide="Seulement s’il n’est pas secret (une adresse mail, un numéro SIRET…).">
                    <input className="field" value={f.identifiant} onChange={e => set('identifiant', e.target.value)} autoComplete="off" />
                  </Champ>
                  <Champ label="Où est le mot de passe" aide="L’emplacement dans Bitwarden — jamais le mot de passe lui-même.">
                    <input className="field" value={f.coffre} onChange={e => set('coffre', e.target.value)}
                           placeholder="Bitwarden › Trésorerie › impots.gouv" autoComplete="off" />
                  </Champ>
                </>
              )}

              {f.acces !== 'physique' && (
                <Champ label="Double authentification" aide="Où arrivent les codes : sur quel téléphone, quelle appli. C’est ce qui bloque les passations.">
                  <input className="field" value={f.double_auth} onChange={e => set('double_auth', e.target.value)}
                         placeholder="Ex. SMS au téléphone du trésorier, appli Bitwarden Authenticator" />
                </Champ>
              )}

              <Champ label={f.acces === 'physique' ? 'Où il se trouve, comment le remettre' : 'Comment donner et retirer l’accès'}>
                <textarea className="field" rows={3} style={{ resize: 'vertical' }} value={f.procedure} onChange={e => set('procedure', e.target.value)}
                          placeholder={f.acces === 'physique' ? 'Ex. Dans le coffre du local, clé chez le trésorier.' : 'Ex. Paramètres › Utilisateurs › Inviter, puis retirer l’ancien.'} />
              </Champ>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Champ label="Coût annuel (€)">
                  <input className="field" inputMode="decimal" value={f.cout_annuel ?? ''} onChange={e => set('cout_annuel', e.target.value)} placeholder="0" />
                </Champ>
                <Champ label="Prochaine échéance">
                  <input className="field" type="date" value={f.renouvellement ?? ''} onChange={e => set('renouvellement', e.target.value)} />
                </Champ>
              </div>

              <Champ label="Notes">
                <textarea className="field" rows={2} style={{ resize: 'vertical' }} value={f.notes} onChange={e => set('notes', e.target.value)} />
              </Champ>
            </fieldset>

            {peutGerer && modifie && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                {!creation && <button type="button" className="btn-ghost" onClick={() => setF(versFormulaire(service))}>Annuler</button>}
                <button type="submit" className="btn-ember" disabled={!f.name.trim() || envoi}>
                  {envoi ? '…' : creation ? 'Ajouter le service' : 'Enregistrer'}
                </button>
              </div>
            )}
          </form>

          {!creation && (
            <section style={{ marginTop: 22 }}>
              <div className="sv-section-title">
                {service.acces === 'physique' ? 'Détenu par' : 'Qui a accès'} · {(service.titulaires ?? []).length}
              </div>
              {(service.titulaires ?? []).length === 0 && (
                <div style={{ fontSize: 13, color: 'var(--ink-4)', padding: '4px 0' }}>Personne pour l’instant.</div>
              )}
              {(service.titulaires ?? []).map(t => (
                <Titulaire
                  key={t.id} t={t} service={service} peutGerer={peutGerer}
                  onNiveau={n => run(async () => { await api.updateAccess(t.id, { niveau: n }); apresAcces() })}
                  onRetirer={() => run(async () => { await api.removeAccess(t.id); apresAcces() },
                                       { succes: 'Accès retiré' })}
                />
              ))}
              {peutGerer && (
                <AjoutTitulaire
                  service={service}
                  members={members}
                  onAjouter={(qui, niveau) => run(async () => { await api.addAccess(service.id, { ...qui, niveau }); apresAcces(); return true },
                                                  { succes: 'Accès ajouté' })}
                />
              )}
            </section>
          )}

          {!creation && events.length > 0 && (
            <section style={{ marginTop: 22 }}>
              <div className="sv-section-title">Historique des accès</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {events.map(e => (
                  <div key={e.id} style={{ fontSize: 12.5, color: 'var(--ink-2)', display: 'flex', gap: 8 }}>
                    <span style={{ color: 'var(--ink-4)', whiteSpace: 'nowrap', minWidth: 74 }}>
                      {new Date(e.occurred_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })}
                    </span>
                    <span>{phrase(e)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {!creation && peutGerer && (
            <section style={{ marginTop: 26, paddingTop: 14, borderTop: '1px solid var(--line)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn-ghost" style={{ fontSize: 12.5 }}
                      onClick={() => run(async () => { await api.update(service.id, { archived: true }); onClose() },
                                         { succes: 'Service archivé' })}>
                Archiver (on ne l’utilise plus)
              </button>
              {supprimer ? (
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5, color: 'var(--bad)', borderColor: 'var(--bad)' }}
                        onClick={() => run(async () => { await api.remove(service.id); onClose() }, { succes: 'Service supprimé' })}>
                  Confirmer la suppression
                </button>
              ) : (
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5, color: 'var(--bad)' }} onClick={() => setSupprimer(true)}>
                  Supprimer
                </button>
              )}
            </section>
          )}
        </div>
      </aside>
    </div>,
    document.body
  )
}
