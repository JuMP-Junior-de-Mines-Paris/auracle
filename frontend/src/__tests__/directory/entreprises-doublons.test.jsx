import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import DirectoryPage from '../../features/directory/pages/DirectoryPage'
import { resumerConflits, phrasesConflitsContact } from '../../features/directory/lib/annuaire'

const APPROCHE = {
  contact_id: 'c1', prenom: 'Ayoub', nom: 'AALILIJA', groupe: 'Société Générale', motif: 'approche',
  par_id: 'u2', par_nom: 'Octavien Piguet', quand: '2026-11-26T16:45:00Z', detail: 'linkedin',
}
const MISSION = {
  contact_id: 'c2', prenom: 'Brice', nom: 'BOHUON', groupe: 'EDF', motif: 'mission',
  par_id: 'u3', par_nom: 'César Colombo', quand: null, detail: 'Étude H2',
}

const LIGNE = {
  contact: { id: 'c1', id_profil: '1', prenom: 'Ayoub', nom: 'Aalilija', groupe: 'Société Générale', secteur: 'finance', niveau: 'directeur' },
  total: 2400, nb_interactions: 0, deja_client: false, prospectable: true,
}

const ENTREPRISE = {
  groupe: 'EDF', secteur: 'energie', nb: 356, nb_decideurs: 51, deja_client: true, nb_missions: 1,
  mission_en_cours: true, derniere_approche: null, derniere_approche_par: null, approches_90j: 0, total: 5188,
}

const FICHE = {
  groupe: 'EDF', secteur: 'energie', nb_fiches: 374, nb_prospectables: 356, nb_decideurs: 51, nb_approches: 0,
  libelles: [{ nom: 'EDF', nb: 266 }, { nom: 'EDF R&D', nb: 14 }],
  missions: [{ id: 'm1', titre: 'Étude H2', statut: 'active', client: 'EDF R&D', chef: 'César Colombo', creee: '2026-11-01' }],
  approches: [],
  personnes: [{ id: 'c2', prenom: 'Brice', nom: 'BOHUON', titre_poste: 'Secrétaire général', niveau: 'dirigeant', annee: 1998 }],
  suivis: [],
  campagnes: [{ id: null, nom: null, par_id: 'u3', par: 'César Colombo', nb: 4 }],
}

function monter(route, { tables = {}, rpcs = {} } = {}) {
  sessionStorage.clear()
  state.client = makeSupabase({
    tables: {
      profiles: [{ id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'tresorier' }],
      prospecting_lists: [], segments: [],
      ...tables,
    },
    rpcs: {
      my_permissions: ['contacts.write'],
      annuaire_contacts: [LIGNE],
      annuaire_facettes: { total: 2400, secteurs: {}, niveaux: {} },
      annuaire_vers_liste: 3,
      conflits_campagne: [],
      annuaire_entreprises: [ENTREPRISE],
      entreprise_fiche: FICHE,
      ...rpcs,
    },
  })
  render(
    <MemoryRouter initialEntries={[route]}>
      <ToastProvider><AuthProvider>
        <Routes>
          <Route path="/annuaire" element={<DirectoryPage />} />
          <Route path="/annuaire/listes/:id" element={<div>Page de la campagne</div>} />
        </Routes>
      </AuthProvider></ToastProvider>
    </MemoryRouter>
  )
  return state.client
}

const appels = (sb, nom) => sb.__calls.rpc.filter(r => r.name === nom)

beforeEach(() => vi.clearAllMocks())

