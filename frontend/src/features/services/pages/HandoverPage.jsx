import { useState } from 'react'
import { useParams, Link } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { roleMeta } from '../../../shared/lib/roles'
import { useAction } from '../../../shared/components/ToastProvider'
import { useAuth } from '../../auth/hooks/useAuth'
import { usePermissions } from '../../auth/hooks/usePermissions'
import { colorFor, initiales, nomComplet } from '../../notebooks/lib/look'
import { useHandover } from '../hooks/useHandovers'
import { useServices } from '../hooks/useServices'
import { categorie, acces as accesMeta, POSTES } from '../lib/catalogue'
import {
  droits, progression, grouperParService, enAttenteDe, servicesOublies, genererChecklist, estFini,
} from '../lib/passation'
import '../services.css'

const dateCourte = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
const prenom = p => p?.prenom ?? ''

function Personne({ m, legende }) {
  if (!m) return <span style={{ color: 'var(--ink-4)' }}>{legende ? `${legende} : ` : ''}personne</span>
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
      <span className="avatar" style={{ width: 28, height: 28, fontSize: 11, background: colorFor(m.id), color: '#fff' }}>
        {initiales(m.prenom, m.nom, m.email)}
      </span>
      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
        <span style={{ fontSize: 14, fontWeight: 500 }}>{nomComplet(m)}</span>
        {legende && <span style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>{legende}</span>}
      </span>
    </span>
  )
}

/**
 * Une case de validation : faite (avec qui et quand), à faire par moi
 * (bouton), ou en attente de quelqu'un d'autre (texte).
 */
function Case({ fait, par, quand, peut, libelleAction, attente, onToggle, ton }) {
  if (fait) {
    return (
      <button type="button" className={`sv-case fait ${ton}`} disabled={!peut} onClick={onToggle}
              title={peut ? 'Cliquer pour annuler' : undefined}>
        <Icon name="check" size={12} /> {prenom(par)} · {dateCourte(quand)}
      </button>
    )
  }
  if (peut) {
    return <button type="button" className={`sv-case a-faire ${ton}`} onClick={onToggle}>{libelleAction}</button>
  }
  return <span className="sv-case attente">{attente}</span>
}

function Element({ it, h, d, onSet }) {
  const fini = estFini(it)
  const S = h.sortant ? prenom(h.sortant) : 'le sortant'
  const E = prenom(h.entrant) || 'l’entrant'
  const ouverte = h.statut === 'en_cours'

  return (
    <div className={`sv-item ${fini ? 'fini' : ''}`}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 14, color: it.sans_objet ? 'var(--ink-4)' : 'var(--ink)', textDecoration: it.sans_objet ? 'line-through' : 'none' }}>
          {it.label}
        </div>
        {it.detail && <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 2, whiteSpace: 'pre-wrap' }}>{it.detail}</div>}
        {it.sans_objet && <div style={{ fontSize: 12, color: 'var(--ink-4)', marginTop: 2 }}>Sans objet{it.note ? ` — ${it.note}` : ''}</div>}
      </div>

      {!it.sans_objet && (
        <div className="sv-cases">
          {/* Confirmé sans avoir été coché : l'entrant a la main, la case
              « fait » n'apprendrait plus rien. */}
          {!(it.confirme_at && !it.fait_at) && (
            <Case
              fait={Boolean(it.fait_at)} par={it.faiseur} quand={it.fait_at}
              peut={ouverte && d.peutFaire} libelleAction="Marquer fait" attente={`À faire par ${S}`}
              onToggle={() => onSet(it.id, 'fait', !it.fait_at)} ton="sortant"
            />
          )}
          <Case
            fait={Boolean(it.confirme_at)} par={it.confirmeur} quand={it.confirme_at}
            peut={ouverte && d.peutConfirmer} libelleAction="Confirmer : ça marche" attente={`À confirmer par ${E}`}
            onToggle={() => onSet(it.id, 'confirme', !it.confirme_at)} ton="entrant"
          />
        </div>
      )}

      {ouverte && d.pilote && !it.confirme_at && (
        <button type="button" className="sv-icon-btn" style={{ width: 'auto', padding: '0 8px', fontSize: 11.5 }}
                title={it.sans_objet ? 'Remettre dans la checklist' : 'Ce point ne s’applique pas'}
                onClick={() => onSet(it.id, 'sans_objet', !it.sans_objet)}>
          {it.sans_objet ? 'Rétablir' : 'Sans objet'}
        </button>
      )}
    </div>
  )
}

