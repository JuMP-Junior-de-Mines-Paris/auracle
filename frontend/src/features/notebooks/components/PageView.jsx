import { useState, useEffect, useRef, useMemo, lazy, Suspense } from 'react'
import { Link } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import EmojiPicker from './EmojiPicker'
import { Popover, MenuItem, useLatest } from './Popover'
import { TemplatePicker, SaveTemplateModal } from './Templates'
import { ancestorsOf, pageLabel } from '../lib/pageTree'
import { COVERS, coverCss, colorFor, initiales, nomComplet, ilYa } from '../lib/look'
import { blocksForTemplate } from '../lib/blocks'

// BlockNote, Mantine et Yjs pèsent lourd : chargés à l'ouverture d'une
// page seulement, pas avec le reste de l'appli.
const PageEditor = lazy(() => import('../editor/PageEditor'))

function EtatEnregistrement({ save, status }) {
  if (save === 'error') {
    return <span style={{ color: 'var(--bad)' }} title="La sauvegarde a échoué ; nouvel essai automatique. Ne fermez pas l'onglet.">Non enregistré — nouvel essai…</span>
  }
  if (save === 'saving' || save === 'unsaved') return <span>Enregistrement…</span>
  if (status === 'degraded') {
    return (
      <span title="Le direct ne répond pas : vos modifications sont enregistrées, celles des autres arrivent toutes les quelques secondes.">
        Enregistré · hors direct
      </span>
    )
  }
  if (status === 'connecting') return <span>Connexion…</span>
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Icon name="check" size={11} /> Enregistré</span>
}

function Presence({ presents, moi }) {
  const autres = presents.filter(p => p.id !== moi)
  if (autres.length === 0) return null
  return (
    <div style={{ display: 'flex', alignItems: 'center' }} title={`Sur cette page : ${autres.map(a => a.name).join(', ')}`}>
      {autres.slice(0, 5).map((p, i) => (
        <span key={p.id} className="avatar" style={{
          width: 24, height: 24, fontSize: 10, background: p.color, color: '#fff',
          marginLeft: i ? -6 : 0, border: '2px solid #fff',
        }}>
          {p.name?.split(' ').map(x => x[0]).join('').slice(0, 2).toUpperCase()}
        </span>
      ))}
      {autres.length > 5 && <span style={{ fontSize: 11.5, color: 'var(--ink-3)', marginLeft: 4 }}>+{autres.length - 5}</span>}
    </div>
  )
}

