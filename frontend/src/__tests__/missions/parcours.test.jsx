import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import MissionDetailPage from '../../features/missions/pages/MissionDetailPage'
import MissionsPage from '../../features/missions/pages/MissionsPage'
import MesEtapes from '../../features/missions/components/MesEtapes'
import { avancement, lienValide, parPhase, versModeleSql } from '../../features/missions/lib/parcours'

const MISSION = {
  id: 'm1', title: 'Étude H2', client_name: 'EDF', status: 'active',
  created_by: 'u1', chef_de_projet: 'u1', chef: { prenom: 'Léah', nom: 'Toledano' },
}

const base = { mission_id: 'm1', manquants: [], prerequis: [], je_peux_faire: true, je_peux_valider: false, en_retard: false }
const ETAPES = [
  { ...base, id: 'e1', code: 'pc_redaction', position: 20, phase: 'Avant-vente', libelle: 'Proposition commerciale rédigée et relue',
    statut: 'terminee', validation: 'quality.review', preuve_requise: true, preuve_url: 'https://drive/pc',
    fait_at: '2026-11-20T10:00:00Z', fait_par_nom: 'Léah Toledano', valide_at: '2026-11-21T10:00:00Z', valide_par_nom: 'Paul Martin' },
  { ...base, id: 'e4', code: 'pc_acceptee', position: 40, phase: 'Avant-vente', libelle: 'Proposition acceptée par le client',
    statut: 'a_faire', preuve_requise: true, sans_objet_possible: true, echeance_effective: '2026-12-10' },
  { ...base, id: 'e2', code: 'ce_redaction', position: 50, phase: 'Contractualisation', libelle: 'Convention d’étude rédigée et relue',
    statut: 'a_valider', validation: 'quality.review', preuve_requise: true, preuve_url: 'https://drive/ce',
    fait_at: '2026-11-25T10:00:00Z', fait_par_nom: 'Léah Toledano', je_peux_valider: true, en_retard: true },
  { ...base, id: 'e3', code: 'ce_signature_client', position: 60, phase: 'Contractualisation', libelle: 'CE signée par le client',
    statut: 'bloquee', preuve_requise: true, prerequis: ['ce_redaction'], manquants: ['Convention d’étude rédigée et relue'] },
]

function monter(route, ui, { tables = {}, rpcs = {}, permissions = ['missions.create'] } = {}) {
  state.client = makeSupabase({
    tables: {
      profiles: [{ id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'chef_de_projet' }],
      missions: [MISSION], mission_team: [], milestones: [], meetings: [],
      mission_etapes_etat: ETAPES, mission_etape_evenements: [],
      ...tables,
    },
    rpcs: {
      my_permissions: permissions,
      parcours_demarrer: 21, etape_faire: null, etape_valider: null, etape_annuler: null, etape_echeance: null,
      parcours_modele_enregistrer: 3,
      ...rpcs,
    },
  })
  render(
    <MemoryRouter initialEntries={[route]}>
      <ToastProvider><AuthProvider>
        <Routes>
          <Route path="/missions" element={<MissionsPage />} />
          <Route path="/missions/:id" element={<MissionDetailPage />} />
          <Route path="/" element={ui} />
        </Routes>
      </AuthProvider></ToastProvider>
    </MemoryRouter>
  )
  return state.client
}

const appels = (sb, nom) => sb.__calls.rpc.filter(r => r.name === nom)
const ligne = libelle => screen.getByText(libelle).closest('.pq-etape')

beforeEach(() => vi.clearAllMocks())