/** Après la clôture : faire suivre les rôles dans l'Oracle. */
function BasculeRoles({ h, onSetRole }) {
  const [roleSortant, setRoleSortant] = useState('chef_de_projet')
  const [envoi, setEnvoi] = useState(false)
  const entrantAJour = h.entrant?.role === h.role_code
  const sortantAJour = !h.sortant || h.sortant.role !== h.role_code
  if (entrantAJour && sortantAJour) {
    return (
      <div style={{ fontSize: 13.5, color: 'var(--ok)', display: 'flex', alignItems: 'center', gap: 6 }}>
        <Icon name="check" size={14} /> Rôles à jour dans l’Oracle : {nomComplet(h.entrant)} est {roleMeta(h.role_code).label.toLowerCase()}.
      </div>
    )
  }

  async function basculer() {
    setEnvoi(true)
    // L'entrant d'abord, et on s'arrête s'il échoue : rétrograder le sortant
    // seul laisserait le poste vide.
    const ok = entrantAJour || await onSetRole(h.entrant.id, h.role_code)
    if (ok && !sortantAJour) await onSetRole(h.sortant.id, roleSortant)
    setEnvoi(false)
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 13.5, color: 'var(--ink-2)' }}>
        Dans l’Oracle, {nomComplet(h.entrant)} est encore « {roleMeta(h.entrant?.role).label} »
        {h.sortant && !sortantAJour && <> et {nomComplet(h.sortant)} « {roleMeta(h.sortant.role).label} »</>}.
        Les droits suivent le rôle : il faut les basculer.
      </div>
      {!sortantAJour && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          Nouveau rôle de {nomComplet(h.sortant)} :
          <select className="field" style={{ width: 'auto' }} value={roleSortant} onChange={e => setRoleSortant(e.target.value)}>
            {POSTES.filter(p => p !== h.role_code).map(p => <option key={p} value={p}>{roleMeta(p).label}</option>)}
          </select>
        </label>
      )}
      <div>
        <button type="button" className="btn-ember" disabled={envoi} onClick={basculer}>
          {envoi ? '…' : `Passer ${prenom(h.entrant)} en ${roleMeta(h.role_code).short.toLowerCase()}`}
        </button>
      </div>
    </div>
  )
}

