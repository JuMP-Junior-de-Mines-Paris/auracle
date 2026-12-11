import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

const state = { client: null }
vi.mock('../../shared/lib/supabase', () => ({ get supabase() { return state.client } }))

import { makeSupabase } from '../helpers/supabaseMock'
import { AuthProvider } from '../../features/auth/hooks/useAuth'
import { ToastProvider } from '../../shared/components/ToastProvider'
import MembersPage from '../../features/members/pages/MembersPage'
import { messageAcces, autresTitulaires, normaliserPromo, promoRecente } from '../../features/members/lib/comptes'

const MEMBRES = [
  { id: 'u1', prenom: 'César', nom: 'Colombo', role: 'president', email: 'cesar.colombo@jump-mines.fr', promo: 'P24' },
  { id: 'u2', prenom: 'Léah', nom: 'Toledano', role: 'chef_de_projet', email: 'leah.toledano@jump-mines.fr', promo: 'P25' },
]
const ROLES = [
  { code: 'president', label: 'Président·e', rank: 10 },
  { code: 'chef_de_projet', label: 'Chef·fe de projet', rank: 90 },
]

function reponse(status, corps) {
  return { ok: status >= 200 && status < 300, status, text: () => Promise.resolve(corps === undefined ? '' : JSON.stringify(corps)) }
}

function monter({ permissions = ['members.create', 'members.set_role', 'members.reset_password'], routes = {} } = {}) {
  state.client = makeSupabase({
    tables: { profiles: MEMBRES, roles: ROLES, permissions: [], role_permissions: [] },
    rpcs: { my_permissions: permissions, set_member_role: null },
  })
  // Le backend exige un jeton : la session simulée en porte un.
  state.client.auth.getSession = vi.fn().mockResolvedValue({ data: { session: { access_token: 'jeton', user: { id: 'u1', email: 'cesar.colombo@jump-mines.fr' } } } })
  const fetchMock = vi.fn((url, init = {}) => {
    const cle = `${init.method ?? 'GET'} ${url}`
    if (!(cle in routes)) throw new Error(`appel inattendu : ${cle}`)
    return Promise.resolve(routes[cle])
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<MemoryRouter><ToastProvider><AuthProvider><MembersPage /></AuthProvider></ToastProvider></MemoryRouter>)
  return { sb: state.client, fetchMock }
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockResolvedValue() }, configurable: true })
})
afterEach(() => vi.unstubAllGlobals())

describe('Le message d’accès', () => {
  it('donne l’adresse, l’identifiant et le mot de passe', () => {
    const m = messageAcces({ prenom: 'Jules', email: 'jules@jump-mines.fr', motDePasse: 'Abc23Def', url: 'https://oracle.jump.fr' })
    expect(m).toMatch(/^Bonjour Jules,/)
    expect(m).toContain('Adresse : https://oracle.jump.fr')
    expect(m).toContain('Identifiant : jules@jump-mines.fr')
    expect(m).toContain('Mot de passe : Abc23Def')
    expect(m).toContain('est prêt')
  })

  it('distingue un nouveau mot de passe d’un nouveau compte', () => {
    const m = messageAcces({ prenom: 'Jules', email: 'j@x.fr', motDePasse: 'X', url: 'u', nouveau: false })
    expect(m).toContain('nouveau mot de passe')
    expect(m).toContain('L’ancien ne fonctionne plus')
  })

  it('écrit la promo proprement, et propose la plus récente', () => {
    expect(normaliserPromo(' p 26 ')).toBe('P26')
    expect(normaliserPromo('')).toBeNull()
    expect(promoRecente(MEMBRES)).toBe('P25')
    expect(promoRecente([])).toBe('')
  })

  it('trouve les autres titulaires d’un poste', () => {
    expect(autresTitulaires(MEMBRES, 'president').map(m => m.id)).toEqual(['u1'])
    expect(autresTitulaires(MEMBRES, 'president', 'u1')).toEqual([])
  })
})

