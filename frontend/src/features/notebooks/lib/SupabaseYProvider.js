import * as Y from 'yjs'
import {
  Awareness, encodeAwarenessUpdate, applyAwarenessUpdate, removeAwarenessStates,
} from 'y-protocols/awareness'
import { toBase64, fromBase64 } from './base64'
import { ouvrirCanal } from './realtime'

/**
 * Fournisseur Yjs pour une page de carnet, sur Supabase seul.
 *
 * Deux chemins, qui se rattrapent l'un l'autre :
 *
 *   le direct   canal Realtime privé « page:<id> » — chaque frappe part
 *               aussitôt aux autres, avec les curseurs (awareness) ;
 *   la base     table notebook_page_updates, en ajout seul — ce qui a été
 *               tapé y est versé par paquets toutes les ~600 ms.
 *
 * Le direct est « au plus une fois » : un message peut se perdre. La base
 * fait donc foi, et on la relit souvent — à l'arrivée, à la reconnexion,
 * quand Yjs signale qu'il lui manque un morceau, toutes les 30 s par
 * sécurité, toutes les 5 s si le direct est coupé.
 *
 * Pourquoi un journal plutôt qu'un document réécrit : deux sauvegardes
 * concurrentes d'un document complet s'écrasent ; deux insertions dans un
 * journal, jamais. Rejouer le journal dans n'importe quel ordre, doublons
 * compris, donne le même document — c'est la garantie d'un CRDT.
 */

// Au-delà, on ne diffuse pas la mise à jour (le canal a une limite de
// taille par message) : on prévient les autres d'aller relire la base.
const DIFFUSION_MAX = 200_000

// Les identifiants sont attribués à l'insertion, mais les transactions
// peuvent valider dans un autre ordre : une ligne d'id inférieur peut
// apparaître après qu'on a lu plus loin. On relit donc avec un recouvrement
// (réappliquer une mise à jour est sans effet).
const RECOUVREMENT = 50

const cleAttente = pageId => `carnet:attente:${pageId}`

export class SupabaseYProvider {
  constructor({
    supabase,
    pageId,
    doc = new Y.Doc(),
    canWrite = true,
    user = null,              // { id, name, color } — présence et curseur
    persistDelay = 600,
    compactAfter = 60,
    pollEvery = 5000,         // direct coupé
    livePollEvery = 30000,    // direct actif : filet de sécurité
    storage = typeof localStorage !== 'undefined' ? localStorage : null,
  }) {
    this.supabase = supabase
    this.pageId = pageId
    this.doc = doc
    this.canWrite = canWrite
    this.user = user
    this.persistDelay = persistDelay
    this.compactAfter = compactAfter
    this.pollEvery = pollEvery
    this.livePollEvery = livePollEvery
    this.storage = storage

    this.awareness = new Awareness(doc)
    if (user) this.awareness.setLocalStateField('user', { name: user.name, color: user.color })

    this.lastId = 0
    this.vus = new Set()
    this.pending = []
    this.pendingNeedsPull = false
    this.timer = null
    this.retryDelay = 0
    this.flushing = null
    this.reflush = false
    this.pulling = null
    this.pullAgain = false
    this.pullTimer = null
    this.pollTimer = null
    this.pollDelay = null
    this.channel = null
    this.synced = false
    this.destroyed = false
    this.status = 'connecting'     // connecting | live | degraded
    this.saveState = 'saved'       // saved | unsaved | saving | error
    this.listeners = new Map()

    this._onDocUpdate = this._onDocUpdate.bind(this)
    this._onAwarenessUpdate = this._onAwarenessUpdate.bind(this)
    this._onPageHide = this._onPageHide.bind(this)
  }

  // ── Événements ────────────────────────────────────────────────────────
  //   status    'connecting' | 'live' | 'degraded'
  //   save      'saved' | 'unsaved' | 'saving' | 'error'
  //   presence  [{ id, name, color }]
  //   local     une modification locale vient d'être faite
  //   <autre>   message applicatif diffusé par broadcast(nom, données)

