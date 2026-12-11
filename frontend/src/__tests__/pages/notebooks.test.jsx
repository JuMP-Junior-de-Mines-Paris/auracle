import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

// L'éditeur collaboratif (BlockNote + Yjs) est testé à part ; ici on ne
// vérifie que ce qui l'entoure.
vi.mock('../../features/notebooks/editor/PageEditor', () => ({
  default: ({ pageId }) => <div data-testid="editeur">Éditeur de {pageId}</div>,
}))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import NotebooksPage from '../../features/notebooks/pages/NotebooksPage'
import NotebookPage from '../../features/notebooks/pages/NotebookPage'
import { porteeMeta, PORTEES } from '../../features/notebooks/hooks/useNotebooks'

const CARNET = {
  id: 'n1', title: 'Réunions de bureau', description: 'Comptes rendus hebdomadaires',
  icon: '📓', visibility: 'bureau', archived: false, created_by: 'u1',
  auteur_prenom: 'Léah', auteur_nom: 'Toledano',
  nb_notes: 3, nb_todos: 5, nb_todos_ouverts: 2, nb_pages: 4,
  derniere_activite: '2026-09-10T10:00:00Z', created_at: '2026-09-01T10:00:00Z',
}

const PAGE = {
  id: 'p1', notebook_id: 'n1', parent_id: null, title: 'Budget 2027', icon: '💰', cover: null,
  position: 0, trashed_at: null, created_by: 'u1', created_at: '2026-11-20T10:00:00Z',
  updated_at: '2026-11-21T10:00:00Z', updated_by: 'u1',
}

function monter(ui, { tables = {}, rpcs = {}, route = '/carnets', chemins = ['/carnets'] } = {}) {
  state.client = makeSupabase({
    tables: { profiles: [{ id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'president' }], ...tables },
    rpcs: { my_permissions: ['admin.full'], ...rpcs },
  })
  render(
    <MemoryRouter initialEntries={[route]}>
      <ToastProvider><AuthProvider>
        <Routes>{chemins.map(c => <Route key={c} path={c} element={ui} />)}</Routes>
      </AuthProvider></ToastProvider>
    </MemoryRouter>
  )
  return state.client
}

beforeEach(() => vi.clearAllMocks())

describe('Portées de partage', () => {
  it('couvre les deux cercles et les deux extrêmes', () => {
    expect(PORTEES.map(p => p.code)).toEqual(['prive', 'bureau', 'bureau_etendu', 'tous'])
  })

  it('retombe sur « bureau » pour une portée inconnue — jamais sur « tous »', () => {
    // Un défaut trop ouvert exposerait un carnet ; trop fermé ne fait que gêner.
    expect(porteeMeta('nimporte_quoi').code).toBe('bureau')
    expect(porteeMeta(undefined).code).toBe('bureau')
  })
})

describe('Liste des carnets', () => {
  it('situe un carnet sans avoir à l’ouvrir', async () => {
    monter(<NotebooksPage />, { tables: { notebooks_overview: [CARNET] } })
    await waitFor(() => expect(screen.getByText('Réunions de bureau')).toBeInTheDocument())
    expect(screen.getByText('Comptes rendus hebdomadaires')).toBeInTheDocument()
    expect(screen.getByText('4 pages')).toBeInTheDocument()
    expect(screen.getByText('2 / 5 à faire')).toBeInTheDocument()
    expect(screen.getByText('Bureau')).toBeInTheDocument()
  })

  it('crée un carnet « bureau » par défaut', async () => {
    const sb = monter(<NotebooksPage />, { tables: { notebooks_overview: [] } })
    await waitFor(() => expect(screen.getByText('Aucun carnet')).toBeInTheDocument())

    await userEvent.click(screen.getByText('Nouveau carnet'))
    await userEvent.type(screen.getByPlaceholderText(/Titre du carnet/), 'Passation')
    await userEvent.click(screen.getByText('Créer le carnet'))

    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'notebooks')
      expect(ins.payload.title).toBe('Passation')
      expect(ins.payload.visibility).toBe('bureau')
    })
  })

  it('propose les quatre portées à la création', async () => {
    monter(<NotebooksPage />, { tables: { notebooks_overview: [] } })
    await waitFor(() => expect(screen.getByText('Aucun carnet')).toBeInTheDocument())
    await userEvent.click(screen.getByText('Nouveau carnet'))
    for (const p of PORTEES) {
      expect(screen.getAllByText(p.label).length).toBeGreaterThan(0)
    }
  })

  it('montre les pages récentes, tous carnets confondus', async () => {
    monter(<NotebooksPage />, {
      tables: { notebooks_overview: [CARNET], notebook_pages: [{ ...PAGE, notebook: { title: 'Réunions de bureau', icon: '📓' } }] },
    })
    await waitFor(() => expect(screen.getByText('Modifiées récemment')).toBeInTheDocument())
    expect(screen.getAllByText('Budget 2027').length).toBeGreaterThan(0)
  })
})