describe('Parcours : regroupements', () => {
  it('range par phase, compte l’avancement et désigne la prochaine étape', () => {
    expect(parPhase(ETAPES).map(p => [p.phase, p.etapes.length, p.faites])).toEqual([
      ['Avant-vente', 2, 1], ['Contractualisation', 2, 0],
    ])
    const a = avancement(ETAPES)
    expect(a).toMatchObject({ faites: 1, total: 4, pct: 25, aValider: 1, enRetard: 1 })
    expect(a.prochaine.libelle).toBe('Proposition acceptée par le client')
  })

  it('n’envoie pas un prérequis placé après l’étape, et n’accepte que des liens http(s)', () => {
    const sql = versModeleSql([
      { code: 'a', phase: 'P', libelle: ' A ', prerequis: ['b'] },
      { code: 'b', phase: 'P', libelle: 'B', prerequis: ['a'], delai_jours: '' },
    ])
    expect(sql[0]).toMatchObject({ libelle: 'A', prerequis: [] })
    expect(sql[1]).toMatchObject({ prerequis: ['a'], delai_jours: null })
    expect(lienValide('https://drive.google.com/x')).toBe(true)
    expect(lienValide('drive/x')).toBe(false)
    expect(lienValide('https://a b')).toBe(false)
  })
})

describe('Parcours d’une mission', () => {
  it('montre l’avancement, ce qui est fait, à valider et bloqué', async () => {
    monter('/missions/m1?onglet=parcours')
    await waitFor(() => expect(screen.getByText('Proposition commerciale rédigée et relue')).toBeInTheDocument())
    expect(screen.getByText(/étapes/).textContent).toMatch(/1\s*\/ 4 étapes/)
    expect(screen.getByText('1 à valider')).toBeInTheDocument()
    expect(screen.getByText('1 en retard')).toBeInTheDocument()
    expect(within(ligne('Proposition commerciale rédigée et relue')).getByRole('link', { name: /Document/ }))
      .toHaveAttribute('href', 'https://drive/pc')
    expect(screen.getByText(/validée par Paul Martin/)).toBeInTheDocument()
    expect(within(ligne('CE signée par le client')).getByText(/Après « Convention d’étude rédigée et relue »/)).toBeInTheDocument()
    expect(within(ligne('CE signée par le client')).queryByRole('button', { name: /Fait/ })).toBeNull()
  })

  it('exige un lien quand l’étape demande un document', async () => {
    const sb = monter('/missions/m1?onglet=parcours')
    await waitFor(() => expect(screen.getByText('Proposition acceptée par le client')).toBeInTheDocument())
    const l = ligne('Proposition acceptée par le client')
    await userEvent.click(within(l).getByRole('button', { name: /Fait/ }))
    const bouton = within(l).getByRole('button', { name: 'Marquer comme fait' })
    expect(bouton).toBeDisabled()
    await userEvent.type(within(l).getByLabelText('Lien vers le document'), 'pas un lien')
    expect(bouton).toBeDisabled()
    await userEvent.clear(within(l).getByLabelText('Lien vers le document'))
    await userEvent.type(within(l).getByLabelText('Lien vers le document'), 'https://mail/accord')
    await userEvent.click(bouton)
    await waitFor(() => expect(appels(sb, 'etape_faire')).toHaveLength(1))
    expect(appels(sb, 'etape_faire')[0].args).toEqual({ p_etape: 'e4', p_preuve: 'https://mail/accord', p_note: null, p_sans_objet: false })
  })

  it('une étape sans objet se justifie', async () => {
    const sb = monter('/missions/m1?onglet=parcours')
    await waitFor(() => expect(screen.getByText('Proposition acceptée par le client')).toBeInTheDocument())
    const l = ligne('Proposition acceptée par le client')
    await userEvent.click(within(l).getByRole('button', { name: 'Sans objet…' }))
    expect(within(l).getByRole('button', { name: 'Déclarer sans objet' })).toBeDisabled()
    await userEvent.type(within(l).getByLabelText('Motif'), 'Client récurrent, CE directe')
    await userEvent.click(within(l).getByRole('button', { name: 'Déclarer sans objet' }))
    await waitFor(() => expect(appels(sb, 'etape_faire')).toHaveLength(1))
    expect(appels(sb, 'etape_faire')[0].args).toEqual({ p_etape: 'e4', p_preuve: null, p_note: 'Client récurrent, CE directe', p_sans_objet: true })
  })

  it('la qualité valide, ou renvoie à corriger avec un motif', async () => {
    const sb = monter('/missions/m1?onglet=parcours')
    await waitFor(() => expect(screen.getByText('Convention d’étude rédigée et relue')).toBeInTheDocument())
    const l = ligne('Convention d’étude rédigée et relue')
    await userEvent.click(within(l).getByRole('button', { name: /Valider/ }))
    await waitFor(() => expect(appels(sb, 'etape_valider')).toHaveLength(1))
    expect(appels(sb, 'etape_valider')[0].args).toEqual({ p_etape: 'e2', p_ok: true, p_motif: null })

    await userEvent.click(within(l).getByRole('button', { name: 'Refuser' }))
    await userEvent.type(within(l).getByLabelText('Motif du refus'), 'Il manque les clauses de confidentialité')
    await userEvent.click(within(l).getByRole('button', { name: 'Renvoyer à corriger' }))
    await waitFor(() => expect(appels(sb, 'etape_valider')).toHaveLength(2))
    expect(appels(sb, 'etape_valider')[1].args).toEqual({ p_etape: 'e2', p_ok: false, p_motif: 'Il manque les clauses de confidentialité' })
  })

  it('qui ne peut pas valider voit qui on attend', async () => {
    const etapes = ETAPES.map(e => (e.id === 'e2' ? { ...e, je_peux_valider: false } : e))
    monter('/missions/m1?onglet=parcours', null, { tables: { mission_etapes_etat: etapes } })
    await waitFor(() => expect(screen.getByText('Convention d’étude rédigée et relue')).toBeInTheDocument())
    const l = ligne('Convention d’étude rédigée et relue')
    expect(within(l).getByText('En relecture qualité')).toBeInTheDocument()
    expect(within(l).queryByRole('button', { name: /Valider/ })).toBeNull()
  })

  it('une mission sans parcours peut le démarrer', async () => {
    const sb = monter('/missions/m1?onglet=parcours', null, { tables: { mission_etapes_etat: [] } })
    await userEvent.click(await screen.findByRole('button', { name: 'Démarrer le parcours' }))
    await waitFor(() => expect(appels(sb, 'parcours_demarrer')).toHaveLength(1))
    expect(appels(sb, 'parcours_demarrer')[0].args).toEqual({ p_mission: 'm1' })
  })
})

