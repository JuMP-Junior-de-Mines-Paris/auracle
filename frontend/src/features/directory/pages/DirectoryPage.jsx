import { useState, useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import Can from '../../../shared/components/Can'
import { useAction } from '../../../shared/components/ToastProvider'
import { usePermissions } from '../../auth/hooks/usePermissions'
import { useAuth } from '../../auth/hooks/useAuth'
import { useContacts } from '../hooks/useContacts'
import { useFacettes, useEntreprises, lireContact } from '../hooks/useAnnuaire'
import { useProspectingLists } from '../hooks/useProspectingLists'
import ContactDrawer from '../components/ContactDrawer'
import ContactForm from '../components/ContactForm'
import ContactStatusBadge from '../components/ContactStatusBadge'
import ImportCsvModal from '../components/ImportCsvModal'
import ExportIA from '../components/ExportIA'
import ImportIA from '../components/ImportIA'
import FiltresEnregistres from '../components/FiltresEnregistres'
import VerserCampagne from '../components/VerserCampagne'
import TableEntreprises from '../components/TableEntreprises'
import EntrepriseDrawer from '../components/EntrepriseDrawer'
import { Popover, MenuItem } from '../../notebooks/components/Popover'
import { channelMeta, STATUSES } from '../../../shared/lib/prospect'
import { useMembers } from '../../members/hooks/useMembers'
import {
  SECTEURS, NIVEAUX, PROMOS, NIVEAU_COURT, FILTRES_VIDES, nbFiltresActifs, secteurLabel,
} from '../lib/annuaire'
import './annuaire.css'

const CLE_FILTRES = 'annuaire:filtres'
const TAILLE_PAGE = 50

function lireFiltres(params) {
  let f = { ...FILTRES_VIDES }
  try { f = { ...f, ...JSON.parse(sessionStorage.getItem(CLE_FILTRES) ?? '{}') } } catch { /* navigation privée */ }
  // La page Progression renvoie ici avec ?demarche_par=<membre>.
  if (params.get('demarche_par')) f = { ...FILTRES_VIDES, prospectables: false, demarche: params.get('demarche_par') }
  return f
}

const fmt = n => (n == null ? '' : ` (${Number(n).toLocaleString('fr-FR')})`)

/** Qui a démarché ce contact, et quand — ou un tiret. */
function Demarche({ contact: c, onFiltrer }) {
  if (!c.last_contact_at) return <span style={{ color: 'var(--ink-4)' }}>—</span>
  const canal = channelMeta(c.last_channel)
  return (
    <div style={{ lineHeight: 1.3 }}>
      <button type="button" className="an-lien" onClick={() => onFiltrer(c.last_contact_by)}
              title={`Voir tout ce que ${c.last_contact_nom ?? 'cette personne'} a démarché`}>
        {c.last_contact_nom ?? 'Membre supprimé'}
      </button>
      <div style={{ fontSize: 11, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 4 }}>
        <Icon name={canal.icon} size={9} />
        {new Date(c.last_contact_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit' })}
        {c.nb_interactions > 1 && <span style={{ color: 'var(--ink-4)' }}>· {c.nb_interactions}</span>}
      </div>
    </div>
  )
}

function Avatar({ c }) {
  const initiales = `${c.prenom?.[0] ?? ''}${c.nom?.[0] ?? ''}`.toUpperCase() || '?'
  const hue = (((c.id_profil ?? '') + c.nom).split('').reduce((a, x) => a + x.charCodeAt(0), 0) * 47) % 360
  return (
    <span className="avatar" style={{ width: 30, height: 30, fontSize: 11.5, background: `oklch(0.88 0.06 ${hue})`, color: `oklch(0.32 0.10 ${hue})`, border: '1px solid var(--line)' }}>
      {initiales}
    </span>
  )
}

function Pagination({ page, total, onPage }) {
  const pages = Math.ceil(total / TAILLE_PAGE)
  if (pages <= 1) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '16px 0', fontSize: 13 }}>
      <button className="btn-ghost" disabled={page === 1} style={{ opacity: page === 1 ? 0.4 : 1 }} onClick={() => onPage(page - 1)}>← Précédent</button>
      <span style={{ color: 'var(--ink-3)' }}>Page {page} sur {pages}</span>
      <button className="btn-ghost" disabled={page === pages} style={{ opacity: page === pages ? 0.4 : 1 }} onClick={() => onPage(page + 1)}>Suivant →</button>
    </div>
  )
}