describe('Accueil d’un carnet', () => {
  const ouvrir = (tables = {}) => monter(<NotebookPage />, {
    route: '/carnets/n1', chemins: ['/carnets/:id', '/carnets/:id/p/:pageId'],
    tables: { notebooks_overview: [CARNET], notebook_shares: [], notebook_pages: [PAGE], tasks: [], page_templates: [], ...tables },
  })

  it('montre les pages, les modèles et les points à faire', async () => {
    ouvrir()
    await waitFor(() => expect(screen.getAllByText('Réunions de bureau').length).toBeGreaterThan(0))
    expect(screen.getAllByText('Budget 2027').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Nouvelle page').length).toBeGreaterThan(0)
    expect(screen.getByText(/Compte rendu de réunion/)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('Un point à traiter…')).toBeInTheDocument()
  })

  it('une nouvelle page est rangée dans le carnet', async () => {
    const sb = ouvrir({ notebook_pages: [] })
    await waitFor(() => expect(screen.getAllByText('Nouvelle page').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('Nouvelle page')[0])

    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'notebook_pages')
      expect(ins.payload.notebook_id).toBe('n1')
      expect(ins.payload.parent_id).toBeNull()
      expect(ins.payload.created_by).toBe('u1')
      expect(ins.payload.seed).toBeUndefined()
    })
  })

  it('partir d’un modèle confie son contenu à la page, à verser à l’ouverture', async () => {
    const sb = ouvrir({ notebook_pages: [] })
    await waitFor(() => expect(screen.getByText(/Compte rendu de réunion/)).toBeInTheDocument())
    await userEvent.click(screen.getByText(/Compte rendu de réunion/))

    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'notebook_pages')
      expect(ins.payload.title).toMatch(/^Réunion du /)
      expect(ins.payload.icon).toBe('📝')
      expect(Array.isArray(ins.payload.seed)).toBe(true)
      // Les actions du compte rendu sont de vraies tâches.
      expect(ins.payload.seed.some(b => b.type === 'task')).toBe(true)
    })
  })

  it('un point ajouté est une TÂCHE rattachée au carnet', async () => {
    const sb = ouvrir()
    await waitFor(() => expect(screen.getByPlaceholderText('Un point à traiter…')).toBeInTheDocument())

    await userEvent.type(screen.getByPlaceholderText('Un point à traiter…'), 'Relancer le partenaire')
    await userEvent.click(screen.getByLabelText('Ajouter le point'))

    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'tasks')
      expect(ins.payload.title).toBe('Relancer le partenaire')
      // Rattachée au carnet, pas à une mission : c'est ce qui la fait
      // remonter dans « Mes tâches » sans l'inventer ailleurs.
      expect(ins.payload.notebook_id).toBe('n1')
      expect(ins.payload.mission_id).toBeNull()
      // Pas de page : la colonne n'est pas envoyée du tout.
      expect('page_id' in ins.payload).toBe(false)
    })
  })

  it('dit pourquoi on ne voit pas un carnet, au lieu d’une page vide', async () => {
    monter(<NotebookPage />, {
      route: '/carnets/inconnu', chemins: ['/carnets/:id'],
      tables: { notebooks_overview: [], notebook_shares: [], notebook_pages: [], tasks: [] },
    })
    await waitFor(() => expect(screen.getByText('Carnet introuvable')).toBeInTheDocument())
    expect(screen.getByText(/portée ne vous inclut pas/)).toBeInTheDocument()
  })
})

describe('Une page', () => {
  const ouvrirPage = (tables = {}, rpcs = {}) => monter(<NotebookPage />, {
    route: '/carnets/n1/p/p1', chemins: ['/carnets/:id', '/carnets/:id/p/:pageId'],
    tables: { notebooks_overview: [CARNET], notebook_shares: [], notebook_pages: [PAGE], tasks: [], page_templates: [], ...tables },
    rpcs,
  })

  it('affiche le titre, le fil d’Ariane et l’éditeur', async () => {
    ouvrirPage()
    await waitFor(() => expect(screen.getByLabelText('Titre de la page')).toHaveValue('Budget 2027'))
    expect(await screen.findByTestId('editeur')).toHaveTextContent('Éditeur de p1')
    expect(screen.getAllByText(/Réunions de bureau/).length).toBeGreaterThan(0)
  })

  it('renommer la page met à jour son titre', async () => {
    const sb = ouvrirPage()
    const titre = await screen.findByLabelText('Titre de la page')
    await userEvent.clear(titre)
    await userEvent.type(titre, 'Budget 2028')
    await userEvent.tab()

    await waitFor(() => {
      const maj = sb.__calls.update.filter(u => u.table === 'notebook_pages').at(-1)
      expect(maj.payload.title).toBe('Budget 2028')
    })
  })

  it('lecture seule quand la base refuse l’écriture', async () => {
    ouvrirPage({}, { can_write_notebook: false })
    const titre = await screen.findByLabelText('Titre de la page')
    expect(titre).toHaveAttribute('readonly')
    expect(screen.getByText('Lecture seule')).toBeInTheDocument()
  })

  it('une page à la corbeille propose d’être restaurée', async () => {
    const sb = ouvrirPage({ notebook_pages: [{ ...PAGE, trashed_at: '2026-11-30T10:00:00Z' }] }, { set_page_trashed: null })
    await waitFor(() => expect(screen.getByText('Cette page est à la corbeille')).toBeInTheDocument())
    await userEvent.click(screen.getByText('Restaurer la page'))
    await waitFor(() => {
      expect(sb.__calls.rpc).toContainEqual({ name: 'set_page_trashed', args: { p: 'p1', trashed: false } })
    })
  })
})