describe('Suivi qualité', () => {
  const SUIVI = [
    { mission_id: 'm2', title: 'Audit énergie', client_name: 'ENGIE', status: 'active', chef_nom: 'Tom Durand',
      nb_etapes: 21, nb_terminees: 15, nb_a_valider: 0, nb_en_retard: 0, prochaine: 'PV de recette signé par le client', prochaine_statut: 'a_faire', phase: 'Clôture' },
    { mission_id: 'm1', title: 'Étude H2', client_name: 'EDF', status: 'active', chef_nom: 'Léah Toledano',
      nb_etapes: 21, nb_terminees: 3, nb_a_valider: 1, nb_en_retard: 2, prochaine: 'Convention d’étude rédigée et relue', prochaine_statut: 'a_valider', phase: 'Contractualisation' },
  ]
  const A_RELIRE = [{ ...ETAPES[2], action: 'valider', mission_titre: 'Étude H2' }]

  it('met les retards en tête, et les relectures de la qualité au-dessus', async () => {
    monter('/missions?vue=qualite', null, { tables: { parcours_missions: SUIVI, mes_etapes_parcours: A_RELIRE } })
    await waitFor(() => expect(screen.getByText('Audit énergie')).toBeInTheDocument())
    expect(screen.getByRole('tab', { name: /Suivi qualité/ })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByText(/2 étapes en retard/)).toBeInTheDocument()
    const rangees = screen.getAllByRole('row').slice(1)
    expect(within(rangees[0]).getByText('Étude H2')).toBeInTheDocument()
    expect(screen.getByText('À relire par vous')).toBeInTheDocument()

    await userEvent.click(screen.getByText('Convention d’étude rédigée et relue', { selector: 'span' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Parcours' })).toBeInTheDocument())
  })

  it('la qualité règle le parcours type, sans prérequis placé après', async () => {
    const modele = [
      { id: 'p1', code: 'a', position: 10, phase: 'Avant-vente', libelle: 'Rendez-vous', prerequis: [], preuve_requise: false, sans_objet_possible: false, validation: null, responsable_role: null, delai_jours: null },
      { id: 'p2', code: 'b', position: 20, phase: 'Avant-vente', libelle: 'Proposition relue', prerequis: ['a'], preuve_requise: true, sans_objet_possible: false, validation: 'quality.review', responsable_role: null, delai_jours: 7 },
      { id: 'p3', code: 'c', position: 30, phase: 'Contractualisation', libelle: 'CE signée', prerequis: ['b'], preuve_requise: true, sans_objet_possible: false, validation: null, responsable_role: null, delai_jours: 14 },
    ]
    const sb = monter('/missions?vue=qualite', null, {
      permissions: ['quality.manage_process'],
      tables: { parcours_missions: [], mes_etapes_parcours: [], parcours_modele_etapes: modele },
    })
    await userEvent.click(await screen.findByRole('button', { name: /Parcours type/ }))
    const fenetre = await screen.findByRole('dialog')
    await waitFor(() => expect(within(fenetre).getByDisplayValue('Proposition relue')).toBeInTheDocument())

    await userEvent.click(within(fenetre).getAllByLabelText('Monter')[1])
    expect(within(fenetre).getByText(/Dépend de « Rendez-vous », placée après elle/)).toBeInTheDocument()
    expect(within(fenetre).getByRole('button', { name: 'Enregistrer' })).toBeDisabled()

    await userEvent.click(within(fenetre).getAllByLabelText('Descendre')[0])
    expect(within(fenetre).queryByText(/placée après elle/)).toBeNull()
    await userEvent.clear(within(fenetre).getByLabelText('Libellé de l’étape 3'))
    await userEvent.type(within(fenetre).getByLabelText('Libellé de l’étape 3'), 'CE signée des deux côtés')
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Enregistrer' }))

    await waitFor(() => expect(appels(sb, 'parcours_modele_enregistrer')).toHaveLength(1))
    const { p_modele, p_etapes } = appels(sb, 'parcours_modele_enregistrer')[0].args
    expect(p_modele).toBe('mission')
    expect(p_etapes.map(e => [e.code, e.libelle, e.prerequis])).toEqual([
      ['a', 'Rendez-vous', []], ['b', 'Proposition relue', ['a']], ['c', 'CE signée des deux côtés', ['b']],
    ])
  })
})

describe('Accueil', () => {
  it('liste les étapes qui attendent la personne, relectures d’abord', async () => {
    monter('/', <MesEtapes />, { tables: { mes_etapes_parcours: [
      { ...ETAPES[1], action: 'faire', mission_titre: 'Étude H2' },
      { ...ETAPES[2], action: 'valider', mission_titre: 'Étude H2' },
    ] } })
    await waitFor(() => expect(screen.getByText('Étapes de mission')).toBeInTheDocument())
    const boutons = screen.getAllByRole('button').filter(b => b.className === 'pq-relire')
    expect(within(boutons[0]).getByText('À relire')).toBeInTheDocument()
    expect(within(boutons[0]).getByText('en retard')).toBeInTheDocument()
    expect(within(boutons[1]).getByText('À faire')).toBeInTheDocument()
  })

  it('ne dit rien quand rien n’attend', async () => {
    monter('/', <MesEtapes />, { tables: { mes_etapes_parcours: [] } })
    await act(() => new Promise(r => setTimeout(r, 30)))
    expect(screen.queryByText('Étapes de mission')).toBeNull()
  })
})
