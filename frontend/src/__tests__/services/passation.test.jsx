import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import HandoverPage from '../../features/services/pages/HandoverPage'
import ServicesPage from '../../features/services/pages/ServicesPage'
import {
  genererChecklist, itemsDuService, servicesOublies, progression, droits, enAttenteDe, grouperParService,
} from '../../features/services/lib/passation'

const LEAH = { id: 'u1', prenom: 'Léah', nom: 'Toledano', role: 'tresorier', email: 'leah@jump-mines.fr' }
const CESAR = { id: 'u2', prenom: 'César', nom: 'Colombo', role: 'chef_de_projet', email: 'cesar@jump-mines.fr' }
const ANNA = { id: 'u3', prenom: 'Anna', nom: 'Bergougnoux', role: 'president', email: 'anna@jump-mines.fr' }

const BANQUE = {
  id: 's1', name: 'Banque en ligne', role_code: 'tresorier', acces: 'nominatif', categorie: 'banque',
  procedure: 'Paramètres › Utilisateurs', double_auth: 'SMS au 06 du trésorier', archived: false,
  titulaires: [{ id: 'a1', profile_id: 'u1', niveau: 'admin', membre: LEAH }],
}
const IMPOTS = { id: 's2', name: 'impots.gouv', role_code: 'tresorier', acces: 'partage', categorie: 'administration', coffre: 'Bitwarden › Trésorerie › impots', archived: false, titulaires: [] }
const CARTE = { id: 's3', name: 'Carte bancaire', role_code: 'tresorier', acces: 'physique', categorie: 'materiel', archived: false, titulaires: [] }
const INSTA = { id: 's4', name: 'Instagram', role_code: 'respo_com', acces: 'partage', categorie: 'communication', archived: false, titulaires: [] }
const VIEUX = { ...CARTE, id: 's5', name: 'Ancien terminal', archived: true }

describe('Checklist tirée du registre', () => {
  it('compte nominatif : inviter, basculer la double authentification, puis retirer l’ancien', () => {
    const items = itemsDuService(BANQUE, { sortant: LEAH, entrant: CESAR })
    expect(items.map(i => i.kind)).toEqual(['donner', 'double_auth', 'retirer'])
    expect(items[0].label).toBe('Inviter César Colombo')
    expect(items[0].detail).toBe('Paramètres › Utilisateurs')
    expect(items[1].detail).toContain('SMS au 06')
    expect(items[2].label).toBe('Retirer l’accès de Léah Toledano')
  })

  it('n’invite pas un entrant qui a déjà l’accès', () => {
    const items = itemsDuService(BANQUE, { sortant: CESAR, entrant: LEAH })
    expect(items.map(i => i.kind)).not.toContain('donner')
  })

  it('identifiant partagé : donner, puis changer le mot de passe — seule façon de couper l’ancien', () => {
    const items = itemsDuService(IMPOTS, { sortant: LEAH, entrant: CESAR })
    expect(items.map(i => i.kind)).toEqual(['donner', 'changer_secret'])
    expect(items[1].detail).toBe('Emplacement : Bitwarden › Trésorerie › impots')
  })

  it('objet physique : une remise en main propre', () => {
    expect(itemsDuService(CARTE, { sortant: LEAH, entrant: CESAR }).map(i => i.kind)).toEqual(['remettre'])
  })

  it('ne prend que les services actifs du poste, et ajoute l’étape Bitwarden en tête', () => {
    const items = genererChecklist([BANQUE, IMPOTS, CARTE, INSTA, VIEUX], { poste: 'tresorier', sortant: LEAH, entrant: CESAR })
    expect(items[0]).toMatchObject({ service_id: null, kind: 'libre' })
    expect(items[0].label).toContain('collection Bitwarden « Trésorier·ère »')
    const services = new Set(items.map(i => i.service_id).filter(Boolean))
    expect([...services]).toEqual(['s1', 's2', 's3'])
  })

  it('poste vacant : rien à retirer à personne', () => {
    const items = genererChecklist([BANQUE], { poste: 'tresorier', sortant: null, entrant: CESAR })
    expect(items.map(i => i.kind)).toEqual(['donner', 'double_auth'])
  })

  it('repère les services entrés au registre après le lancement', () => {
    expect(servicesOublies([BANQUE, IMPOTS, VIEUX], 'tresorier', [{ service_id: 's1' }]).map(s => s.id)).toEqual(['s2'])
  })
})

