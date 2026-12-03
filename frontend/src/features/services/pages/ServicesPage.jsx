import { useState, useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { roleMeta } from '../../../shared/lib/roles'
import { useAuth } from '../../auth/hooks/useAuth'
import { usePermissions } from '../../auth/hooks/usePermissions'
import { useMembers } from '../../members/hooks/useMembers'
import { colorFor, initiales, nomComplet } from '../../notebooks/lib/look'
import { normalize } from '../../notebooks/lib/blocks'
import { useServices } from '../hooks/useServices'
import { useHandoversEnCours } from '../hooks/useHandovers'
import ServiceDrawer from '../components/ServiceDrawer'
import LancerPassation from '../components/LancerPassation'
import { progression } from '../lib/passation'
import {
  POSTES, SUGGESTIONS, categorie, acces as accesMeta, echeanceProche, horsPoste, alertes, domaine,
} from '../lib/catalogue'
import '../services.css'

const CLE_BITWARDEN = 'services:bitwarden-lu'

function lireVu() {
  try { return localStorage.getItem(CLE_BITWARDEN) === '1' } catch { return false }
}

/** Comment ranger les mots de passe — affiché tant qu'on ne l'a pas fermé. */
function GuideBitwarden({ onFermer }) {
  return (
    <div className="card sv-guide">
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <Icon name="shield" size={16} />
        <strong style={{ fontSize: 14, flex: 1 }}>Les mots de passe vont dans Bitwarden, pas ici</strong>
        <button type="button" className="sv-icon-btn" onClick={onFermer} aria-label="Fermer le guide"><Icon name="x" size={13} /></button>
      </div>
      <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: 'var(--ink-2)', lineHeight: 1.6, listStyle: 'decimal' }}>
        <li>Une <strong>organisation JuMP</strong> sur Bitwarden, administrée par le respo info et la présidence.</li>
        <li>Une <strong>collection par poste</strong> : « Trésorerie », « Présidence », « Communication »…</li>
        <li>À la passation : ajouter l’entrant à la collection de son poste, retirer le sortant, puis <strong>changer les mots de passe partagés</strong>.</li>
      </ol>
      <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 8 }}>
        Chaque fiche ci-dessous dit où trouver le secret (« Bitwarden › Trésorerie › impots.gouv »), qui a accès et comment le transmettre.
      </div>
    </div>
  )
}

function Avatars({ titulaires, service }) {
  if (!titulaires.length) return <span style={{ fontSize: 12, color: 'var(--ink-4)' }}>personne</span>
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center' }}>
      {titulaires.slice(0, 4).map((t, i) => {
        const m = t.membre
        const hp = horsPoste(t, service)
        return (
          <span key={t.id} className="avatar"
                title={`${m ? nomComplet(m) : t.titulaire_externe}${hp ? ' — hors poste' : ''}`}
                style={{
                  width: 24, height: 24, fontSize: 9.5, marginLeft: i ? -6 : 0,
                  background: m ? colorFor(m.id) : 'var(--paper-2)', color: m ? '#fff' : 'var(--ink-3)',
                  border: `2px solid ${hp ? 'var(--warn)' : 'var(--surface)'}`,
                }}>
            {m ? initiales(m.prenom, m.nom, m.email) : (t.titulaire_externe?.[0] ?? '?').toUpperCase()}
          </span>
        )
      })}
      {titulaires.length > 4 && <span style={{ fontSize: 11.5, color: 'var(--ink-3)', marginLeft: 4 }}>+{titulaires.length - 4}</span>}
    </span>
  )
}

function LigneService({ s, onOpen }) {
  const c = categorie(s.categorie)
  const a = accesMeta(s.acces)
  const ech = echeanceProche(s.renouvellement)
  const al = alertes(s)
  return (
    <button type="button" className="sv-row" onClick={() => onOpen(s.id)}>
      <span style={{ fontSize: 18, width: 26, textAlign: 'center', flexShrink: 0 }}>{c.icone}</span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 14, fontWeight: 500, color: 'var(--ink)' }}>{s.name}</span>
        <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: 'var(--ink-4)', marginTop: 1 }}>
          {s.url && <span>{domaine(s.url)}</span>}
          {s.acces === 'partage' && s.coffre && <span>🔐 {s.coffre}</span>}
          {al.map(x => <span key={x.code} style={{ color: 'var(--warn)' }}>⚠ {x.label}</span>)}
          {ech && <span style={{ color: ech.urgent ? 'var(--bad)' : 'var(--warn)' }}>⏰ {ech.label}</span>}
        </span>
      </span>
      <span className="sv-badge" style={{ background: a.bg, color: a.fg }}>{a.court}</span>
      <Avatars titulaires={s.titulaires ?? []} service={s} />
    </button>
  )
}