export default function PageView({
  notebook, page, tree, pagesApi, canWrite, members, me, tasks, templates, templatesApi,
  autoFocusTitle, onOpenPage, onCreateSubpage, onTrashed,
}) {
  const run = useAction()
  const [titre, setTitre] = useState(page.title)
  const [vide, setVide] = useState(false)
  const [presents, setPresents] = useState([])
  const [status, setStatus] = useState('connecting')
  const [save, setSave] = useState('saved')
  const [emoji, setEmoji] = useState(false)
  const [couverture, setCouverture] = useState(false)
  const [menu, setMenu] = useState(false)
  const [modele, setModele] = useState(false)
  const editeur = useRef(null)
  const titreRef = useRef(null)
  const titreEnCours = useRef(false)
  const minuteurTitre = useRef(null)

  // Titre tapé par quelqu'un d'autre : on le reprend, sauf pendant qu'on écrit.
  // (Le composant est remonté à chaque changement de page : key={page.id}.)
  useEffect(() => { if (!titreEnCours.current) setTitre(page.title) }, [page.title])

  // Page toute neuve : on écrit son titre. Venue d'un modèle (« Brief — »),
  // le curseur se place à la fin pour le compléter.
  useEffect(() => {
    if (!autoFocusTitle || !canWrite) return
    const t = setTimeout(() => {
      const el = titreRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }, 30)
    return () => clearTimeout(t)
  }, [autoFocusTitle, canWrite, page.id])

  // La zone de titre grandit avec le texte.
  useEffect(() => {
    const el = titreRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [titre])

  const tasksRef = useLatest(tasks)
  const tachesEditeur = useMemo(() => ({
    tasksById: new Map(tasks.tasks.map(t => [t.id, t])),
    loaded: !tasks.loading,
    create: title => tasksRef.current.create({ title, notebookId: notebook.id, pageId: page.id }),
    update: (id, champs) => tasksRef.current.update(id, champs),
    refetch: () => tasksRef.current.refetch(),
  }), [tasks.tasks, tasks.loading, notebook.id, page.id, tasksRef])

  const user = useMemo(() => ({ id: me.id, name: me.name, color: me.color }), [me.id, me.name, me.color])

  function enregistrerTitre(v) {
    clearTimeout(minuteurTitre.current)
    minuteurTitre.current = setTimeout(() => {
      titreEnCours.current = false
      if (v !== page.title) run(() => pagesApi.update(page.id, { title: v }))
    }, 400)
  }

  function appliquerModele(t) {
    const { title, blocks } = t.make()
    editeur.current?.applyTemplate(blocks)
    const champs = {}
    if (!titre.trim() && title) { champs.title = title; setTitre(title) }
    if (!page.icon && t.icon) champs.icon = t.icon
    if (Object.keys(champs).length) run(() => pagesApi.update(page.id, champs))
    setTimeout(() => titreRef.current?.focus(), 30)
  }

  async function enregistrerModele({ title, description, icon }) {
    const api = editeur.current
    if (!api) return false
    const titres = Object.fromEntries(tasks.tasks.map(t => [t.id, t.title]))
    const ok = await run(
      () => templatesApi.save({ title, description, icon: icon || page.icon, content: blocksForTemplate(api.getBlocks(), titres) }),
      { succes: `Modèle « ${title.trim()} » enregistré` }
    )
    return ok !== undefined
  }

  const ancetres = ancestorsOf(tree.byId, page.id)
  const enfants = tree.byId.get(page.id)?.children ?? []
  const auteurModif = members.find(m => m.id === (page.updated_by ?? page.created_by))
  const fond = coverCss(page.cover)

  return (
    <div style={{ minHeight: '100%', background: 'var(--surface)' }}>
      {/* Barre du haut : où l'on est, qui est là, est-ce enregistré */}
      <div className="nb-topbar">
        <nav style={{ display: 'flex', alignItems: 'center', gap: 4, minWidth: 0, flex: 1, fontSize: 13, color: 'var(--ink-3)' }}>
          <Link to={`/carnets/${notebook.id}`} className="nb-crumb">{notebook.icon || '📓'} {notebook.title}</Link>
          {ancetres.map(a => (
            <span key={a.id} style={{ display: 'contents' }}>
              <span style={{ color: 'var(--ink-4)' }}>/</span>
              <Link to={`/carnets/${notebook.id}/p/${a.id}`} className="nb-crumb">{a.icon || '📄'} {pageLabel(a)}</Link>
            </span>
          ))}
          <span style={{ color: 'var(--ink-4)' }}>/</span>
          <span className="nb-crumb" style={{ color: 'var(--ink)' }}>{page.icon || '📄'} {pageLabel({ title: titre })}</span>
        </nav>
        <Presence presents={presents} moi={me.id} />
        <span style={{ fontSize: 12, color: 'var(--ink-4)', whiteSpace: 'nowrap' }}>
          {canWrite ? <EtatEnregistrement save={save} status={status} /> : 'Lecture seule'}
        </span>
        <span style={{ position: 'relative' }}>
          <button type="button" className="nb-icon-btn" onClick={() => setMenu(v => !v)} aria-label="Actions de la page">
            <Icon name="more" size={16} />
          </button>
          <Popover open={menu} onClose={() => setMenu(false)} align="right" width={240}>
            {canWrite && (
              <MenuItem icon={<Icon name="plus" size={13} />} onClick={() => { setMenu(false); onCreateSubpage(page.id, true) }}>
                Ajouter une sous-page
              </MenuItem>
            )}
            <MenuItem icon={<Icon name="bookmark" size={13} />} onClick={() => { setMenu(false); setModele(true) }}>
              Enregistrer comme modèle
            </MenuItem>
            <MenuItem icon={<Icon name="link" size={13} />} onClick={() => {
              setMenu(false)
              run(() => navigator.clipboard.writeText(window.location.href), { succes: 'Lien copié' })
            }}>
              Copier le lien
            </MenuItem>
            {canWrite && (
              <MenuItem icon={<Icon name="trash" size={13} />} danger onClick={() => {
                setMenu(false)
                run(async () => { await pagesApi.trash(page.id); onTrashed(page) }, { succes: 'Page mise à la corbeille' })
              }}>
                Mettre à la corbeille
              </MenuItem>
            )}
          </Popover>
        </span>
      </div>

      {fond && (
        <div className="nb-cover" style={{ background: fond }}>
          {canWrite && (
            <div className="nb-cover-actions">
              <span style={{ position: 'relative' }}>
                <button type="button" onClick={() => setCouverture(v => !v)}>Changer la couverture</button>
                <CoverPicker open={couverture} onClose={() => setCouverture(false)}
                             onPick={k => run(() => pagesApi.update(page.id, { cover: k }))} align="right" />
              </span>
              <button type="button" onClick={() => run(() => pagesApi.update(page.id, { cover: null }))}>Retirer</button>
            </div>
          )}
        </div>
      )}

      <div className="nb-page">
        <div className="nb-page-head" style={{ paddingTop: fond ? 0 : 48 }}>
          {page.icon && (
            <span style={{ position: 'relative', display: 'inline-block', marginTop: fond ? -38 : 0 }}>
              <button type="button" className="nb-page-icon" disabled={!canWrite} onClick={() => setEmoji(v => !v)} aria-label="Changer l'icône">
                {page.icon}
              </button>
              <EmojiPicker open={emoji} onClose={() => setEmoji(false)}
                           onPick={e => run(() => pagesApi.update(page.id, { icon: e }))}
                           onRemove={() => run(() => pagesApi.update(page.id, { icon: null }))} />
            </span>
          )}

          {canWrite && (
            <div className="nb-page-addons">
              {!page.icon && (
                <span style={{ position: 'relative' }}>
                  <button type="button" onClick={() => setEmoji(v => !v)}>☺ Ajouter une icône</button>
                  <EmojiPicker open={emoji} onClose={() => setEmoji(false)}
                               onPick={e => run(() => pagesApi.update(page.id, { icon: e }))} />
                </span>
              )}
              {!page.cover && (
                <span style={{ position: 'relative' }}>
                  <button type="button" onClick={() => setCouverture(v => !v)}>▭ Ajouter une couverture</button>
                  <CoverPicker open={couverture} onClose={() => setCouverture(false)}
                               onPick={k => run(() => pagesApi.update(page.id, { cover: k }))} />
                </span>
              )}
            </div>
          )}

          <textarea
            ref={titreRef}
            className="nb-title"
            rows={1}
            value={titre}
            readOnly={!canWrite}
            placeholder="Sans titre"
            onChange={e => { titreEnCours.current = true; setTitre(e.target.value); enregistrerTitre(e.target.value) }}
            onBlur={() => { if (titreEnCours.current) { clearTimeout(minuteurTitre.current); titreEnCours.current = false; if (titre !== page.title) run(() => pagesApi.update(page.id, { title: titre })) } }}
            onKeyDown={e => {
              if (e.key === 'Enter' || (e.key === 'ArrowDown' && !e.shiftKey)) {
                e.preventDefault()
                editeur.current?.focusStart()
              }
            }}
            aria-label="Titre de la page"
          />

          <div className="nb-page-meta">
            {auteurModif && (
              <span>
                {page.updated_at ? 'Modifiée' : 'Créée'} {ilYa(page.updated_at ?? page.created_at)} par{' '}
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span className="avatar" style={{ width: 16, height: 16, fontSize: 8, background: colorFor(auteurModif.id), color: '#fff' }}>
                    {initiales(auteurModif.prenom, auteurModif.nom, auteurModif.email)}
                  </span>
                  {nomComplet(auteurModif)}
                </span>
              </span>
            )}
            {enfants.length > 0 && (
              <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                <span style={{ color: 'var(--ink-4)' }}>·</span>
                {enfants.map(c => (
                  <button key={c.id} type="button" className="nb-subpage-chip" onClick={() => onOpenPage(c.id)}>
                    {c.icon || '📄'} {pageLabel(c)}
                  </button>
                ))}
              </span>
            )}
          </div>
        </div>

        {vide && canWrite && (
          <TemplatePicker
            templates={templates}
            userId={me.id}
            onPick={appliquerModele}
            onRemove={t => run(() => templatesApi.remove(t.id), { succes: 'Modèle supprimé' })}
          />
        )}

        <Suspense fallback={<div style={{ padding: '24px 54px', color: 'var(--ink-4)', fontSize: 14 }}>Chargement de l’éditeur…</div>}>
          <PageEditor
            key={page.id}
            pageId={page.id}
            notebookId={notebook.id}
            canWrite={canWrite}
            user={user}
            members={members}
            pagesById={tree.byId}
            tasks={tachesEditeur}
            onStatus={setStatus}
            onSave={setSave}
            onPresence={setPresents}
            onEmptyChange={setVide}
            onReady={api => { editeur.current = api }}
            onOpenPage={onOpenPage}
            onCreateSubpage={() => onCreateSubpage(page.id, false)}
          />
        </Suspense>
      </div>

      <SaveTemplateModal
        key={modele ? 'ouvert' : 'ferme'}
        open={modele}
        onClose={() => setModele(false)}
        defaultTitle={titre}
        defaultIcon={page.icon}
        onSave={enregistrerModele}
      />
    </div>
  )
}

function CoverPicker({ open, onClose, onPick, align }) {
  return (
    <Popover open={open} onClose={onClose} width={276} align={align}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
        {COVERS.map(c => (
          <button key={c.key} type="button" aria-label={`Couverture ${c.key}`}
                  onClick={() => { onPick(c.key); onClose() }}
                  style={{ height: 38, borderRadius: 6, border: '1px solid var(--line)', background: c.css, cursor: 'pointer' }} />
        ))}
      </div>
    </Popover>
  )
}