describe('Avancement et droits', () => {
  const H = { id: 'h1', role_code: 'tresorier', sortant_id: 'u1', entrant_id: 'u2', statut: 'en_cours' }

  it('une ligne est finie quand l’entrant a confirmé, ou qu’elle est sans objet', () => {
    const p = progression([{ confirme_at: 'x' }, { sans_objet: true }, { fait_at: 'x' }, {}])
    expect(p).toMatchObject({ total: 4, finis: 2, complet: false })
  })

  it('le sortant ne confirme jamais à la place de l’entrant, même avec tous les droits', () => {
    expect(droits(H, 'u1', { gereTout: true, monRole: 'tresorier' })).toMatchObject({ pilote: true, peutConfirmer: false })
    expect(droits(H, 'u2', {})).toMatchObject({ pilote: false, peutConfirmer: true })
    // Le bureau peut confirmer pour un entrant indisponible.
    expect(droits(H, 'u3', { gereTout: true })).toMatchObject({ pilote: true, peutConfirmer: true })
    expect(droits(H, 'u9', {})).toMatchObject({ pilote: false, peutConfirmer: false })
  })

  it('l’entrant ne coche jamais « fait », même s’il occupe déjà le poste', () => {
    // Constaté en vrai : un entrant déjà respo info pilotait sa propre passation.
    expect(droits(H, 'u2', { monRole: 'tresorier', gereTout: true })).toMatchObject({ pilote: true, peutFaire: false, peutConfirmer: true })
    expect(droits(H, 'u1', { monRole: 'tresorier' })).toMatchObject({ peutFaire: true })
  })

  it('dit à chacun ce qui l’attend', () => {
    const items = [{ id: 1, fait_at: null }, { id: 2, fait_at: 'x' }, { id: 3, confirme_at: 'x' }, { id: 4, sans_objet: true }]
    expect(enAttenteDe(items, H, 'u1').map(i => i.id)).toEqual([1])
    expect(enAttenteDe(items, H, 'u2').map(i => i.id)).toEqual([1, 2])
    expect(enAttenteDe(items, { ...H, statut: 'terminee' }, 'u2')).toEqual([])
  })

  it('regroupe les lignes consécutives d’un même service', () => {
    const g = grouperParService([{ service_id: null }, { service_id: 's1' }, { service_id: 's1' }, { service_id: 's2' }])
    expect(g.map(x => [x.service_id, x.items.length])).toEqual([[null, 1], ['s1', 2], ['s2', 1]])
  })
})

const SERVICE_BANQUE = { id: 's1', name: 'Banque en ligne', categorie: 'banque', acces: 'nominatif', url: 'https://banque.fr' }
const PASSATION = {
  id: 'h1', role_code: 'tresorier', sortant_id: 'u1', entrant_id: 'u2', statut: 'en_cours',
  date_prise_fonction: '2027-01-15', guide_url: null, sortant: LEAH, entrant: CESAR,
  items: [
    { id: 'i2', position: 2, service_id: 's1', kind: 'retirer', label: 'Retirer l’accès de Léah Toledano', fait_at: null, confirme_at: null, sans_objet: false, service: SERVICE_BANQUE },
    { id: 'i1', position: 1, service_id: 's1', kind: 'donner', label: 'Inviter César Colombo', fait_at: '2026-12-01T10:00:00Z', faiseur: { prenom: 'Léah' }, confirme_at: null, sans_objet: false, service: SERVICE_BANQUE },
  ],
}

function monterPassation({ moi, perms = [], handover = PASSATION, rpcs = {} }) {
  state.client = makeSupabase({
    user: { id: moi.id, email: moi.email },
    tables: { profiles: [moi, ...[LEAH, CESAR, ANNA].filter(m => m.id !== moi.id)], handovers: [handover], services: [] },
    rpcs: { my_permissions: perms, set_handover_item: null, set_handover_status: null, set_member_role: null, ...rpcs },
  })
  render(
    <MemoryRouter initialEntries={['/passations/h1']}>
      <ToastProvider><AuthProvider>
        <Routes><Route path="/passations/:id" element={<HandoverPage />} /></Routes>
      </AuthProvider></ToastProvider>
    </MemoryRouter>
  )
  return state.client
}

beforeEach(() => vi.clearAllMocks())

