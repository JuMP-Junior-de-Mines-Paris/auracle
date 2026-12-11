import { useState, useMemo } from 'react'
import { useParams, Link, useNavigate, useLocation } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { useAction } from '../../../shared/components/ToastProvider'
import { useAuth } from '../../auth/hooks/useAuth'
import { useMembers } from '../../members/hooks/useMembers'
import { useTasks } from '../../tasks/hooks/useTasks'
import { useNotebook } from '../hooks/useNotebooks'
import { usePages } from '../hooks/usePages'
import { usePageTemplates } from '../hooks/usePageTemplates'
import PageTree from '../components/PageTree'
import PageView from '../components/PageView'
import NotebookHome from '../components/NotebookHome'
import TrashModal from '../components/TrashModal'
import SearchModal, { useSearchShortcut } from '../components/SearchModal'
import { allTemplates } from '../components/Templates'
import { colorFor, nomComplet } from '../lib/look'
import '../notebooks.css'

/**
 * Un carnet, façon Notion : l'arbre de ses pages à gauche, la page ouverte
 * (ou l'accueil du carnet) à droite.
 *
 *   /carnets/:id            accueil — pages, partage, tâches
 *   /carnets/:id/p/:pageId  une page
 */
export default function NotebookPage() {
  const { id, pageId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const run = useAction()
  const { user } = useAuth()
  const { members } = useMembers()
  const nb = useNotebook(id)
  const pagesApi = usePages(id)
  const tasks = useTasks({ notebookId: id })
  const templatesApi = usePageTemplates()

  const [recherche, setRecherche] = useState(false)
  const [corbeille, setCorbeille] = useState(false)
  // Sur petit écran, le panneau recouvre la page : fermé par défaut.
  const petitEcran = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 860px)').matches
  const [panneau, setPanneau] = useState(() => !petitEcran())
  useSearchShortcut(setRecherche)

  const { notebook, shares } = nb
  const estAuteur = user?.id === notebook?.created_by
  // Ce que dit la base fait foi ; à défaut (ancienne base), l'archivage seul.
  const canWrite = nb.canWrite ?? Boolean(notebook && !notebook.archived)

  const membersById = useMemo(() => new Map(members.map(m => [m.id, m])), [members])
  const moiProfil = membersById.get(user?.id)
  const me = useMemo(() => ({
    id: user?.id,
    name: nomComplet(moiProfil) || user?.email || 'Moi',
    color: colorFor(user?.id),
  }), [user?.id, user?.email, moiProfil])

  const templates = useMemo(() => allTemplates(templatesApi.templates), [templatesApi.templates])

  const ouvrir = pid => {
    if (petitEcran()) setPanneau(false)
    navigate(`/carnets/${id}/p/${pid}`)
  }

  async function creerPage(parentId = null, modele = null, { naviguer = true } = {}) {
    const fait = modele?.make()
    const p = await run(() => pagesApi.create({
      parentId,
      title: fait?.title ?? '',
      icon: modele?.icon ?? null,
      // Le contenu du modèle part en « seed » : le premier qui ouvre la page
      // (nous, à l'instant) le verse dans le document collaboratif.
      seed: fait?.blocks?.length ? fait.blocks : null,
    }))
    if (p && naviguer) navigate(`/carnets/${id}/p/${p.id}`, { state: { nouvelle: true } })
    return p
  }

  if (nb.loading) {
    return <div className="px-8 py-6" style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>
  }

  if (nb.error || !notebook) {
    return (
      <div className="px-8 py-6 fade-up">
        <div className="card" style={{ padding: '60px 40px', textAlign: 'center', maxWidth: 460, margin: '40px auto' }}>
          <div style={{ color: 'var(--ink-3)', marginBottom: 12 }}><Icon name="lock" size={24} /></div>
          <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 6 }}>Carnet introuvable</div>
          <div style={{ fontSize: 14, color: 'var(--ink-3)' }}>
            Il n'existe pas, ou sa portée ne vous inclut pas. Demandez à son auteur de vous inviter.
          </div>
          <Link to="/carnets" className="btn-ghost" style={{ display: 'inline-block', marginTop: 18, textDecoration: 'none' }}>
            Retour aux carnets
          </Link>
        </div>
      </div>
    )
  }

  const page = pageId ? pagesApi.tree.byId.get(pageId) : null
  const pageJetee = pageId && !page ? pagesApi.trashed.find(p => p.id === pageId) : null

  let contenu
  if (!pageId) {
    contenu = (
      <NotebookHome
        notebook={notebook}
        shares={shares}
        members={members}
        estAuteur={estAuteur}
        canWrite={canWrite}
        notebookApi={{ update: nb.update, invite: nb.invite, revoke: nb.revoke }}
        tree={pagesApi.tree}
        tasks={tasks}
        templates={templates}
        onCreatePage={(parentId, modele) => creerPage(parentId, modele)}
        onOpen={ouvrir}
      />
    )
  } else if (page) {
    contenu = (
      <PageView
        key={page.id}
        notebook={notebook}
        page={page}
        tree={pagesApi.tree}
        pagesApi={pagesApi}
        canWrite={canWrite}
        members={members}
        me={me}
        tasks={tasks}
        templates={templates}
        templatesApi={templatesApi}
        autoFocusTitle={Boolean(location.state?.nouvelle)}
        onOpenPage={ouvrir}
        onCreateSubpage={(parentId, naviguer) => creerPage(parentId, null, { naviguer })}
        onTrashed={p => navigate(p.parent_id && pagesApi.tree.byId.has(p.parent_id) ? `/carnets/${id}/p/${p.parent_id}` : `/carnets/${id}`)}
      />
    )
  } else {
    contenu = (
      <div style={{ maxWidth: 520, margin: '80px auto', textAlign: 'center', padding: '0 20px' }}>
        {pagesApi.loading ? (
          <div style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>
        ) : pageJetee ? (
          <>
            <div style={{ fontSize: 30, marginBottom: 8 }}>{pageJetee.icon || '📄'}</div>
            <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 6 }}>Cette page est à la corbeille</div>
            <div style={{ fontSize: 14, color: 'var(--ink-3)', marginBottom: 16 }}>
              « {pageJetee.title || 'Sans titre'} » a été mise à la corbeille. Vous pouvez la restaurer.
            </div>
            {canWrite && (
              <button className="btn-ember" onClick={() => run(() => pagesApi.restore(pageJetee.id), { succes: 'Page restaurée' })}>
                Restaurer la page
              </button>
            )}
          </>
        ) : (
          <>
            <div style={{ fontSize: 16, fontWeight: 500, marginBottom: 6 }}>Page introuvable</div>
            <div style={{ fontSize: 14, color: 'var(--ink-3)', marginBottom: 16 }}>Elle a peut-être été supprimée définitivement.</div>
            <Link to={`/carnets/${id}`} className="btn-ghost" style={{ textDecoration: 'none' }}>Accueil du carnet</Link>
          </>
        )}
      </div>
    )
  }

  return (
    <div className="nb-workspace">
      <aside className={`nb-sidebar ${panneau ? '' : 'nb-sidebar-closed'}`}>
        <div style={{ padding: '10px 10px 6px', display: 'flex', alignItems: 'center', gap: 6 }}>
          <Link to="/carnets" className="nb-icon-btn" title="Tous les carnets" aria-label="Tous les carnets">
            <Icon name="arrowL" size={14} />
          </Link>
          <Link to={`/carnets/${id}`} className={`nb-tree-row nb-notebook-link ${!pageId ? 'active' : ''}`} style={{ flex: 1, minWidth: 0 }}>
            <span style={{ fontSize: 15 }}>{notebook.icon || '📓'}</span>
            <span className="nb-tree-label" style={{ fontWeight: 500 }}>{notebook.title}</span>
          </Link>
          <button type="button" className="nb-icon-btn" onClick={() => setPanneau(false)} title="Masquer le panneau" aria-label="Masquer le panneau">
            <Icon name="chevronL" size={14} />
          </button>
        </div>

        <div style={{ padding: '0 8px 6px', display: 'flex', flexDirection: 'column', gap: 1 }}>
          <button type="button" className="nb-tree-row" onClick={() => setRecherche(true)}>
            <Icon name="search" size={14} />
            <span className="nb-tree-label">Rechercher</span>
            <span className="kbd" style={{ fontSize: 10 }}>Ctrl K</span>
          </button>
          {canWrite && (
            <button type="button" className="nb-tree-row" onClick={() => creerPage(null)}>
              <Icon name="plus" size={14} />
              <span className="nb-tree-label">Nouvelle page</span>
            </button>
          )}
        </div>

        <div className="nb-sidebar-section">Pages</div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '0 8px 12px' }}>
          {pagesApi.loading ? (
            <div style={{ fontSize: 12.5, color: 'var(--ink-4)', padding: '6px 8px' }}>Chargement…</div>
          ) : pagesApi.error ? (
            <div style={{ fontSize: 12.5, color: 'var(--bad)', padding: '6px 8px' }}>{pagesApi.error}</div>
          ) : (
            <PageTree
              tree={pagesApi.tree}
              notebookId={id}
              activeId={pageId}
              canWrite={canWrite}
              onOpen={ouvrir}
              onCreate={parentId => creerPage(parentId)}
              onMove={(pid, dest) => run(() => pagesApi.move(pid, dest))}
              onTrash={pid => run(async () => {
                await pagesApi.trash(pid)
                if (pid === pageId) navigate(`/carnets/${id}`)
              }, { succes: 'Page mise à la corbeille' })}
            />
          )}
        </div>

        <div style={{ borderTop: '1px solid var(--line)', padding: 8 }}>
          <button type="button" className="nb-tree-row" onClick={() => setCorbeille(true)}>
            <Icon name="trash" size={14} />
            <span className="nb-tree-label">Corbeille</span>
            {pagesApi.trashed.length > 0 && <span style={{ fontSize: 11.5, color: 'var(--ink-4)' }}>{pagesApi.trashed.length}</span>}
          </button>
        </div>
      </aside>

      <section className="nb-main">
        {!panneau && (
          <button type="button" className="nb-icon-btn nb-sidebar-reopen" onClick={() => setPanneau(true)} title="Afficher les pages" aria-label="Afficher les pages">
            <Icon name="list" size={15} />
          </button>
        )}
        {contenu}
      </section>

      <SearchModal open={recherche} onClose={() => setRecherche(false)} notebookId={id} />
      <TrashModal
        open={corbeille}
        onClose={() => setCorbeille(false)}
        trashed={pagesApi.trashed}
        membersById={membersById}
        onRestore={pagesApi.restore}
        onDestroy={pagesApi.destroy}
        onOpen={pid => { setCorbeille(false); ouvrir(pid) }}
      />
    </div>
  )
}
