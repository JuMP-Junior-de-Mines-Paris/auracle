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
import {
  versFiltresSql, bornesPromo, versCsv, nomFichier, numerosCites, nbFiltresActifs,
  MODELES_PROMPT, FILTRES_VIDES, COLONNES_EXPORT,
} from '../../features/directory/lib/annuaire'

describe('Filtres', () => {
  it('ne transmet que les filtres renseignés', () => {
    expect(versFiltresSql(FILTRES_VIDES)).toEqual({ prospectables: true })
    expect(versFiltresSql({ ...FILTRES_VIDES, prospectables: false })).toEqual({})
    expect(versFiltresSql({
      q: '  Total ', secteur: 'energie', niveau: 'decideurs', promo: '2005-2014', zone: 'france',
      statut: '__aucun__', demarche: 'jamais', groupe: 'EDF', prospectables: true, dejaClient: true,
    })).toEqual({
      q: 'Total', secteur: 'energie', niveau: 'decideurs', promo_min: 2005, promo_max: 2014, zone: 'france',
      statut: '__aucun__', jamais_demarche: true, groupe: 'EDF', prospectables: true, deja_client: true,
    })
  })

  it('distingue « jamais démarché » de « démarché par un membre »', () => {
    expect(versFiltresSql({ demarche: 'u7' })).toEqual({ demarche_par: 'u7' })
    expect(versFiltresSql({ demarche: 'jamais' })).toEqual({ jamais_demarche: true })
  })

  it('lit les tranches de promo ouvertes', () => {
    expect(bornesPromo('2015-')).toEqual({ promo_min: 2015 })
    expect(bornesPromo('-1994')).toEqual({ promo_max: 1994 })
    expect(bornesPromo('')).toEqual({})
  })

  it('compte les filtres posés, pas ceux par défaut', () => {
    expect(nbFiltresActifs(FILTRES_VIDES)).toBe(0)
    expect(nbFiltresActifs({ ...FILTRES_VIDES, secteur: 'conseil', dejaClient: true })).toBe(2)
    expect(nbFiltresActifs({ ...FILTRES_VIDES, prospectables: false })).toBe(1)
  })

  it('peut viser une sélection précise', () => {
    expect(versFiltresSql(FILTRES_VIDES, ['a', 'b'])).toEqual({ prospectables: true, ids: ['a', 'b'] })
  })
})

describe('CSV pour l’IA', () => {
  const ligne = {
    numero: '14474', prenom: 'Ayoub', nom: 'AALILIJA', promo: 2020, mastere: null,
    poste: 'Head of R&D, "Énergie"', niveau: 'directeur', entreprise: 'SOCIETE GENERALE SGCIB',
    groupe: 'Société Générale', secteur: 'finance', ville: 'Montreuil', pays: 'France',
    linkedin: 'https://linkedin.com/in/x', fiche_alumni: 'https://mines-paris.org/x', statut: null,
    dernier_contact: null, demarche_par: null, deja_client: false,
  }

  it('suit l’ordre des colonnes annoncé dans le prompt', () => {
    const [entete] = versCsv([]).split('\r\n')
    expect(entete).toBe(COLONNES_EXPORT.map(([c]) => c).join(','))
  })

  it('échappe virgules et guillemets, écrit les booléens et le secteur en clair', () => {
    const [, l] = versCsv([ligne]).split('\r\n')
    expect(l).toContain('"Head of R&D, ""Énergie"""')
    expect(l).toContain('Banque & finance')
    expect(l.endsWith(',non')).toBe(true)
  })

  it('nomme le fichier d’après les filtres', () => {
    expect(nomFichier({ secteur: 'energie', niveau: 'decideurs' }, new Date('2026-12-01T10:00:00Z')))
      .toBe('annuaire-energie-decideurs-2026-12-01.csv')
    expect(nomFichier({ groupe: 'L’Oréal' }, new Date('2026-12-01T10:00:00Z'))).toBe('annuaire-l-oreal-2026-12-01.csv')
  })
})