describe('Page de passation', () => {
  it('l’entrant confirme, et ne peut pas cocher « fait »', async () => {
    const sb = monterPassation({ moi: CESAR })
    await waitFor(() => expect(screen.getByText('Passation — Trésorier·ère')).toBeInTheDocument())
    expect(screen.queryByText('Marquer fait')).toBeNull()
    expect(screen.getByText('À faire par Léah')).toBeInTheDocument()
    expect(screen.getByText(/à confirmer : vérifiez que vous avez bien la main/)).toBeInTheDocument()

    // Dans l'ordre de la checklist : « Inviter » (position 1) avant « Retirer ».
    const lignes = screen.getAllByText(/^(Inviter|Retirer)/).map(n => n.textContent)
    expect(lignes[0]).toBe('Inviter César Colombo')

    await userEvent.click(screen.getAllByText('Confirmer : ça marche')[0])
    await waitFor(() => expect(sb.__calls.rpc).toContainEqual({
      name: 'set_handover_item', args: { p_item: 'i1', p_champ: 'confirme', p_valeur: true, p_note: null },
    }))
  })

  it('le sortant coche « fait » mais attend la confirmation de l’entrant', async () => {
    const sb = monterPassation({ moi: LEAH, perms: ['admin.full'] })
    await waitFor(() => expect(screen.getByText('Marquer fait')).toBeInTheDocument())
    expect(screen.queryByText('Confirmer : ça marche')).toBeNull()
    expect(screen.getAllByText('À confirmer par César').length).toBe(2)
    expect(screen.getByText('Clôturer la passation')).toBeDisabled()

    await userEvent.click(screen.getByText('Marquer fait'))
    await waitFor(() => expect(sb.__calls.rpc).toContainEqual({
      name: 'set_handover_item', args: { p_item: 'i2', p_champ: 'fait', p_valeur: true, p_note: null },
    }))
  })

  it('tout confirmé : on peut clôturer', async () => {
    const fini = {
      ...PASSATION,
      items: PASSATION.items.map(i => ({ ...i, confirme_at: '2026-12-02T10:00:00Z', confirmeur: { prenom: 'César' } })),
    }
    const sb = monterPassation({ moi: LEAH, perms: ['admin.full'], handover: fini })
    await waitFor(() => expect(screen.getByText('Clôturer la passation')).toBeEnabled())
    await userEvent.click(screen.getByText('Clôturer la passation'))
    await waitFor(() => expect(sb.__calls.rpc).toContainEqual({
      name: 'set_handover_status', args: { p_handover: 'h1', p_statut: 'terminee' },
    }))
  })

  it('clôturée : le bureau bascule les rôles, l’entrant d’abord', async () => {
    const close = { ...PASSATION, statut: 'terminee', cloturee_at: '2026-12-03T10:00:00Z' }
    const sb = monterPassation({ moi: ANNA, perms: ['admin.full'], handover: close })
    await waitFor(() => expect(screen.getByText(/Passer César en trésorier/)).toBeInTheDocument())
    await userEvent.click(screen.getByText(/Passer César en trésorier/))
    await waitFor(() => {
      const appels = sb.__calls.rpc.filter(r => r.name === 'set_member_role')
      expect(appels).toEqual([
        { name: 'set_member_role', args: { target_id: 'u2', new_role: 'tresorier' } },
        { name: 'set_member_role', args: { target_id: 'u1', new_role: 'chef_de_projet' } },
      ])
    })
  })
})

describe('Lancer une passation depuis le registre', () => {
  it('prévisualise la checklist et l’envoie à la base', async () => {
    state.client = makeSupabase({
      user: { id: LEAH.id, email: LEAH.email },
      tables: { profiles: [LEAH, CESAR], services: [BANQUE, IMPOTS], handovers: [] },
      rpcs: { my_permissions: [], start_handover: 'h-nouvelle' },
    })
    try { localStorage.setItem('services:bitwarden-lu', '1') } catch { /* */ }
    render(
      <MemoryRouter initialEntries={['/services']}>
        <ToastProvider><AuthProvider>
          <Routes>
            <Route path="/services" element={<ServicesPage />} />
            <Route path="/passations/:id" element={<div>Page de la passation</div>} />
          </Routes>
        </AuthProvider></ToastProvider>
      </MemoryRouter>
    )
    await waitFor(() => expect(screen.getByText('Lancer la passation')).toBeInTheDocument())
    await userEvent.click(screen.getByText('Lancer la passation'))
    const fenetre = screen.getByRole('dialog')
    await userEvent.selectOptions(within(fenetre).getByLabelText('Entrant'), 'u2')
    expect(within(fenetre).getByText(/Aperçu de la checklist · 6 éléments/)).toBeInTheDocument()

    await userEvent.click(within(fenetre).getByRole('button', { name: 'Lancer la passation' }))
    await waitFor(() => expect(screen.getByText('Page de la passation')).toBeInTheDocument())
    const appel = state.client.__calls.rpc.find(r => r.name === 'start_handover')
    expect(appel.args).toMatchObject({ p_role: 'tresorier', p_entrant: 'u2', p_sortant: 'u1' })
    expect(appel.args.p_items.map(i => i.kind)).toEqual(['libre', 'donner', 'double_auth', 'retirer', 'donner', 'changer_secret'])
  })
})
