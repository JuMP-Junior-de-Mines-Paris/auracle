import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route, Navigate } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import DirectoryPage from '../../features/directory/pages/DirectoryPage'
import CampagnesPage from '../../features/directory/pages/CampagnesPage'

const LIGNE = {
  contact: { id: 'c1', id_profil: '1', prenom: 'Ayoub', nom: 'Aalilija', groupe: 'EDF', secteur: 'energie', niveau: 'directeur' },
  total: 2400, nb_interactions: 0, deja_client: false, prospectable: true,
}

const ENREGISTRES = [
  { id: 's1', name: 'Énergie décideurs', partage: true, created_by: 'u1',
    criteria: { version: 2, filtres: { secteur: 'energie', niveau: 'decideurs', prospectables: true } } },
  // Un segment de l'ancien format (021) : ignoré plutôt que mal relu.
  { id: 's0', name: 'Ancien segment', partage: true, created_by: 'u1', criteria: { entreprises: ['Total'] } },
]

const hier = new Date(Date.now() - 864e5).toISOString().slice(0, 10)

function monter(route, { tables = {}, rpcs = {} } = {}) {
  sessionStorage.clear()
  state.client = makeSupabase({
    tables: {
      profiles: [{ id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'tresorier' }],
      prospecting_lists: [], segments: ENREGISTRES, followups: [],
      ...tables,
    },
    rpcs: {
      my_permissions: ['contacts.write'],
      annuaire_contacts: [LIGNE],
      annuaire_facettes: { total: 2400, secteurs: { energie: 1484 }, niveaux: {} },
      annuaire_vers_liste: 1000,
      ...rpcs,
    },
  })
  render(
    <MemoryRouter initialEntries={[route]}>
      <ToastProvider><AuthProvider>
        <Routes>
          <Route path="/annuaire" element={<DirectoryPage />} />
          <Route path="/annuaire/listes" element={<CampagnesPage />} />
          <Route path="/annuaire/listes/:id" element={<div>Page de la campagne</div>} />
          <Route path="/annuaire/relances" element={<Navigate to="/annuaire/listes?onglet=relances" replace />} />
        </Routes>
      </AuthProvider></ToastProvider>
    </MemoryRouter>
  )
  return state.client
}

const derniersFiltres = sb => sb.__calls.rpc.filter(r => r.name === 'annuaire_contacts').at(-1)?.args.filtres

beforeEach(() => vi.clearAllMocks())

describe('Filtres enregistrés (ex-segments)', () => {
  it('rejoue des filtres enregistrés, et ignore l’ancien format', async () => {
    const sb = monter('/annuaire')
    await waitFor(() => expect(screen.getByText('Filtres enregistrés (1)')).toBeInTheDocument())
    await userEvent.click(screen.getByText('Filtres enregistrés (1)'))
    expect(screen.queryByText('Ancien segment')).toBeNull()

    await userEvent.click(screen.getByText('Énergie décideurs'))
    await waitFor(() => expect(derniersFiltres(sb)).toEqual({ secteur: 'energie', niveau: 'decideurs', prospectables: true }))
  })

  it('enregistre les filtres en cours, au format de l’écran', async () => {
    const sb = monter('/annuaire')
    await waitFor(() => expect(screen.getByLabelText('Secteur')).toBeInTheDocument())
    // L'option n'existe qu'une fois les compteurs chargés : l'attendre, sinon la CI, plus lente, la rate.
    await screen.findByRole('option', { name: /^Énergie/ })
    await userEvent.selectOptions(screen.getByLabelText('Secteur'), 'energie')
    await userEvent.click(screen.getByText(/Filtres enregistrés/))
    await userEvent.click(screen.getByText('Enregistrer les filtres actuels'))
    await userEvent.type(screen.getByLabelText('Nom des filtres'), 'Énergie')
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'segments')
      expect(ins.payload.name).toBe('Énergie')
      expect(ins.payload.criteria.version).toBe(2)
      expect(ins.payload.criteria.filtres).toMatchObject({ secteur: 'energie', prospectables: true })
    })
  })

  it('verse tous les résultats dans une nouvelle campagne', async () => {
    const sb = monter('/annuaire')
    await waitFor(() => expect(screen.getByText(/2 400|2 400/)).toBeInTheDocument())
    await userEvent.click(screen.getByLabelText('Plus d’actions'))
    await userEvent.click(screen.getByText('Verser les résultats dans une campagne'))
    const fenetre = screen.getByRole('dialog')
    expect(within(fenetre).getByText(/les 1 000 plus prometteuses/)).toBeInTheDocument()
    await userEvent.type(within(fenetre).getByLabelText('Nom de la campagne'), 'Énergie Q1')
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Verser' }))

    await waitFor(() => expect(screen.getByText('Page de la campagne')).toBeInTheDocument())
    expect(sb.__calls.insert.find(i => i.table === 'prospecting_lists').payload.name).toBe('Énergie Q1')
    expect(sb.__calls.rpc.find(r => r.name === 'annuaire_vers_liste').args).toEqual({ filtres: { prospectables: true }, p_list: 'new-id', sans_conflits: false })
  })
})

describe('Campagnes et relances sur un seul écran', () => {
  it('ouvre sur les campagnes, avec l’onglet des relances et leur retard', async () => {
    monter('/annuaire/listes', { tables: { followups: [{ id: 'f1', prenom: 'Jean', nom: 'Dupont', status: 'contacte', next_action_at: hier, echeance: 'en_retard' }] } })
    await waitFor(() => expect(screen.getByRole('tab', { name: 'Campagnes' })).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(within(screen.getByRole('tab', { name: /Mes relances/ })).getByText('1')).toBeInTheDocument())
    expect(screen.getByText('Vos campagnes')).toBeInTheDocument()
  })

  it('l’ancienne adresse des relances mène à l’onglet', async () => {
    monter('/annuaire/relances')
    await waitFor(() => expect(screen.getByRole('tab', { name: /Mes relances/ })).toHaveAttribute('aria-selected', 'true'))
    expect(screen.getByText(/Les contacts dont une relance est prévue/)).toBeInTheDocument()
  })
})