describe('Doublons, en phrases', () => {
  it('range par motif, et les missions par entreprise plutôt que fiche par fiche', () => {
    const autre = { ...MISSION, contact_id: 'c3', prenom: 'Claire', nom: 'D' }
    const r = resumerConflits([APPROCHE, MISSION, autre], 'u1')
    expect(r.n).toBe(3)
    expect(r.groupes.map(g => g.titre)).toEqual([
      '1 approchée il y a moins de 90 jours',
      '2 chez une entreprise en mission avec la JuMP',
    ])
    expect(r.groupes[0].lignes[0].detail).toMatch(/^par Octavien Piguet le 26 nov\. \(LinkedIn\)$/)
    expect(r.groupes[1].lignes).toEqual([
      { cle: 'EDF|Étude H2', nom: 'EDF — 2 fiches', detail: 'mission « Étude H2 », chef de projet César Colombo' },
    ])
  })

  it('dit « vous » pour soi, et tait le nom des campagnes qu’on ne peut pas lire', () => {
    const a = { ...APPROCHE, motif: 'campagne', par_id: 'u1', detail: 'Énergie Q1' }
    const b = { ...APPROCHE, motif: 'campagne', par_id: 'u2', detail: null }
    expect(resumerConflits([a, b], 'u1').groupes[0].lignes[0].detail)
      .toBe('« Énergie Q1 », la vôtre · une campagne d’Octavien Piguet')
  })

  it('dans le volet d’un contact, n’annonce pas ses propres approches', () => {
    const mienne = { ...APPROCHE, par_id: 'u1' }
    expect(phrasesConflitsContact([mienne, MISSION], 'u1')).toEqual([
      'EDF est en mission avec la JuMP : « Étude H2 », chef de projet César Colombo',
    ])
  })
})

describe('Alerte de doublon à l’ajout', () => {
  it('signale les doublons avant de verser, et les écarte par défaut', async () => {
    const sb = monter('/annuaire', { rpcs: { conflits_campagne: [APPROCHE, MISSION] } })
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    await userEvent.click(screen.getByLabelText('Plus d’actions'))
    await userEvent.click(screen.getByText('Verser les résultats dans une campagne'))
    const fenetre = screen.getByRole('dialog')

    await waitFor(() => expect(within(fenetre).getByText('2 fiches demandent attention')).toBeInTheDocument())
    expect(within(fenetre).getByText('1 approchée il y a moins de 90 jours')).toBeInTheDocument()
    expect(within(fenetre).getByLabelText('Ne pas les ajouter')).toBeChecked()
    expect(appels(sb, 'conflits_campagne')[0].args).toEqual({ filtres: { prospectables: true }, p_list: null })

    await userEvent.type(within(fenetre).getByLabelText('Nom de la campagne'), 'Énergie Q1')
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Verser' }))
    await waitFor(() => expect(screen.getByText('Page de la campagne')).toBeInTheDocument())
    expect(appels(sb, 'annuaire_vers_liste')[0].args).toEqual({ filtres: { prospectables: true }, p_list: 'new-id', sans_conflits: true })
  })

  it('on peut passer outre', async () => {
    const sb = monter('/annuaire', { rpcs: { conflits_campagne: [APPROCHE] } })
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    await userEvent.click(screen.getByLabelText('Plus d’actions'))
    await userEvent.click(screen.getByText('Verser les résultats dans une campagne'))
    const fenetre = screen.getByRole('dialog')
    await userEvent.click(await within(fenetre).findByLabelText('Ne pas l’ajouter'))
    await userEvent.type(within(fenetre).getByLabelText('Nom de la campagne'), 'Tout')
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Verser' }))
    await waitFor(() => expect(appels(sb, 'annuaire_vers_liste')).toHaveLength(1))
    expect(appels(sb, 'annuaire_vers_liste')[0].args.sans_conflits).toBe(false)
  })

  it('une sélection rejoint une campagne existante, et l’on reste dans l’annuaire', async () => {
    const sb = monter('/annuaire', { tables: { prospecting_lists: [{ id: 'l1', name: 'Énergie Q1', created_by: 'u1' }] }, rpcs: { annuaire_vers_liste: 1 } })
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    await userEvent.click(screen.getByLabelText('Sélectionner Ayoub Aalilija'))
    await userEvent.click(screen.getByRole('button', { name: /Ajouter à une campagne/ }))
    const fenetre = screen.getByRole('dialog')
    expect(within(fenetre).getByText(/1 fiche sélectionnée/)).toBeInTheDocument()

    await waitFor(() => expect(within(fenetre).getByRole('button', { name: 'Ajouter' })).toBeEnabled())
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Ajouter' }))
    await waitFor(() => expect(screen.getByText('1 fiche ajoutée à « Énergie Q1 »')).toBeInTheDocument())
    expect(appels(sb, 'annuaire_vers_liste')[0].args).toEqual({ filtres: { ids: ['c1'] }, p_list: 'l1', sans_conflits: false })
    expect(appels(sb, 'conflits_campagne').at(-1).args).toEqual({ filtres: { ids: ['c1'] }, p_list: 'l1' })
    expect(screen.queryByText('Page de la campagne')).toBeNull()
  })

  it('le volet d’un contact dit ce qu’il faut savoir avant de l’approcher', async () => {
    monter('/annuaire', { rpcs: { conflits_campagne: [APPROCHE] } })
    await userEvent.click(await screen.findByText('Ayoub AALILIJA'))
    const avant = await screen.findByLabelText('Avant d’approcher')
    expect(within(avant).getByText(/^Approche récente par Octavien Piguet le 26 nov\. \(LinkedIn\)$/)).toBeInTheDocument()
  })
})