/**
 * Services et accès : ce que chaque poste utilise, qui y a accès, comment
 * on le transmet. Première brique de la passation.
 */
export default function ServicesPage() {
  const { user, role } = useAuth()
  const { can } = usePermissions()
  const gereTout = can('services.manage')
  const { members } = useMembers()
  const api = useServices()
  const passations = useHandoversEnCours()
  const navigate = useNavigate()
  const run = useAction()
  const [lancer, setLancer] = useState(null)   // poste dont on prépare la passation
  const [q, setQ] = useState('')
  const [ouvert, setOuvert] = useState(null)   // { id } ou { nouveau: valeurs initiales }
  const [guideVu, setGuideVu] = useState(lireVu)
  // Postes encore vides qu'on veut préparer (bureau, respo info) : ils
  // apparaissent avec leurs suggestions.
  const [postesEnPlus, setPostesEnPlus] = useState([])

  const terme = normalize(q).trim()
  const visibles = useMemo(() => api.services.filter(s =>
    !terme || normalize(`${s.name} ${s.url ?? ''} ${s.notes ?? ''} ${roleMeta(s.role_code).label}`).includes(terme)
  ), [api.services, terme])

  const mesAcces = useMemo(
    () => api.services.filter(s => (s.titulaires ?? []).some(t => t.profile_id === user?.id)),
    [api.services, user?.id]
  )

  // Un groupe par poste qui a des services, plus le sien même vide (pour
  // les suggestions). Les services sans poste ferment la marche.
  const groupes = useMemo(() => {
    const postes = POSTES.filter(p => p === role || postesEnPlus.includes(p) || visibles.some(s => s.role_code === p))
    const out = postes.map(p => ({ poste: p, services: visibles.filter(s => s.role_code === p) }))
    const transverses = visibles.filter(s => !s.role_code || !POSTES.includes(s.role_code))
    if (transverses.length) out.push({ poste: null, services: transverses })
    return out
  }, [visibles, role, postesEnPlus])

  const postesAbsents = POSTES.filter(p => !groupes.some(g => g.poste === p))

  const peutGererPoste = p => gereTout || (p && p === role)
  const service = ouvert?.id ? api.services.find(s => s.id === ouvert.id) : null
  const passationDe = p => passations.handovers.find(h => h.role_code === p)

  async function demarrer(params) {
    const id = await run(() => passations.start(params), { succes: 'Passation lancée' })
    if (id) { setLancer(null); navigate(`/passations/${id}`) }
  }

  function fermerGuide() {
    setGuideVu(true)
    try { localStorage.setItem(CLE_BITWARDEN, '1') } catch { /* navigation privée */ }
  }

  return (
    <div className="px-8 py-6 fade-up">
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 4 }}>
        <h1 className="page-title">Services et accès</h1>
        {(gereTout || role) && (
          <button className="btn-ember flex items-center gap-1.5" onClick={() => setOuvert({ nouveau: {} })}>
            <Icon name="plus" size={13} /> Ajouter un service
          </button>
        )}
      </div>
      <p style={{ fontSize: 13, color: 'var(--ink-3)', marginBottom: 18, maxWidth: '72ch' }}>
        Ce que chaque poste utilise, qui y a accès et comment on le transmet. Le jour de la passation,
        rien ne doit dépendre de la mémoire de quelqu’un.
      </p>

      {!guideVu && <GuideBitwarden onFermer={fermerGuide} />}

      {passations.handovers.length > 0 && (
        <section style={{ marginBottom: 26 }}>
          <div className="sv-section-title">Passations en cours</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
            {passations.handovers.map(h => {
              const p = progression(h.items ?? [])
              return (
                <Link key={h.id} to={`/passations/${h.id}`} className="sv-passation-carte">
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{roleMeta(h.role_code).label}</span>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
                    {h.sortant ? nomComplet(h.sortant) : 'Poste vacant'} → {nomComplet(h.entrant)}
                  </span>
                  <span className="bar"><i style={{ width: `${Math.round(p.ratio * 100)}%` }} /></span>
                  <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{p.finis} / {p.total} validés</span>
                </Link>
              )
            })}
          </div>
        </section>
      )}

      {mesAcces.length > 0 && (
        <section style={{ marginBottom: 26 }}>
          <div className="sv-section-title">Mes accès</div>
          <div className="sv-launcher">
            {mesAcces.map(s => (
              <div key={s.id} className="sv-tile">
                <button type="button" className="sv-tile-main" onClick={() => setOuvert({ id: s.id })}>
                  <span style={{ fontSize: 20 }}>{categorie(s.categorie).icone}</span>
                  <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink)', lineHeight: 1.25 }}>{s.name}</span>
                </button>
                {s.url && (
                  <a href={s.url} target="_blank" rel="noreferrer noopener" className="sv-tile-link" title={`Ouvrir ${domaine(s.url)}`}
                     aria-label={`Ouvrir ${s.name}`}>
                    <Icon name="external" size={13} />
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14 }}>
        <div style={{ position: 'relative', flex: 1, maxWidth: 360 }}>
          <span style={{ position: 'absolute', left: 10, top: 9, color: 'var(--ink-4)' }}><Icon name="search" size={14} /></span>
          <input className="field" style={{ paddingLeft: 32 }} placeholder="Rechercher un service…" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {gereTout && postesAbsents.length > 0 && (
          <select className="field" style={{ width: 'auto', fontSize: 13 }} value=""
                  onChange={e => e.target.value && setPostesEnPlus(p => [...p, e.target.value])}
                  aria-label="Préparer un autre poste">
            <option value="">Préparer un autre poste…</option>
            {postesAbsents.map(p => <option key={p} value={p}>{roleMeta(p).label}</option>)}
          </select>
        )}
      </div>

      {api.loading ? (
        <div style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>
      ) : api.error ? (
        <div className="card" style={{ padding: 30, textAlign: 'center', color: 'var(--bad)', fontSize: 14 }}>{api.error}</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {groupes.map(g => {
            const titulairesPoste = g.poste ? members.filter(m => m.role === g.poste) : []
            const suggestions = (g.poste && peutGererPoste(g.poste) ? SUGGESTIONS[g.poste] ?? [] : [])
              .filter(x => !g.services.some(s => normalize(s.name) === normalize(x.name)))
            return (
              <section key={g.poste ?? 'transverse'}>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
                  <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>{g.poste ? roleMeta(g.poste).label : 'Transverses'}</h2>
                  {g.poste && (
                    <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
                      {titulairesPoste.length
                        ? `Tenu par ${titulairesPoste.map(nomComplet).join(', ')}`
                        : 'Poste vacant dans l’Oracle'}
                    </span>
                  )}
                  <span style={{ fontSize: 12, color: 'var(--ink-4)', marginLeft: 'auto' }}>
                    {g.services.length} service{g.services.length > 1 ? 's' : ''}
                  </span>
                  {g.poste && (passationDe(g.poste) ? (
                    <Link to={`/passations/${passationDe(g.poste).id}`} className="btn-ghost"
                          style={{ fontSize: 12.5, padding: '4px 10px', textDecoration: 'none' }}>
                      Passation en cours →
                    </Link>
                  ) : peutGererPoste(g.poste) && g.services.length > 0 && (
                    <button type="button" className="btn-ghost" style={{ fontSize: 12.5, padding: '4px 10px' }}
                            onClick={() => setLancer(g.poste)}>
                      Lancer la passation
                    </button>
                  ))}
                </div>

                <div className="card" style={{ overflow: 'hidden' }}>
                  {g.services.map(s => <LigneService key={s.id} s={s} onOpen={id => setOuvert({ id })} />)}
                  {g.services.length === 0 && (
                    <div style={{ padding: '16px 18px', fontSize: 13, color: 'var(--ink-4)' }}>
                      Aucun service enregistré pour ce poste.
                    </div>
                  )}
                </div>

                {suggestions.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--ink-4)', marginRight: 2 }}>Souvent utilisés :</span>
                    {suggestions.map(x => (
                      <button key={x.name} type="button" className="sv-suggestion"
                              onClick={() => setOuvert({ nouveau: { ...x, role_code: g.poste } })}>
                        <Icon name="plus" size={11} /> {categorie(x.categorie).icone} {x.name}
                      </button>
                    ))}
                  </div>
                )}
              </section>
            )
          })}

          {groupes.length === 0 && (
            <div className="card" style={{ padding: '50px 30px', textAlign: 'center' }}>
              <div style={{ fontSize: 28, marginBottom: 8 }}>🔑</div>
              <div style={{ fontSize: 15, fontWeight: 500, marginBottom: 4 }}>
                {terme ? 'Aucun service ne correspond' : 'Aucun service visible'}
              </div>
              <div style={{ fontSize: 13.5, color: 'var(--ink-3)' }}>
                {terme ? 'Essayez un autre mot.' : 'Vous verrez ici les services auxquels on vous donne accès.'}
              </div>
            </div>
          )}
        </div>
      )}

      {ouvert && (ouvert.nouveau || service) && (
        <ServiceDrawer
          key={ouvert.id ?? JSON.stringify(ouvert.nouveau)}
          service={service}
          initial={ouvert.nouveau}
          members={members}
          monRole={role}
          gereTout={gereTout}
          api={api}
          onClose={() => setOuvert(null)}
          onCreated={s => setOuvert({ id: s.id })}
        />
      )}

      {lancer && (
        <LancerPassation
          poste={lancer}
          services={api.services}
          members={members}
          onClose={() => setLancer(null)}
          onStart={demarrer}
        />
      )}
    </div>
  )
}