export default function DirectoryPage() {
  const [params, setParams] = useSearchParams()
  // Deux vues des mêmes fiches filtrées : les personnes, ou leurs
  // entreprises (031). Dans l'adresse, pour qu'un lien y mène.
  const vue = params.get('vue') === 'entreprises' ? 'entreprises' : 'personnes'
  const [f, setF] = useState(() => lireFiltres(params))
  const [qSaisi, setQSaisi] = useState(f.q)
  const [plus, setPlus] = useState(Boolean(f.statut || f.demarche || f.zone))
  const [page, setPage] = useState(1)
  const [selected, setSelected] = useState(new Set())
  const [openContact, setOpenContact] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [editingContact, setEditingContact] = useState(null)
  const [showImport, setShowImport] = useState(false)
  const [menu, setMenu] = useState(false)
  const [exportIA, setExportIA] = useState(null)                // { ids } ou {}
  const [importIA, setImportIA] = useState(false)
  const [numerosExportes, setNumerosExportes] = useState(null)
  const [verser, setVerser] = useState(null)                   // { filtres, total } ou { ids, total }
  const [tri, setTri] = useState('decideurs')
  const [pageEnt, setPageEnt] = useState(1)
  const [entreprise, setEntreprise] = useState(null)            // ligne de la vue Entreprises

  const { user } = useAuth()
  const { members } = useMembers()
  const { can } = usePermissions()
  const canWrite = can('contacts.write')
  const run = useAction()

  const { contacts, total, loading, error, createContact, updateContact, updateStatus, refetch } =
    useContacts({ page, pageSize: TAILLE_PAGE, filtres: f })
  const facettes = useFacettes(f)
  const ent = useEntreprises({ filtres: f, tri, page: pageEnt, pageSize: TAILLE_PAGE, actif: vue === 'entreprises' })
  const { lists, createList, addContactToList } = useProspectingLists()

  // La recherche part après une courte pause de frappe, pas à chaque lettre.
  useEffect(() => {
    if (qSaisi === f.q) return
    const t = setTimeout(() => changer({ q: qSaisi }), 250)
    return () => clearTimeout(t)
  })

  useEffect(() => {
    try { sessionStorage.setItem(CLE_FILTRES, JSON.stringify(f)) } catch { /* navigation privée */ }
  }, [f])

  function changer(champs) {
    setF(prev => ({ ...prev, ...champs }))
    setPage(1)
    setPageEnt(1)
    setSelected(new Set())
  }

  const changerVue = v => setParams(v === 'entreprises' ? { vue: 'entreprises' } : {}, { replace: true })

  /** De la fiche d'une entreprise à ses personnes, filtres de l'écran gardés. */
  function voirPersonnes(groupe) {
    setEntreprise(null)
    changer({ groupe })
    changerVue('personnes')
  }

  const ouvrirContact = id => run(async () => setOpenContact(await lireContact(id)))

  /** Rejoue des filtres enregistrés : ils remplacent les filtres en cours. */
  function appliquer(fs) {
    const tout = { ...FILTRES_VIDES, ...fs }
    setQSaisi(tout.q ?? '')
    setPlus(Boolean(tout.statut || tout.demarche || tout.zone))
    changer(tout)
  }

  function reinitialiser() {
    setQSaisi('')
    changer({ ...FILTRES_VIDES })
  }

  const filtrerParMembre = id => changer({ demarche: f.demarche === id ? '' : id, prospectables: false })

  async function handleStatusChange(id, status) {
    await updateStatus(id, status)
    setOpenContact(prev => (prev?.id === id ? { ...prev, status: status ?? null } : prev))
  }

  const toggle = id => setSelected(prev => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const toggleAll = () => setSelected(selected.size === contacts.length ? new Set() : new Set(contacts.map(c => c.id)))

  const actifs = nbFiltresActifs(f) + (f.q ? 1 : 0)
  const membre = members.find(m => m.id === f.demarche)

  return (
    <div className="px-8 py-6 fade-up">
      {/* En-tête : une action principale, le reste dans un menu. */}
      <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        <div>
          <h1 className="page-title">Annuaire</h1>
          <p style={{ fontSize: 13, color: 'var(--ink-3)', marginTop: 4 }}>
            {vue === 'entreprises' && !ent.loading && `${ent.total.toLocaleString('fr-FR')} entreprise${ent.total !== 1 ? 's' : ''} · `}
            {loading && !total ? 'Chargement…' : `${total.toLocaleString('fr-FR')} fiche${total !== 1 ? 's' : ''}`}
            {f.prospectables && ' prospectables'}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="btn-ghost flex items-center gap-1.5" onClick={() => setImportIA(true)}>
            Réponse de l’IA
          </button>
          <button className="btn-ember flex items-center gap-1.5" onClick={() => setExportIA({})} disabled={!total}>
            <Icon name="download" size={14} /> Exporter pour l’IA
          </button>
          <span style={{ position: 'relative' }}>
              <button className="btn-ghost" style={{ padding: '7px 9px' }} onClick={() => setMenu(v => !v)} aria-label="Plus d’actions">
                <Icon name="more" size={16} />
              </button>
              <Popover open={menu} onClose={() => setMenu(false)} align="right" width={260}>
                <MenuItem icon={<Icon name="bookmark" size={13} />} disabled={!total} onClick={() => { setMenu(false); setVerser({ filtres: f, total }) }}>
                  Verser les résultats dans une campagne
                </MenuItem>
                <Can perm="contacts.write">
                  <MenuItem icon={<Icon name="plus" size={13} />} onClick={() => { setMenu(false); setShowForm(true) }}>Nouveau contact</MenuItem>
                </Can>
                <Can perm="contacts.import">
                  <MenuItem icon={<Icon name="upload" size={13} />} onClick={() => { setMenu(false); setShowImport(true) }}>Importer un CSV</MenuItem>
                </Can>
              </Popover>
            </span>
        </div>
      </div>

      <div className="cp-onglets" role="tablist" aria-label="Vue de l’annuaire" style={{ marginBottom: 12 }}>
        <button type="button" role="tab" aria-selected={vue === 'personnes'} onClick={() => changerVue('personnes')}>
          <Icon name="users" size={13} /> Personnes
        </button>
        <button type="button" role="tab" aria-selected={vue === 'entreprises'} onClick={() => changerVue('entreprises')}>
          <Icon name="briefcase" size={13} /> Entreprises
        </button>
      </div>

      {/* Une seule barre de filtres, pour les deux vues. */}
      <div className="an-filtres card">
        <div className="an-ligne">
          <div style={{ position: 'relative', flex: '1 1 260px' }}>
            <span style={{ position: 'absolute', left: 11, top: 10, color: 'var(--ink-4)' }}><Icon name="search" size={14} /></span>
            <input className="field" style={{ paddingLeft: 32 }} placeholder="Nom, entreprise, poste, ville…"
                   value={qSaisi} onChange={e => setQSaisi(e.target.value)} aria-label="Rechercher" />
          </div>
          <select className="field an-select" value={f.secteur} onChange={e => changer({ secteur: e.target.value })} aria-label="Secteur">
            <option value="">Tous les secteurs</option>
            {SECTEURS.filter(s => facettes.secteurs?.[s.code] || f.secteur === s.code)
              .map(s => <option key={s.code} value={s.code}>{s.label}{fmt(facettes.secteurs?.[s.code])}</option>)}
          </select>
          <select className="field an-select" value={f.niveau} onChange={e => changer({ niveau: e.target.value })} aria-label="Niveau">
            <option value="">Tous les niveaux</option>
            {NIVEAUX.map(n => {
              const nb = n.code === 'decideurs'
                ? (facettes.niveaux?.dirigeant ?? 0) + (facettes.niveaux?.directeur ?? 0)
                : facettes.niveaux?.[n.code]
              return <option key={n.code} value={n.code}>{n.label}{fmt(nb)}</option>
            })}
          </select>
          <select className="field an-select" value={f.promo} onChange={e => changer({ promo: e.target.value })} aria-label="Promo">
            {PROMOS.map(p => <option key={p.code} value={p.code}>{p.label}</option>)}
          </select>
        </div>

        <div className="an-ligne" style={{ gap: 6 }}>
          <button type="button" className="an-puce" aria-pressed={f.prospectables} onClick={() => changer({ prospectables: !f.prospectables })}
                  title="Diplômés depuis moins de 45 ans, employeur connu, hors école, indépendants et retraités">
            {f.prospectables && <Icon name="check" size={11} />} Prospectables
          </button>
          <button type="button" className="an-puce" aria-pressed={f.dejaClient} onClick={() => changer({ dejaClient: !f.dejaClient })}
                  title="Leur entreprise a déjà confié une étude à la JuMP">
            {f.dejaClient && <Icon name="check" size={11} />} Chez nos clients
          </button>
          <FiltresEnregistres filtres={f} userId={user?.id} onAppliquer={appliquer} />
          {f.groupe && (
            <span className="an-puce" aria-pressed="true">
              Entreprise : {f.groupe}
              <button type="button" className="an-x" onClick={() => changer({ groupe: '' })} aria-label="Retirer le filtre entreprise"><Icon name="x" size={10} /></button>
            </span>
          )}
          {!plus && membre && (
            <span className="an-puce" aria-pressed="true">
              Démarchés par {membre.prenom}
              <button type="button" className="an-x" onClick={() => changer({ demarche: '' })} aria-label="Retirer le filtre démarche"><Icon name="x" size={10} /></button>
            </span>
          )}
          <button type="button" className="an-lien" style={{ marginLeft: 4 }} onClick={() => setPlus(v => !v)}>
            {plus ? 'Moins de filtres' : 'Plus de filtres'}
          </button>
          {actifs > 0 && (
            <button type="button" className="an-lien" style={{ marginLeft: 'auto' }} onClick={reinitialiser}>Réinitialiser</button>
          )}
        </div>

        {plus && (
          <div className="an-ligne">
            <select className="field an-select" value={f.statut} onChange={e => changer({ statut: e.target.value })} aria-label="Statut">
              <option value="">Tous les statuts</option>
              <option value="__aucun__">Sans statut</option>
              {STATUSES.map(s => <option key={s.code} value={s.code}>{s.label}</option>)}
            </select>
            <select className="field an-select" value={f.demarche} onChange={e => changer({ demarche: e.target.value })} aria-label="Démarche">
              <option value="">Démarchés ou non</option>
              <option value="jamais">Jamais démarchés</option>
              {user && <option value={user.id}>Démarchés par moi</option>}
              {members.filter(m => m.id !== user?.id).map(m => <option key={m.id} value={m.id}>Démarchés par {m.prenom} {m.nom}</option>)}
            </select>
            <select className="field an-select" value={f.zone} onChange={e => changer({ zone: e.target.value })} aria-label="Zone">
              <option value="">France et étranger</option>
              <option value="france">France</option>
              <option value="etranger">Étranger</option>
            </select>
          </div>
        )}
      </div>

      {vue === 'personnes' && selected.size > 0 && (
        <div className="an-selection">
          <span><strong>{selected.size}</strong> sélectionné{selected.size > 1 ? 's' : ''}</span>
          <button className="btn-ghost" style={{ fontSize: 13 }} onClick={() => setVerser({ ids: [...selected], total: selected.size })}>
            <Icon name="bookmark" size={12} /> Ajouter à une campagne
          </button>
          <button className="btn-ghost" style={{ fontSize: 13 }} onClick={() => setExportIA({ ids: [...selected] })}>
            <Icon name="download" size={12} /> Exporter pour l’IA
          </button>
          <button className="an-icone" style={{ marginLeft: 'auto' }} onClick={() => setSelected(new Set())} aria-label="Vider la sélection">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {error && <div className="card" style={{ padding: 16, color: 'var(--bad)', fontSize: 13.5, marginBottom: 12 }}>{error}</div>}

      {vue === 'entreprises' ? (
        <>
          {ent.error && <div className="card" style={{ padding: 16, color: 'var(--bad)', fontSize: 13.5, marginBottom: 12 }}>{ent.error}</div>}
          <TableEntreprises
            entreprises={ent.entreprises}
            loading={ent.loading}
            tri={tri}
            onTri={t => { setTri(t); setPageEnt(1) }}
            onOuvrir={setEntreprise}
            vide={<>Aucune entreprise ne correspond.{' '}
              {actifs > 0 && <button type="button" className="an-lien" onClick={reinitialiser}>Réinitialiser les filtres</button>}</>}
          />
          <Pagination page={pageEnt} total={ent.total} onPage={p => { setPageEnt(p); window.scrollTo?.(0, 0) }} />
        </>
      ) : (
      <>
      <div className="card overflow-hidden" style={{ opacity: loading ? 0.6 : 1, transition: 'opacity .15s' }}>
        <table className="tbl an-table">
          <thead>
            <tr>
              <th style={{ width: 36 }}>
                <input type="checkbox" aria-label="Tout sélectionner" checked={selected.size === contacts.length && contacts.length > 0} onChange={toggleAll} />
              </th>
              <th>Personne</th>
              <th>Poste</th>
              <th style={{ width: 150 }}>Démarché par</th>
              <th style={{ width: 140 }}>Statut</th>
              <th style={{ width: 40 }} aria-label="LinkedIn" />
            </tr>
          </thead>
          <tbody>
            {contacts.map(c => (
              <tr key={c.id} className={selected.has(c.id) ? 'selected' : ''}>
                <td>
                  <input type="checkbox" aria-label={`Sélectionner ${c.prenom} ${c.nom}`} checked={selected.has(c.id)} onChange={() => toggle(c.id)} />
                </td>
                <td>
                  <button type="button" className="an-personne" onClick={() => setOpenContact(c)}>
                    <Avatar c={c} />
                    <span style={{ lineHeight: 1.3, textAlign: 'left' }}>
                      <span style={{ display: 'block', fontWeight: 500, fontSize: 13.5, color: 'var(--ink)' }}>{c.prenom} {c.nom?.toUpperCase()}</span>
                      <span style={{ display: 'block', fontSize: 11.5, color: 'var(--ink-3)' }}>
                        {[c.annee_obtention_diplome && `Promo ${c.annee_obtention_diplome}`, c.ville].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                </td>
                <td>
                  <div style={{ lineHeight: 1.35 }}>
                    <div style={{ fontSize: 13, color: 'var(--ink)' }}>
                      {c.titre_poste || <span style={{ color: 'var(--ink-4)' }}>Poste inconnu</span>}
                      {c.niveau && (c.niveau === 'dirigeant' || c.niveau === 'directeur') && (
                        <span className="an-niveau">{NIVEAU_COURT[c.niveau]}</span>
                      )}
                    </div>
                    {(c.groupe || c.entreprise_actuelle) && (
                      <div style={{ fontSize: 12, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <button type="button" className="an-lien" style={{ color: 'var(--ink-2)', fontWeight: 400 }}
                                title={c.entreprise_actuelle && c.entreprise_actuelle !== c.groupe ? `${c.entreprise_actuelle} — voir toute l’entreprise` : 'Voir toute l’entreprise'}
                                onClick={() => changer({ groupe: c.groupe })}>
                          {c.groupe ?? c.entreprise_actuelle}
                        </button>
                        {c.secteur && !['ecole', 'independant', 'sans_activite'].includes(c.secteur) && (
                          <span style={{ color: 'var(--ink-4)' }}>{secteurLabel(c.secteur)}</span>
                        )}
                        {c.deja_client && <span className="an-client">client</span>}
                      </div>
                    )}
                  </div>
                </td>
                <td><Demarche contact={c} onFiltrer={filtrerParMembre} /></td>
                <td>
                  <ContactStatusBadge status={c.status} onChange={canWrite ? status => run(() => handleStatusChange(c.id, status)) : undefined} />
                </td>
                <td>
                  {c.linkedin && (
                    <a href={c.linkedin} target="_blank" rel="noopener noreferrer" className="an-linkedin" title="Ouvrir le profil LinkedIn"
                       aria-label={`LinkedIn de ${c.prenom} ${c.nom}`}>
                      in
                    </a>
                  )}
                </td>
              </tr>
            ))}
            {!loading && contacts.length === 0 && (
              <tr>
                <td colSpan={6} style={{ textAlign: 'center', padding: '44px 0', color: 'var(--ink-3)' }}>
                  Aucune fiche ne correspond.{' '}
                  {actifs > 0 && <button type="button" className="an-lien" onClick={reinitialiser}>Réinitialiser les filtres</button>}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pagination page={page} total={total} onPage={p => { setPage(p); setSelected(new Set()); window.scrollTo?.(0, 0) }} />
      </>
      )}

      {exportIA && (
        <ExportIA
          filtres={f}
          ids={exportIA.ids}
          total={total}
          onClose={() => setExportIA(null)}
          onExporte={setNumerosExportes}
          onImporter={() => { setExportIA(null); setImportIA(true) }}
        />
      )}

      {verser && (
        <VerserCampagne
          filtres={verser.filtres}
          ids={verser.ids}
          total={verser.total}
          lists={lists}
          createList={createList}
          onClose={() => setVerser(null)}
          // Une sélection : on reste dans l'annuaire pour continuer.
          onVerse={verser.ids ? () => setSelected(new Set()) : undefined}
        />
      )}

      {entreprise && (
        <EntrepriseDrawer
          key={entreprise.groupe}
          groupe={entreprise.groupe}
          nb={entreprise.nb}
          onClose={() => setEntreprise(null)}
          onVoirPersonnes={() => voirPersonnes(entreprise.groupe)}
          onVerser={() => { setVerser({ filtres: { ...f, groupe: entreprise.groupe }, total: entreprise.nb }); setEntreprise(null) }}
          onOuvrirContact={ouvrirContact}
        />
      )}

      {importIA && (
        <ImportIA
          numerosExportes={numerosExportes}
          onClose={() => setImportIA(false)}
          createList={createList}
        />
      )}

      {openContact && (
        <ContactDrawer
          contact={openContact}
          lists={lists}
          onClose={() => setOpenContact(null)}
          onAddToList={addContactToList}
          onCreateList={createList}
          onStatusChange={canWrite ? status => handleStatusChange(openContact.id, status) : undefined}
          onEdit={canWrite ? () => { setEditingContact(openContact); setOpenContact(null) } : undefined}
        />
      )}

      {showImport && <ImportCsvModal onClose={() => setShowImport(false)} onDone={() => refetch()} />}
      {showForm && <ContactForm onClose={() => setShowForm(false)} onSubmit={createContact} />}
      {editingContact && (
        <ContactForm
          contact={editingContact}
          onClose={() => setEditingContact(null)}
          onSubmit={async form => {
            const maj = await updateContact(editingContact.id, form)
            setOpenContact(prev => (prev?.id === editingContact.id ? maj : prev))
          }}
        />
      )}
    </div>
  )
}