  on(evt, cb) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, new Set())
    this.listeners.get(evt).add(cb)
    return () => this.listeners.get(evt)?.delete(cb)
  }

  _emit(evt, payload) {
    for (const cb of this.listeners.get(evt) ?? []) {
      try { cb(payload) } catch (e) { console.error(e) }
    }
  }

  _setStatus(s) { if (this.status !== s) { this.status = s; this._emit('status', s) } }
  _setSave(s) { this.saveState = s; this._emit('save', s) }

  // ── Cycle de vie ──────────────────────────────────────────────────────

  async connect() {
    const lignes = await this._pull()
    if (this.destroyed) return
    this.synced = true

    this.doc.on('update', this._onDocUpdate)
    this.awareness.on('update', this._onAwarenessUpdate)
    if (typeof window !== 'undefined') window.addEventListener('pagehide', this._onPageHide)

    // Ce qui n'avait pas pu être versé à la dernière fermeture.
    this._restaurerAttente()

    this._subscribe()
    this._startPolling(this.livePollEvery)

    if (this.canWrite && lignes.length > this.compactAfter) {
      this._compact(lignes).catch(() => { /* on retentera à la prochaine ouverture */ })
    }
  }

  async destroy() {
    if (this.destroyed) return
    // Retirer son curseur chez les autres, tant que le canal est ouvert.
    removeAwarenessStates(this.awareness, [this.doc.clientID], 'local')
    this.destroyed = true
    this.doc.off('update', this._onDocUpdate)
    this.awareness.off('update', this._onAwarenessUpdate)
    this.awareness.destroy()
    if (typeof window !== 'undefined') window.removeEventListener('pagehide', this._onPageHide)
    this._stopPolling()
    clearTimeout(this.pullTimer)
    // Fermer le canal d'abord : une nouvelle instance sur la même page
    // (navigation aller-retour) doit pouvoir rouvrir le sujet sans attendre
    // la fin de l'écriture ci-dessous.
    const ch = this.channel
    this.channel = null
    if (ch) this.supabase.removeChannel(ch)
    await this.flush()
    this.listeners.clear()
  }

  /** Relit la base — au retour sur l'onglet, après une coupure. */
  refresh() { return this._pull() }

  /** Diffuse un message applicatif (ex. « une tâche a changé »). */
  broadcast(name, data = {}) { this._send('app', { name, data }) }

  /** Le nom du membre est connu après coup : on met à jour curseur et présence. */
  setUser(user) {
    this.user = user
    if (this.destroyed || !user) return
    this.awareness.setLocalStateField('user', { name: user.name, color: user.color })
    if (this.status === 'live') this.channel?.track({ id: user.id, name: user.name, color: user.color })
  }

  /**
   * Verse une mise à jour fabriquée hors de l'éditeur (contenu initial
   * d'une page) : en base d'abord, pour qu'elle ne puisse plus se perdre,
   * puis dans le document ouvert.
   */
  async inject(update) {
    const { error } = await this.supabase
      .from('notebook_page_updates')
      .insert({ page_id: this.pageId, data: toBase64(update) })
    if (error) throw error
    if (!this.destroyed) {
      this._apply([update])
      this._send('pull', {})
    }
  }

  // ── Base ──────────────────────────────────────────────────────────────

  _pull() {
    // Une lecture à la fois. Une demande qui arrive pendant une lecture en
    // déclenche une seconde, juste après : la première a pu partir avant
    // l'écriture qu'on vient de nous signaler.
    if (this.pulling) {
      this.pullAgain = true
      return this.pulling
    }
    this.pulling = (async () => {
      const toutes = []
      try {
        do {
          this.pullAgain = false
          let depuis = Math.max(0, this.lastId - RECOUVREMENT)
          for (;;) {
            const { data, error } = await this.supabase
              .from('notebook_page_updates')
              .select('id, data')
              .eq('page_id', this.pageId)
              .gt('id', depuis)
              .order('id')
              .limit(1000)
            if (error) throw error
            const lignes = data ?? []
            if (lignes.length === 0) break
            const nouvelles = lignes.filter(l => !this.vus.has(l.id))
            this._apply(nouvelles.map(l => l.data))
            for (const l of nouvelles) this.vus.add(l.id)
            depuis = lignes[lignes.length - 1].id
            this.lastId = Math.max(this.lastId, depuis)
            toutes.push(...nouvelles)
            if (lignes.length < 1000) break
          }
        } while (this.pullAgain && !this.destroyed)
      } finally {
        this.pulling = null
      }
      return toutes
    })()
    return this.pulling
  }

  _apply(updates) {
    this.doc.transact(() => {
      for (const u of updates) {
        try {
          Y.applyUpdate(this.doc, typeof u === 'string' ? fromBase64(u) : u, this)
        } catch (e) {
          // Une ligne illisible ne doit pas empêcher d'ouvrir la page.
          console.warn('Mise à jour Yjs ignorée', e)
        }
      }
    }, this)
    // Une mise à jour qui dépend d'une autre qu'on n'a pas (message direct
    // perdu) reste en attente dans Yjs : on va chercher le manquant en base.
    if (this.doc.store.pendingStructs || this.doc.store.pendingDs) this._pullSoon()
  }

  _pullSoon(delay = 300) {
    if (this.pullTimer || this.destroyed) return
    this.pullTimer = setTimeout(() => {
      this.pullTimer = null
      this._pull().catch(() => {})
    }, delay)
  }

  _onDocUpdate(update, origin) {
    if (origin === this || this.destroyed || !this.canWrite) return
    const b64 = toBase64(update)
    if (b64.length <= DIFFUSION_MAX) this._send('update', { u: b64 })
    else this.pendingNeedsPull = true
    this.pending.push(update)
    this._setSave('unsaved')
    this._emit('local')
    this._schedule(this.persistDelay)
  }

  _schedule(delay) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.flush() }, delay)
  }

  /** Verse en base ce qui a été tapé. Appelé au fil de l'eau et à la fermeture. */
  async flush() {
    clearTimeout(this.timer)
    this.timer = null
    if (this.flushing) { this.reflush = true; return this.flushing }
    if (this.pending.length === 0) return

    const lot = this.pending
    // Le signal « allez relire la base » appartient à ce lot : il ne part
    // qu'une fois ce lot-ci écrit, pas un lot antérieur.
    const lotNeedsPull = this.pendingNeedsPull
    this.pending = []
    this.pendingNeedsPull = false
    const fusion = lot.length === 1 ? lot[0] : Y.mergeUpdates(lot)
    this._setSave('saving')

    this.flushing = (async () => {
      const { error } = await this.supabase
        .from('notebook_page_updates')
        .insert({ page_id: this.pageId, data: toBase64(fusion) })
      if (error) {
        // Rien n'est perdu : le lot repart en tête de file, on réessaie
        // avec un délai croissant. Si la page se ferme, il est mis de côté
        // dans le navigateur et reversé à la prochaine ouverture.
        this.pending.unshift(fusion)
        this.pendingNeedsPull = this.pendingNeedsPull || lotNeedsPull
        this._setSave('error')
        if (this.destroyed) {
          this._mettreDeCote()
        } else {
          this.retryDelay = Math.min(Math.max(this.retryDelay * 2, 1000), 30000)
          this._schedule(this.retryDelay)
        }
      } else {
        this.retryDelay = 0
        if (lotNeedsPull) this._send('pull', {})
        this._setSave(this.pending.length ? 'unsaved' : 'saved')
      }
    })()

    try { await this.flushing } finally { this.flushing = null }
    if (this.reflush) { this.reflush = false; await this.flush() }
  }

  // ── Ce qui n'a pas pu être versé ──────────────────────────────────────

  _mettreDeCote() {
    if (!this.storage || this.pending.length === 0) return
    try {
      const deja = this.storage.getItem(cleAttente(this.pageId))
      const lot = [...(deja ? [fromBase64(deja)] : []), ...this.pending]
      this.storage.setItem(cleAttente(this.pageId), toBase64(Y.mergeUpdates(lot)))
    } catch { /* stockage plein ou interdit : rien de mieux à faire */ }
  }

  _restaurerAttente() {
    if (!this.storage || !this.canWrite) return
    let b64 = null
    try { b64 = this.storage.getItem(cleAttente(this.pageId)) } catch { return }
    if (!b64) return
    try { this.storage.removeItem(cleAttente(this.pageId)) } catch { /* ignoré */ }
    try {
      // Origine locale : la mise à jour repasse par le circuit normal
      // (diffusion, versement en base).
      Y.applyUpdate(this.doc, fromBase64(b64), 'restauration')
    } catch (e) {
      console.warn('Modifications en attente illisibles', e)
    }
  }

  /** Onglet fermé : l'écriture réseau n'aura pas le temps d'aboutir. */
  _onPageHide() {
    this._mettreDeCote()
    this.flush()
  }

  /**
   * Remplace les lignes lues par une seule qui les contient toutes.
   * Sûr même à plusieurs : on n'efface que des lignes dont le contenu est
   * dans la ligne insérée, et un doublon de fusion est sans effet.
   */
  async _compact(lignes) {
    const fusion = Y.mergeUpdates(lignes.map(l => fromBase64(l.data)))
    const { error } = await this.supabase
      .from('notebook_page_updates')
      .insert({ page_id: this.pageId, data: toBase64(fusion) })
    if (error) return
    const ids = lignes.map(l => l.id)
    for (let i = 0; i < ids.length; i += 200) {
      await this.supabase.from('notebook_page_updates').delete().in('id', ids.slice(i, i + 200))
    }
  }

  // ── Direct ────────────────────────────────────────────────────────────

  async _subscribe() {
    const ch = await ouvrirCanal(this.supabase, `page:${this.pageId}`, {
      config: {
        private: true,
        broadcast: { self: false },
        presence: { key: this.user?.id ?? String(this.doc.clientID) },
      },
    })
    if (this.destroyed) { this.supabase.removeChannel(ch); return }

    ch.on('broadcast', { event: 'y' }, ({ payload }) => this._onMessage(payload))
    ch.on('presence', { event: 'sync' }, () => this._emit('presence', this.presence()))

    ch.subscribe(async status => {
      if (this.destroyed || this.channel !== ch) return
      if (status === 'SUBSCRIBED') {
        this._setStatus('live')
        this._startPolling(this.livePollEvery)
        if (this.user) ch.track({ id: this.user.id, name: this.user.name, color: this.user.color })
        // Ce qui a été versé en base entre la lecture et l'abonnement.
        await this._pull().catch(() => {})
        if (this.canWrite) {
          // Ce que les autres ont tapé sans l'avoir encore versé…
          this._send('sync-req', { sv: toBase64(Y.encodeStateVector(this.doc)), from: this.doc.clientID })
          // … et ce que nous avons versé pendant une coupure : qu'ils relisent.
          this._send('pull', {})
        }
        this._broadcastAwareness()
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        this._setStatus('degraded')
        this._startPolling(this.pollEvery)
      }
    })

    this.channel = ch
  }

  presence() {
    const etat = this.channel?.presenceState?.() ?? {}
    return Object.values(etat).map(metas => metas[0]).filter(Boolean)
  }

  _send(t, payload) {
    // Avant l'abonnement, realtime-js retomberait sur l'API REST : inutile,
    // la base fera foi.
    if (!this.channel || this.status !== 'live') return
    this.channel.send({ type: 'broadcast', event: 'y', payload: { t, ...payload } })
  }

  _onMessage(p) {
    if (!p || this.destroyed) return
    switch (p.t) {
      case 'update':
        this._apply([p.u])
        break
      case 'sync-req': {
        if (this.canWrite) {
          const diff = Y.encodeStateAsUpdate(this.doc, fromBase64(p.sv))
          // [0, 0] : rien que l'autre n'ait déjà.
          if (diff.length > 2) {
            const b64 = toBase64(diff)
            if (b64.length <= DIFFUSION_MAX) this._send('sync-res', { u: b64, to: p.from })
          }
        }
        this._broadcastAwareness()
        break
      }
      case 'sync-res':
        if (p.to === this.doc.clientID) this._apply([p.u])
        break
      case 'awareness':
        applyAwarenessUpdate(this.awareness, fromBase64(p.u), this)
        break
      case 'pull':
        this._pull().catch(() => {})
        break
      case 'app':
        this._emit(p.name, p.data)
        break
      default:
    }
  }

  _onAwarenessUpdate({ added, updated, removed }, origin) {
    if (origin === this) return
    if (![...added, ...updated, ...removed].includes(this.doc.clientID)) return
    this._broadcastAwareness()
  }

  _broadcastAwareness() {
    if (!this.canWrite) return
    this._send('awareness', { u: toBase64(encodeAwarenessUpdate(this.awareness, [this.doc.clientID])) })
  }

  _startPolling(every) {
    if (this.destroyed) return
    if (this.pollTimer && this.pollDelay === every) return
    clearInterval(this.pollTimer)
    this.pollDelay = every
    this.pollTimer = setInterval(() => { this._pull().catch(() => {}) }, every)
  }

  _stopPolling() {
    clearInterval(this.pollTimer)
    this.pollTimer = null
    this.pollDelay = null
  }
}