describe('Prompts', () => {
  it('le prompt de sélection demande des #numéros, pour recoller la réponse', () => {
    const p = MODELES_PROMPT.find(m => m.code === 'choisir').rediger({ pitch: 'PITCH', objectif: '', nb: 120, combien: 15 })
    expect(p).toContain('PITCH')
    expect(p).toContain('120 anciens élèves')
    expect(p).toContain('les 15 personnes')
    expect(p).toContain('#14474')
    expect(p).toContain('deja_client (oui si son entreprise')
  })

  it('chaque modèle se rédige', () => {
    for (const m of MODELES_PROMPT) {
      expect(m.rediger({ pitch: 'P', objectif: 'O', nb: 3, combien: 2 }).length).toBeGreaterThan(200)
    }
  })
})

describe('Réponse de l’IA', () => {
  it('relève les #numéros dans l’ordre, sans doublon', () => {
    const t = `| #14474 | Ayoub | SG | décideur |
| # 9471 | Camille | Meta |
Puis #14474 à nouveau, et 2026 n'est pas un numéro.`
    expect(numerosCites(t)).toEqual(['14474', '9471'])
  })

  it('sans dièse, ne garde que des numéros réellement exportés', () => {
    const t = '1. 14474 — Ayoub\n2. 9471 — Camille\nBudget 2026, 300 personnes'
    expect(numerosCites(t, new Set(['14474', '9471', '555']))).toEqual(['14474', '9471'])
    expect(numerosCites(t)).toEqual([])
  })
})

// ── L'écran ───────────────────────────────────────────────────────────

const LIGNE = {
  contact: {
    id: 'c1', id_profil: '14474', prenom: 'Ayoub', nom: 'Aalilija', titre_poste: 'Head of R&D',
    entreprise_actuelle: 'SOCIETE GENERALE SGCIB', groupe: 'Société Générale', secteur: 'finance',
    niveau: 'directeur', annee_obtention_diplome: 2020, ville: 'Montreuil', linkedin: 'https://linkedin.com/in/x', status: null,
  },
  total: 1234, assignee_id: null, assignee_nom: null, last_contact_at: null, last_contact_by: null,
  last_contact_nom: null, last_channel: null, nb_interactions: 0, deja_client: true, prospectable: true,
}