describe('Ajouter un membre', () => {
  it('crée le compte, puis donne le message à envoyer avec le mot de passe généré', async () => {
    const { fetchMock } = monter({
      routes: { 'POST /api/admin/members': reponse(201, { id: 'n1', email: 'jules.verne@jump-mines.fr', password: 'Kx7pQm2vRt9wZa4nBc8d' }) },
    })
    await userEvent.click(await screen.findByRole('button', { name: /Ajouter un membre/ }))
    const fenetre = screen.getByRole('dialog')
    const bouton = within(fenetre).getByRole('button', { name: 'Créer le compte' })
    expect(bouton).toBeDisabled()

    await userEvent.type(within(fenetre).getByLabelText('Prénom'), 'Jules')
    await userEvent.type(within(fenetre).getByLabelText('Nom'), 'Verne')
    await userEvent.type(within(fenetre).getByLabelText('Adresse e-mail'), 'jules.verne@jump-mines.fr')
    await waitFor(() => expect(within(fenetre).getByRole('option', { name: 'Président·e' })).toBeInTheDocument())
    await userEvent.selectOptions(within(fenetre).getByLabelText('Rôle'), 'president')
    // Deux présidents : permis, et signalé.
    expect(within(fenetre).getByText(/est déjà tenu par César Colombo/)).toBeInTheDocument()

    await userEvent.click(bouton)
    await waitFor(() => expect(within(fenetre).getByText('Compte créé')).toBeInTheDocument())
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('/api/admin/members')
    // La promo proposée est la plus récente des membres (P25).
    expect(JSON.parse(init.body)).toEqual({ email: 'jules.verne@jump-mines.fr', prenom: 'Jules', nom: 'Verne', role: 'president', promo: 'P25' })
    expect(init.headers.Authorization).toBe('Bearer jeton')

    expect(within(fenetre).getByLabelText('Mot de passe généré')).toHaveTextContent('Kx7pQm2vRt9wZa4nBc8d')
    const message = within(fenetre).getByLabelText('Message à envoyer').value
    expect(message).toContain('Identifiant : jules.verne@jump-mines.fr')
    expect(message).toContain('Mot de passe : Kx7pQm2vRt9wZa4nBc8d')

    await userEvent.click(within(fenetre).getByRole('button', { name: /Copier le message/ }))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(message)
    expect(within(fenetre).getByRole('button', { name: /Message copié/ })).toBeInTheDocument()
  })

  it('dit pourquoi le compte n’a pas été créé', async () => {
    monter({ routes: { 'POST /api/admin/members': reponse(409, { detail: 'Impossible de créer ce compte — l’adresse est peut-être déjà prise' }) } })
    await userEvent.click(await screen.findByRole('button', { name: /Ajouter un membre/ }))
    const fenetre = screen.getByRole('dialog')
    await userEvent.type(within(fenetre).getByLabelText('Prénom'), 'Léah')
    await userEvent.type(within(fenetre).getByLabelText('Nom'), 'Toledano')
    await userEvent.type(within(fenetre).getByLabelText('Adresse e-mail'), 'leah.toledano@jump-mines.fr')
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Créer le compte' }))
    expect(await within(fenetre).findByText(/adresse est peut-être déjà prise/)).toBeInTheDocument()
  })

  it('n’est proposé qu’à qui peut créer des comptes', async () => {
    monter({ permissions: [] })
    await waitFor(() => expect(screen.getByText('César COLOMBO')).toBeInTheDocument())
    expect(screen.queryByRole('button', { name: /Ajouter un membre/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Nouveau mot de passe/ })).toBeNull()
  })
})

describe('Nouveau mot de passe', () => {
  it('le génère après confirmation et donne le message à envoyer', async () => {
    const { fetchMock } = monter({ routes: { 'POST /api/admin/members/u2/reset-password': reponse(200, { id: 'u2', password: 'Nw3pAss9word2Xy7zQ5k' }) } })
    await userEvent.click(await screen.findByRole('button', { name: 'Nouveau mot de passe pour Léah Toledano' }))
    const fenetre = screen.getByRole('dialog')
    expect(within(fenetre).getByText(/L’ancien cessera aussitôt de fonctionner/)).toBeInTheDocument()
    await userEvent.click(within(fenetre).getByRole('button', { name: 'Générer' }))
    await waitFor(() => expect(within(fenetre).getByText('Nouveau mot de passe généré')).toBeInTheDocument())
    expect(fetchMock.mock.calls[0][0]).toBe('/api/admin/members/u2/reset-password')
    expect(within(fenetre).getByLabelText('Message à envoyer').value).toContain('Mot de passe : Nw3pAss9word2Xy7zQ5k')
  })
})

describe('Deux titulaires d’un même poste', () => {
  it('changer un rôle relit la liste, et nomme l’autre titulaire', async () => {
    const { sb } = monter()
    await waitFor(() => expect(screen.getByLabelText('Rôle de Léah Toledano')).toBeInTheDocument())
    await waitFor(() => expect(within(screen.getByLabelText('Rôle de Léah Toledano')).getByRole('option', { name: 'Président·e' })).toBeInTheDocument())
    await userEvent.selectOptions(screen.getByLabelText('Rôle de Léah Toledano'), 'president')
    await waitFor(() => expect(screen.getByText(/Léah est désormais président·e, comme César Colombo/)).toBeInTheDocument())
    expect(sb.__calls.rpc.find(r => r.name === 'set_member_role').args).toEqual({ target_id: 'u2', new_role: 'president' })
  })
})

describe('Promo', () => {
  it('le bureau la corrige dans la liste', async () => {
    const { sb } = monter()
    const champ = await screen.findByLabelText('Promo de Léah Toledano')
    expect(champ).toHaveValue('P25')
    await userEvent.clear(champ)
    await userEvent.type(champ, 'p26{Enter}')
    await waitFor(() => expect(sb.__calls.update.find(u => u.table === 'profiles')?.payload).toEqual({ promo: 'P26' }))
  })

  it('s’affiche sans être modifiable pour les autres', async () => {
    monter({ permissions: [] })
    await waitFor(() => expect(screen.getByText('P25')).toBeInTheDocument())
    expect(screen.queryByLabelText('Promo de Léah Toledano')).toBeNull()
  })
})
