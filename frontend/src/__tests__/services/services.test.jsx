import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import ServicesPage from '../../features/services/pages/ServicesPage'
import { nettoyer } from '../../features/services/hooks/useServices'
import {
  SUGGESTIONS, POSTES, CATEGORIES, ACCES, echeanceProche, horsPoste, alertes, domaine,
} from '../../features/services/lib/catalogue'

const LEAH = { id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'tresorier', email: 'leah@jump-mines.fr' }
const CESAR = { id: 'u2', prenom: 'César', nom: 'Colombo', role: 'chef_de_projet', email: 'cesar@jump-mines.fr' }

const BANQUE = {
  id: 's1', name: 'Banque en ligne', url: 'https://www.mabanque.fr', categorie: 'banque', role_code: 'tresorier',
  acces: 'nominatif', coffre: null, double_auth: 'SMS au téléphone du trésorier', procedure: null, identifiant: null,
  cout_annuel: null, renouvellement: null, notes: null, archived: false,
  titulaires: [
    { id: 'a1', profile_id: 'u1', niveau: 'admin', depuis: '2026-09-01', membre: LEAH },
    // L'ancien trésorier, redevenu chef de projet : exactement ce qu'on veut voir.
    { id: 'a2', profile_id: 'u2', niveau: 'admin', depuis: '2025-09-01', membre: CESAR },
  ],
}
const IMPOTS = {
  id: 's2', name: 'impots.gouv', url: 'https://www.impots.gouv.fr', categorie: 'administration', role_code: 'tresorier',
  acces: 'partage', coffre: null, archived: false, titulaires: [],
}
const INSTA = {
  id: 's3', name: 'Instagram', url: 'https://instagram.com', categorie: 'communication', role_code: 'respo_com',
  acces: 'partage', coffre: 'Bitwarden › Communication › Instagram', archived: false, titulaires: [],
}

function monter({ moi = LEAH, perms = [], services = [BANQUE, IMPOTS, INSTA] } = {}) {
  state.client = makeSupabase({
    user: { id: moi.id, email: moi.email },
    tables: { profiles: [moi, ...[LEAH, CESAR].filter(m => m.id !== moi.id)], services, service_access_events: [] },
    rpcs: { my_permissions: perms },
  })
  try { localStorage.setItem('services:bitwarden-lu', '1') } catch { /* */ }
  render(
    <MemoryRouter>
      <ToastProvider><AuthProvider><ServicesPage /></AuthProvider></ToastProvider>
    </MemoryRouter>
  )
  return state.client
}

beforeEach(() => vi.clearAllMocks())

describe('Catalogue', () => {
  it('les suggestions n’utilisent que des catégories et des types d’accès connus', () => {
    const cats = new Set(CATEGORIES.map(c => c.code))
    const types = new Set(ACCES.map(a => a.code))
    for (const [poste, liste] of Object.entries(SUGGESTIONS)) {
      expect(POSTES).toContain(poste)
      for (const s of liste) {
        expect(cats.has(s.categorie)).toBe(true)
        expect(types.has(s.acces)).toBe(true)
      }
    }
  })

  it('signale une échéance proche ou dépassée, pas une lointaine', () => {
    const auj = new Date('2026-12-01T12:00:00')
    expect(echeanceProche('2026-11-30', auj)).toMatchObject({ urgent: true, label: 'Échéance dépassée' })
    expect(echeanceProche('2026-12-05', auj)).toMatchObject({ jours: 4, urgent: true })
    expect(echeanceProche('2026-12-20', auj)).toMatchObject({ jours: 19, urgent: false })
    expect(echeanceProche('2027-03-01', auj)).toBeNull()
    expect(echeanceProche(null, auj)).toBeNull()
  })

  it('repère un accès détenu hors du poste — l’ancien titulaire après une passation', () => {
    expect(horsPoste(BANQUE.titulaires[0], BANQUE)).toBe(false)
    expect(horsPoste(BANQUE.titulaires[1], BANQUE)).toBe(true)
    expect(horsPoste({ profile_id: null, titulaire_externe: 'Cabinet' }, BANQUE)).toBe(true)
    expect(horsPoste(BANQUE.titulaires[1], { ...BANQUE, role_code: null })).toBe(false)
  })

  it('réclame l’emplacement Bitwarden d’un identifiant partagé', () => {
    expect(alertes(IMPOTS).map(a => a.code)).toEqual(['coffre', 'personne'])
    expect(alertes(INSTA).map(a => a.code)).toEqual(['personne'])
    expect(alertes(BANQUE)).toEqual([])
  })

  it('affiche un lien sans son protocole', () => {
    expect(domaine('https://www.impots.gouv.fr/professionnel')).toBe('impots.gouv.fr')
  })

  it('n’envoie que des colonnes de la table, vides ramenées à null', () => {
    expect(nettoyer({ name: ' Banque ', url: '', titulaires: [], cout_annuel: '12,50', id: 'x' }))
      .toEqual({ name: 'Banque', url: null, cout_annuel: 12.5 })
  })
})

