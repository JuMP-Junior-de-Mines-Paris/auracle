import { describe, it, expect, afterEach } from 'vitest'
import * as Y from 'yjs'
import { SupabaseYProvider } from '../../features/notebooks/lib/SupabaseYProvider'
import { toBase64, fromBase64 } from '../../features/notebooks/lib/base64'

/**
 * Faux Supabase qui se comporte comme le vrai là où ça compte : une table
 * notebook_page_updates en mémoire avec identifiants croissants, et des
 * canaux qui relaient les messages entre clients du même sujet.
 */
function backend() {
  const rows = []
  let seq = 0
  const sujets = new Map()

  function client({ canalEnPanne = false } = {}) {
    return {
      from() {
        const q = { filtres: [], limite: Infinity, op: 'select' }
        const api = {
          select: () => api,
          order: () => api,
          eq: (c, v) => { q.filtres.push(r => r[c] === v); return api },
          gt: (c, v) => { q.filtres.push(r => r[c] > v); return api },
          in: (c, vs) => { q.filtres.push(r => vs.includes(r[c])); return api },
          limit: n => { q.limite = n; return api },
          insert: ligne => { q.op = 'insert'; q.ligne = ligne; return api },
          delete: () => { q.op = 'delete'; return api },
          then(ok, ko) {
            let res = { data: null, error: null }
            if (q.op === 'insert') rows.push({ id: ++seq, ...q.ligne })
            else if (q.op === 'delete') {
              for (let i = rows.length - 1; i >= 0; i--) if (q.filtres.every(f => f(rows[i]))) rows.splice(i, 1)
            } else {
              res = {
                data: rows.filter(r => q.filtres.every(f => f(r))).sort((a, b) => a.id - b.id).slice(0, q.limite).map(r => ({ ...r })),
                error: null,
              }
            }
            return Promise.resolve(res).then(ok, ko)
          },
        }
        return api
      },
      channel(sujet) {
        if (!sujets.has(sujet)) sujets.set(sujet, new Set())
        const membres = sujets.get(sujet)
        const ecoutes = []
        const ch = {
          on: (type, filtre, cb) => { ecoutes.push({ type, event: filtre.event, cb }); return ch },
          subscribe: cb => {
            setTimeout(() => {
              if (canalEnPanne) return cb('CHANNEL_ERROR')
              membres.add(ch)
              cb('SUBSCRIBED')
            }, 0)
            return ch
          },
          send: msg => { for (const autre of membres) if (autre !== ch) autre.recevoir(msg) },
          recevoir: msg => ecoutes
            .filter(e => e.type === 'broadcast' && e.event === msg.event)
            .forEach(e => e.cb({ payload: structuredClone(msg.payload) })),
          track: () => {},
          presenceState: () => ({}),
        }
        return ch
      },
      removeChannel(ch) { for (const m of sujets.values()) m.delete(ch) },
    }
  }

  return { rows, client }
}

const attendre = (ms = 5) => new Promise(r => setTimeout(r, ms))
const texte = doc => doc.getText('t').toString()

let ouverts = []
async function ouvrir(be, opts = {}, clientOpts = {}) {
  const doc = new Y.Doc()
  const p = new SupabaseYProvider({
    supabase: be.client(clientOpts), pageId: 'p1', doc, persistDelay: 5, ...opts,
  })
  await p.connect()
  await attendre()
  ouverts.push(p)
  return { doc, p }
}

afterEach(async () => {
  await Promise.all(ouverts.map(p => p.destroy()))
  ouverts = []
})

describe('base64', () => {
  it('fait l’aller-retour sur des octets quelconques, y compris volumineux', () => {
    const octets = new Uint8Array(100_000).map((_, i) => (i * 37) % 256)
    expect(fromBase64(toBase64(octets))).toEqual(octets)
  })
})