function monter(rpcs = {}) {
  sessionStorage.clear()
  state.client = makeSupabase({
    tables: {
      profiles: [{ id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'tresorier' }],
      prospecting_lists: [],
      contacts: [{ id: 'c1', id_profil: '14474', prenom: 'Ayoub', nom: 'Aalilija', groupe: 'Société Générale' }],
    },
    rpcs: {
      my_permissions: ['contacts.write'],
      annuaire_contacts: [LIGNE],
      annuaire_facettes: { total: 1234, secteurs: { finance: 529, energie: 1484 }, niveaux: { dirigeant: 10, directeur: 20 } },
      exporter_contacts: [{ numero: '14474', prenom: 'Ayoub', nom: 'Aalilija', deja_client: true, disponibles: 1234 }],
      annuaire_vers_liste: 1,
      ...rpcs,
    },
  })
  render(
    <MemoryRouter initialEntries={['/annuaire']}>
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

describe('Annuaire', () => {
  it('montre poste, entreprise normalisée, niveau et « client » d’un coup d’œil', async () => {
    monter()
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    expect(screen.getByText('Head of R&D')).toBeInTheDocument()
    expect(screen.getByText('Directeur')).toBeInTheDocument()
    expect(screen.getByText('Société Générale')).toBeInTheDocument()
    expect(screen.getByText('client')).toBeInTheDocument()
    expect(screen.getByText('Promo 2020 · Montreuil')).toBeInTheDocument()
    expect(screen.getByText(/1 234 fiches prospectables/)).toBeInTheDocument()
  })

  it('n’affiche que les prospectables par défaut, et le dit à la base', async () => {
    const sb = monter()
    await waitFor(() => expect(appels(sb, 'annuaire_contacts').length).toBeGreaterThan(0))
    expect(appels(sb, 'annuaire_contacts')[0].args.filtres).toEqual({ prospectables: true })
  })

  it('les menus de filtres affichent leurs compteurs', async () => {
    monter()
    await waitFor(() => expect(screen.getByRole('option', { name: /^Énergie \(1\s484\)$/ })).toBeInTheDocument())
    expect(screen.getByRole('option', { name: 'Décideurs (dirigeants + directeurs) (30)' })).toBeInTheDocument()
  })

  it('choisir un secteur relance la recherche avec ce filtre', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getByLabelText('Secteur')).toBeInTheDocument())
    // L'option n'existe qu'une fois les compteurs chargés : l'attendre, sinon la CI, plus lente, la rate.
    await screen.findByRole('option', { name: /^Énergie/ })
    await userEvent.selectOptions(screen.getByLabelText('Secteur'), 'energie')
    await waitFor(() => expect(appels(sb, 'annuaire_contacts').at(-1).args.filtres).toEqual({ prospectables: true, secteur: 'energie' }))
  })

  it('cliquer l’entreprise filtre sur tout le groupe', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getByText('Société Générale')).toBeInTheDocument())
    await userEvent.click(screen.getByText('Société Générale'))
    await waitFor(() => expect(appels(sb, 'annuaire_contacts').at(-1).args.filtres.groupe).toBe('Société Générale'))
    expect(screen.getByText('Entreprise : Société Générale')).toBeInTheDocument()
  })

  it('exporte pour l’IA avec les filtres de l’écran, plafonné côté base', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: /Exporter pour l’IA/ }))
    const fenetre = screen.getByRole('dialog')
    expect(within(fenetre).getByText(/l’export prend les 300 plus prometteuses/)).toBeInTheDocument()

    await userEvent.click(within(fenetre).getByRole('button', { name: 'Télécharger' }))
    await waitFor(() => expect(appels(sb, 'exporter_contacts')).toHaveLength(1))
    expect(appels(sb, 'exporter_contacts')[0].args).toEqual({ filtres: { prospectables: true }, limite: 300 })
    expect(within(fenetre).getByText(/CSV téléchargé/)).toBeInTheDocument()
    expect(within(fenetre).getByLabelText('Prompt').value).toContain('1 anciens élèves')
  })

  it('crée une campagne à partir de la réponse de l’IA', async () => {
    const sb = monter()
    await waitFor(() => expect(screen.getByText('Ayoub AALILIJA')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Réponse de l’IA' }))
    const fenetre = screen.getByRole('dialog')
    await userEvent.type(within(fenetre).getByLabelText('Réponse de l’IA'), '| #14474 | Ayoub | décideur |')
    await userEvent.click(within(fenetre).getByText('Lire la réponse'))
    await waitFor(() => expect(within(fenetre).getByText(/fiche retrouvée/)).toBeInTheDocument())

    await userEvent.click(within(fenetre).getByText('Créer la campagne (1)'))
    await waitFor(() => expect(screen.getByText('Page de la campagne')).toBeInTheDocument())
    const liste = sb.__calls.insert.find(i => i.table === 'prospecting_lists')
    expect(liste.payload.name).toMatch(/^Sélection IA — /)
    // Même chemin que les autres ajouts : doublons cherchés, puis versés côté base.
    expect(appels(sb, 'conflits_campagne')[0].args).toEqual({ filtres: { ids: ['c1'] }, p_list: null })
    expect(appels(sb, 'annuaire_vers_liste')[0].args).toEqual({ filtres: { ids: ['c1'] }, p_list: 'new-id', sans_conflits: false })
  })
})