describe('Vue Entreprises', () => {
  it('regroupe les fiches filtrées par entreprise', async () => {
    const sb = monter('/annuaire?vue=entreprises')
    await waitFor(() => expect(screen.getByText('EDF')).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: /Entreprises/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(/5\s188 entreprises/)).toBeInTheDocument()
    expect(screen.getByText('mission en cours')).toBeInTheDocument()
    expect(screen.getByText('dont 51 décideurs')).toBeInTheDocument()
    expect(screen.getByText('Jamais approchée')).toBeInTheDocument()
    expect(appels(sb, 'annuaire_entreprises')[0].args).toEqual({ filtres: { prospectables: true }, tri: 'decideurs', lim: 50, off: 0 })

    await userEvent.selectOptions(screen.getByLabelText('Trier'), 'recentes')
    await waitFor(() => expect(appels(sb, 'annuaire_entreprises').at(-1).args.tri).toBe('recentes'))
  })

  it('n’interroge pas les entreprises tant qu’on regarde les personnes', async () => {
    const sb = monter('/annuaire')
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    expect(appels(sb, 'annuaire_entreprises')).toHaveLength(0)
    await userEvent.click(screen.getByRole('tab', { name: /Entreprises/ }))
    await waitFor(() => expect(screen.getByText('EDF')).toBeInTheDocument())
  })

  it('la fiche d’une entreprise mène à ses personnes', async () => {
    const sb = monter('/annuaire?vue=entreprises')
    await userEvent.click(await screen.findByText('EDF'))
    const fiche = await screen.findByRole('dialog', { name: 'Entreprise EDF' })
    await waitFor(() => expect(within(fiche).getByText(/Mission en cours : « Étude H2 »/)).toBeInTheDocument())
    expect(within(fiche).getByText(/Chef de projet : César Colombo/)).toBeInTheDocument()
    expect(within(fiche).getByText('César Colombo')).toBeInTheDocument()          // tient une campagne
    expect(within(fiche).getByText('Brice BOHUON')).toBeInTheDocument()
    expect(within(fiche).getByText(/Regroupe : EDF \(266\), EDF R&D \(14\)/)).toBeInTheDocument()

    await userEvent.click(within(fiche).getByRole('button', { name: 'Voir les 356 personnes' }))
    await waitFor(() => expect(screen.getByRole('tab', { name: /Personnes/ })).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(appels(sb, 'annuaire_contacts').at(-1).args.filtres).toEqual({ prospectables: true, groupe: 'EDF' }))
    expect(screen.getByText('Entreprise : EDF')).toBeInTheDocument()
  })

  it('verse toute une entreprise dans une campagne', async () => {
    const sb = monter('/annuaire?vue=entreprises')
    await userEvent.click(await screen.findByText('EDF'))
    const fiche = await screen.findByRole('dialog', { name: 'Entreprise EDF' })
    await userEvent.click(within(fiche).getByRole('button', { name: /Verser dans une campagne/ }))
    const fenetre = await screen.findByRole('dialog')
    expect(within(fenetre).getByText(/Les 356 fiches qui correspondent/)).toBeInTheDocument()
    await userEvent.type(within(fenetre).getByLabelText('Nom de la campagne'), 'EDF')
    await waitFor(() => expect(within(fenetre).getByRole('button', { name: 'Verser' })).toBeEnabled())
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Verser' }))
    await waitFor(() => expect(appels(sb, 'annuaire_vers_liste')).toHaveLength(1))
    expect(appels(sb, 'annuaire_vers_liste')[0].args.filtres).toEqual({ prospectables: true, groupe: 'EDF' })
  })
})