describe('Écran des services', () => {
  it('range les services par poste et dit qui tient le poste', async () => {
    monter()
    await waitFor(() => expect(screen.getAllByText('Banque en ligne').length).toBeGreaterThan(0))
    expect(screen.getByText('Trésorier·ère')).toBeInTheDocument()
    expect(screen.getByText('Tenu par Léah Toledano')).toBeInTheDocument()
    expect(screen.getByText('Responsable communication')).toBeInTheDocument()
  })

  it('met mes accès en tête, comme un lanceur', async () => {
    monter()
    await waitFor(() => expect(screen.getByText('Mes accès')).toBeInTheDocument())
    expect(screen.getByLabelText('Ouvrir Banque en ligne')).toHaveAttribute('href', 'https://www.mabanque.fr')
  })

  it('signale l’identifiant partagé sans emplacement dans le coffre', async () => {
    monter()
    await waitFor(() => expect(screen.getByText(/emplacement Bitwarden à renseigner/)).toBeInTheDocument())
  })

  it('propose des services courants pour son poste, sans doublon', async () => {
    monter()
    await waitFor(() => expect(screen.getByText('Souvent utilisés :')).toBeInTheDocument())
    const suggestions = [...document.querySelectorAll('.sv-suggestion')].map(b => b.textContent)
    expect(suggestions.some(t => t.includes('Carte bancaire'))).toBe(true)
    // « Banque en ligne » existe déjà : on ne le repropose pas.
    expect(suggestions.some(t => t.includes('Banque en ligne'))).toBe(false)
  })

  it('une suggestion pré-remplit la fiche, rattachée au poste', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getByText(/Carte bancaire/)).toBeInTheDocument())
    await userEvent.click(screen.getByText(/Carte bancaire/))
    const fiche = screen.getByRole('dialog')
    expect(within(fiche).getByDisplayValue('Carte bancaire')).toBeInTheDocument()
    expect(within(fiche).getByText(/Aucun mot de passe ici/)).toBeInTheDocument()
    await userEvent.click(within(fiche).getByText('Ajouter le service'))
    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'services')
      expect(ins.payload).toMatchObject({ name: 'Carte bancaire', acces: 'physique', categorie: 'materiel', role_code: 'tresorier', created_by: 'u1' })
      expect(ins.payload.titulaires).toBeUndefined()
    })
  })

  it('montre l’ancien titulaire « hors poste » et permet de lui retirer l’accès', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getAllByText('Banque en ligne').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('Banque en ligne').at(-1))
    const fiche = screen.getByRole('dialog')
    expect(within(fiche).getByText('hors poste')).toBeInTheDocument()
    await userEvent.click(within(fiche).getByLabelText("Retirer l'accès de César Colombo"))
    await waitFor(() => expect(sb.__calls.delete.some(d => d.table === 'service_access')).toBe(true))
  })

  it('donne l’accès au successeur', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getAllByText('impots.gouv').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('impots.gouv').at(-1))
    const fiche = screen.getByRole('dialog')
    await userEvent.selectOptions(within(fiche).getByLabelText("Membre à qui donner l'accès"), 'u2')
    await userEvent.click(within(fiche).getByText('Ajouter'))
    await waitFor(() => {
      const ins = sb.__calls.insert.find(i => i.table === 'service_access')
      expect(ins.payload).toEqual({ service_id: 's2', niveau: 'utilisateur', profile_id: 'u2' })
    })
  })

  it('la fiche d’un autre poste est en lecture seule', async () => {
    monter()
    await waitFor(() => expect(screen.getAllByText('Instagram').length).toBeGreaterThan(0))
    await userEvent.click(screen.getAllByText('Instagram').at(-1))
    const fiche = screen.getByRole('dialog')
    expect(within(fiche).getByDisplayValue('Instagram')).toBeDisabled()
    expect(within(fiche).queryByText('Supprimer')).toBeNull()
    expect(within(fiche).queryByLabelText("Membre à qui donner l'accès")).toBeNull()
  })

  it('sans services.manage, on ne crée que pour son propre poste', async () => {
    monter()
    await waitFor(() => expect(screen.getByText('Ajouter un service')).toBeInTheDocument())
    await userEvent.click(screen.getByText('Ajouter un service'))
    const fiche = screen.getByRole('dialog')
    const poste = within(fiche).getAllByRole('combobox')[0]
    expect([...poste.options].map(o => o.value)).toEqual(['tresorier'])
  })
})