describe('SupabaseYProvider', () => {
  it('deux éditeurs voient leurs frappes en direct', async () => {
    const be = backend()
    const a = await ouvrir(be)
    const b = await ouvrir(be)

    a.doc.getText('t').insert(0, 'Bonjour')
    expect(texte(b.doc)).toBe('Bonjour')

    b.doc.getText('t').insert(7, ' à tous')
    expect(texte(a.doc)).toBe('Bonjour à tous')
  })

  it('verse ce qui est tapé en base : un nouvel arrivant relit tout', async () => {
    const be = backend()
    const a = await ouvrir(be)
    a.doc.getText('t').insert(0, 'Compte rendu')
    await a.p.flush()
    expect(be.rows.length).toBeGreaterThan(0)

    const c = await ouvrir(be)
    expect(texte(c.doc)).toBe('Compte rendu')
  })

  it('deux personnes hors ligne qui écrivent en même temps ne s’écrasent pas', async () => {
    const be = backend()
    const a = await ouvrir(be, {}, { canalEnPanne: true })
    const b = await ouvrir(be, {}, { canalEnPanne: true })

    a.doc.getText('t').insert(0, 'AAA')
    b.doc.getText('t').insert(0, 'BBB')
    await Promise.all([a.p.flush(), b.p.flush()])

    const c = await ouvrir(be)
    expect(texte(c.doc)).toContain('AAA')
    expect(texte(c.doc)).toContain('BBB')
    expect(texte(c.doc)).toHaveLength(6)
  })

  it('reçoit ce qu’un autre a tapé mais pas encore versé (sync à l’arrivée)', async () => {
    const be = backend()
    const a = await ouvrir(be, { persistDelay: 60_000 })
    a.doc.getText('t').insert(0, 'pas encore en base')
    expect(be.rows.length).toBe(0)

    const b = await ouvrir(be)
    await attendre()
    expect(texte(b.doc)).toBe('pas encore en base')
  })

  it('compacte un journal trop long sans rien perdre', async () => {
    const be = backend()
    const a = await ouvrir(be)
    for (const mot of ['un ', 'deux ', 'trois ', 'quatre ', 'cinq ']) {
      a.doc.getText('t').insert(texte(a.doc).length, mot)
      await a.p.flush()
    }
    expect(be.rows.length).toBe(5)

    await ouvrir(be, { compactAfter: 3 })
    await attendre(20)
    expect(be.rows.length).toBe(1)

    const d = await ouvrir(be)
    expect(texte(d.doc)).toBe('un deux trois quatre cinq ')
  })

  it('sans direct, relit la base à intervalle régulier', async () => {
    const be = backend()
    const statuts = []
    const doc = new Y.Doc()
    const p = new SupabaseYProvider({ supabase: be.client({ canalEnPanne: true }), pageId: 'p1', doc, pollEvery: 15 })
    p.on('status', s => statuts.push(s))
    await p.connect()
    ouverts.push(p)
    await attendre()
    expect(statuts).toContain('degraded')

    const a = await ouvrir(be)
    a.doc.getText('t').insert(0, 'arrivé par la base')
    await a.p.flush()
    await attendre(40)
    expect(texte(doc)).toBe('arrivé par la base')
  })

  it('un lecteur seul ne verse rien en base', async () => {
    const be = backend()
    const l = await ouvrir(be, { canWrite: false })
    l.doc.getText('t').insert(0, 'tentative')
    await l.p.flush()
    expect(be.rows.length).toBe(0)
  })

  it('signale l’état d’enregistrement', async () => {
    const be = backend()
    const a = await ouvrir(be)
    const etats = []
    a.p.on('save', s => etats.push(s))
    a.doc.getText('t').insert(0, 'x')
    await a.p.flush()
    expect(etats).toEqual(['unsaved', 'saving', 'saved'])
  })

  it('va chercher en base ce qu’un message direct perdu ne lui a pas apporté', async () => {
    const be = backend()
    const a = await ouvrir(be)
    const b = await ouvrir(be)

    // b « rate » le premier message direct…
    const vrai = b.p._onMessage.bind(b.p)
    b.p._onMessage = () => {}
    a.doc.getText('t').insert(0, 'AB')
    b.p._onMessage = vrai
    await a.p.flush()
    expect(texte(b.doc)).toBe('')

    // … le suivant en dépend : Yjs le met en attente, et b relit la base.
    a.doc.getText('t').insert(2, 'C')
    await attendre(450)
    expect(texte(b.doc)).toBe('ABC')
  })

  it('ne perd pas une ligne validée en retard avec un identifiant inférieur', async () => {
    const be = backend()
    const a = await ouvrir(be)
    a.doc.getText('t').insert(0, 'premier')
    await a.p.flush()
    const c = await ouvrir(be)

    // Une autre transaction, commencée plus tôt, valide après coup.
    const tardif = new Y.Doc()
    Y.applyUpdate(tardif, Y.encodeStateAsUpdate(a.doc))
    tardif.getText('t').insert(0, '[tard] ')
    const diff = Y.encodeStateAsUpdate(tardif, Y.encodeStateVector(a.doc))
    be.rows.unshift({ id: 0.5, page_id: 'p1', data: toBase64(diff) })
    c.p.lastId = Math.max(c.p.lastId, 1)

    await c.p.refresh()
    expect(texte(c.doc)).toBe('[tard] premier')
  })

  it('met de côté ce qui n’a pas pu être versé, et le reverse à la réouverture', async () => {
    const be = backend()
    const stockage = new Map()
    const storage = { getItem: k => stockage.get(k) ?? null, setItem: (k, v) => stockage.set(k, v), removeItem: k => stockage.delete(k) }

    const doc = new Y.Doc()
    const client = be.client()
    const vraiFrom = client.from
    client.from = t => {
      const q = vraiFrom(t)
      return { ...q, insert: () => Promise.resolve({ error: { message: 'hors ligne' } }) }
    }
    const p = new SupabaseYProvider({ supabase: client, pageId: 'p1', doc, storage, persistDelay: 60_000 })
    await p.connect()
    doc.getText('t').insert(0, 'écrit dans le train')
    await p.destroy()
    expect(be.rows.length).toBe(0)
    expect(stockage.size).toBe(1)

    const d = new Y.Doc()
    const p2 = new SupabaseYProvider({ supabase: be.client(), pageId: 'p1', doc: d, storage, persistDelay: 5 })
    await p2.connect()
    ouverts.push(p2)
    expect(texte(d)).toBe('écrit dans le train')
    await p2.flush()
    expect(be.rows.length).toBe(1)
    expect(stockage.size).toBe(0)
  })

  it('verse un contenu fabriqué hors éditeur en base avant de l’afficher', async () => {
    const be = backend()
    const a = await ouvrir(be)
    const graine = new Y.Doc()
    graine.getText('t').insert(0, 'contenu du modèle')
    await a.p.inject(Y.encodeStateAsUpdate(graine))
    expect(be.rows.length).toBe(1)
    expect(texte(a.doc)).toBe('contenu du modèle')
    // Déjà en base : rien de plus à verser.
    await a.p.flush()
    expect(be.rows.length).toBe(1)
  })

  it('garde le lot et réessaie si l’écriture échoue', async () => {
    const be = backend()
    const a = await ouvrir(be)
    const vraiFrom = a.p.supabase.from
    let refus = true
    a.p.supabase.from = t => {
      const q = vraiFrom(t)
      if (!refus) return q
      return { insert: () => Promise.resolve({ error: { message: 'réseau' } }) }
    }
    a.doc.getText('t').insert(0, 'précieux')
    await a.p.flush()
    expect(a.p.saveState).toBe('error')
    expect(be.rows.length).toBe(0)

    refus = false
    await a.p.flush()
    expect(a.p.saveState).toBe('saved')
    const c = await ouvrir(be)
    expect(texte(c.doc)).toBe('précieux')
  })
})