export default function HandoverPage() {
  const { id } = useParams()
  const { user, role } = useAuth()
  const { can } = usePermissions()
  const gereTout = can('services.manage')
  const api = useHandover(id)
  const { services } = useServices()
  const run = useAction()
  const [abandon, setAbandon] = useState(false)

  if (api.loading) return <div className="px-8 py-6" style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>

  const h = api.handover
  if (api.error || !h) {
    return (
      <div className="px-8 py-6 fade-up">
        <div className="card" style={{ padding: '50px 30px', textAlign: 'center', maxWidth: 460, margin: '40px auto' }}>
          <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 6 }}>Passation introuvable</div>
          <div style={{ fontSize: 14, color: 'var(--ink-3)' }}>Elle n’existe pas, ou elle ne vous concerne pas.</div>
          <Link to="/services" className="btn-ghost" style={{ display: 'inline-block', marginTop: 16, textDecoration: 'none' }}>Services et accès</Link>
        </div>
      </div>
    )
  }

  const d = droits(h, user?.id, { gereTout, monRole: role })
  const items = h.items ?? []
  const p = progression(items)
  const groupes = grouperParService(items)
  const attente = enAttenteDe(items, h, user?.id)
  const oublies = h.statut === 'en_cours' ? servicesOublies(services, h.role_code, items) : []
  const resteAFaire = items.filter(it => !it.sans_objet && !it.fait_at).length
  const resteAConfirmer = items.filter(it => !estFini(it)).length

  const set = (item, champ, valeur) => run(() => api.setItem(item, champ, valeur))

  return (
    <div className="px-8 py-6 fade-up" style={{ maxWidth: 980 }}>
      <Link to="/services" style={{ fontSize: 13, color: 'var(--ink-3)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5, marginBottom: 8 }}>
        <Icon name="arrowL" size={13} /> Services et accès
      </Link>

      <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 6 }}>
        <h1 className="page-title" style={{ fontSize: 28 }}>Passation — {roleMeta(h.role_code).label}</h1>
        {h.statut !== 'en_cours' && (
          <span className="sv-badge" style={{ background: h.statut === 'terminee' ? 'var(--tint-ok)' : 'var(--paper-2)', color: h.statut === 'terminee' ? 'var(--ok)' : 'var(--ink-3)' }}>
            {h.statut === 'terminee' ? `Clôturée le ${dateCourte(h.cloturee_at)}` : 'Abandonnée'}
          </span>
        )}
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap', marginBottom: 18 }}>
        <Personne m={h.sortant} legende="transmet" />
        <Icon name="arrowR" size={16} />
        <Personne m={h.entrant} legende="reprend" />
        {h.date_prise_fonction && (
          <span style={{ fontSize: 13, color: 'var(--ink-3)', marginLeft: 8 }}>
            Prise de fonction le {new Date(h.date_prise_fonction + 'T00:00:00').toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}
          </span>
        )}
        {h.guide_url && (
          <a href={h.guide_url} target="_blank" rel="noreferrer noopener" className="btn-ghost"
             style={{ fontSize: 12.5, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 5, marginLeft: 'auto' }}>
            Page de passation <Icon name="external" size={12} />
          </a>
        )}
      </div>

      <div className="card" style={{ padding: 16, marginBottom: 16 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 15, fontWeight: 600 }}>{p.finis} / {p.total} validés</span>
          {h.statut === 'en_cours' && !p.complet && (
            <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
              {resteAFaire > 0 && `${resteAFaire} à faire par ${h.sortant ? prenom(h.sortant) : 'le sortant'}`}
              {resteAFaire > 0 && resteAConfirmer > 0 && ' · '}
              {resteAConfirmer > 0 && `${resteAConfirmer} à confirmer par ${prenom(h.entrant)}`}
            </span>
          )}
        </div>
        <div className="bar"><i style={{ width: `${Math.round(p.ratio * 100)}%`, background: p.complet ? 'var(--ok)' : 'var(--ember)' }} /></div>
        <div style={{ fontSize: 12.5, color: 'var(--ink-3)', marginTop: 10 }}>
          Chaque ligne se valide à deux : {h.sortant ? prenom(h.sortant) : 'le sortant'} la marque faite,
          {' '}{prenom(h.entrant)} confirme que ça marche de son côté. Une confirmation met le registre des services à jour.
        </div>
      </div>

      {attente.length > 0 && (
        <div className="sv-attente">
          <Icon name="bell" size={15} />
          {d.estEntrant
            ? `${attente.length} élément${attente.length > 1 ? 's' : ''} à confirmer : vérifiez que vous avez bien la main, puis confirmez.`
            : `${attente.length} élément${attente.length > 1 ? 's' : ''} à faire de votre côté.`}
        </div>
      )}

      {oublies.length > 0 && d.pilote && (
        <div className="sv-attente" style={{ background: 'var(--paper-2)', color: 'var(--ink-2)' }}>
          <Icon name="plus" size={14} />
          <span style={{ flex: 1 }}>
            {oublies.length} service{oublies.length > 1 ? 's' : ''} ajouté{oublies.length > 1 ? 's' : ''} au registre depuis le lancement :
            {' '}{oublies.map(s => s.name).join(', ')}.
          </span>
          <button type="button" className="btn-ghost" style={{ fontSize: 12.5 }}
                  onClick={() => run(() => api.addItems(
                    genererChecklist(oublies, { poste: h.role_code, sortant: h.sortant, entrant: h.entrant })
                      .filter(it => it.service_id)
                  ), { succes: 'Checklist complétée' })}>
            Les ajouter à la checklist
          </button>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {groupes.map((g, i) => {
          const s = g.service
          const a = s ? accesMeta(s.acces) : null
          return (
            <section key={`${g.service_id ?? 'general'}-${i}`} className="card" style={{ overflow: 'hidden' }}>
              <div className="sv-groupe-head">
                <span style={{ fontSize: 17 }}>{s ? categorie(s.categorie).icone : '🔐'}</span>
                <span style={{ fontWeight: 600, fontSize: 14, flex: 1 }}>{s ? s.name : g.service_id ? 'Service retiré du registre' : 'Coffre Bitwarden'}</span>
                {a && <span className="sv-badge" style={{ background: a.bg, color: a.fg }}>{a.court}</span>}
                {s?.url && (
                  <a href={s.url} target="_blank" rel="noreferrer noopener" className="sv-icon-btn" title="Ouvrir le service" aria-label={`Ouvrir ${s.name}`}>
                    <Icon name="external" size={13} />
                  </a>
                )}
              </div>
              {g.items.map(it => <Element key={it.id} it={it} h={h} d={d} onSet={set} />)}
            </section>
          )
        })}
        {items.length === 0 && (
          <div className="card" style={{ padding: 30, textAlign: 'center', fontSize: 13.5, color: 'var(--ink-3)' }}>
            Checklist vide : le registre du poste ne contenait aucun service au lancement.
          </div>
        )}
      </div>

      <section className="card" style={{ padding: 16, marginTop: 18 }}>
        {h.statut === 'en_cours' ? (
          d.pilote ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ flex: 1, fontSize: 13.5, color: p.complet ? 'var(--ok)' : 'var(--ink-3)' }}>
                {p.complet
                  ? 'Tout est confirmé : la passation peut être clôturée.'
                  : `On clôture quand tout est confirmé par ${prenom(h.entrant)} (ou écarté comme sans objet).`}
              </span>
              {abandon ? (
                <button type="button" className="btn-ghost" style={{ color: 'var(--bad)', borderColor: 'var(--bad)', fontSize: 12.5 }}
                        onClick={() => run(() => api.setStatus('annulee'), { succes: 'Passation abandonnée' })}>
                  Confirmer l’abandon
                </button>
              ) : (
                <button type="button" className="btn-ghost" style={{ fontSize: 12.5 }} onClick={() => setAbandon(true)}>Abandonner</button>
              )}
              <button type="button" className="btn-ember" disabled={!p.complet}
                      onClick={() => run(() => api.setStatus('terminee'), { succes: 'Passation clôturée' })}>
                Clôturer la passation
              </button>
            </div>
          ) : (
            <span style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>
              La passation sera clôturée par {h.sortant ? prenom(h.sortant) : 'le bureau'} une fois tout confirmé.
            </span>
          )
        ) : h.statut === 'terminee' ? (
          can('members.set_role')
            ? <BasculeRoles h={h} onSetRole={(m, r) => run(() => api.setRole(m, r), { succes: 'Rôle mis à jour' })} />
            : <span style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>Passation clôturée. Le bureau met à jour les rôles dans l’Oracle.</span>
        ) : (
          <span style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>Passation abandonnée : rien n’a été modifié au-delà des cases déjà confirmées.</span>
        )}
      </section>
    </div>
  )
}
