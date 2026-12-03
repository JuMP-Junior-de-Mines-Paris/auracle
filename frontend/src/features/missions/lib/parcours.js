/**
 * Parcours qualité d'une mission (032) : vocabulaire et regroupements.
 * Fonctions pures, testées sans base.
 *
 * Le statut d'une étape est calculé en base (mission_etapes_etat) :
 *   terminee | sans_objet | a_valider | a_faire | bloquee
 */

export const STATUTS_ETAPE = {
  terminee:   { label: 'Fait',        bg: 'var(--tint-ok)', fg: 'var(--ok)' },
  sans_objet: { label: 'Sans objet',  bg: 'var(--paper-2)', fg: 'var(--ink-3)' },
  a_valider:  { label: 'À valider',   bg: 'var(--tint-warn)', fg: 'var(--warn)' },
  a_faire:    { label: 'À faire',     bg: 'var(--tint-blue)', fg: 'var(--ember)' },
  bloquee:    { label: 'Bloquée',     bg: 'var(--paper-2)', fg: 'var(--ink-4)' },
}

export const statutEtape = code => STATUTS_ETAPE[code] ?? STATUTS_ETAPE.a_faire

export const ACTIONS_EVENEMENT = {
  fait:       'a fait',
  sans_objet: 'a déclaré sans objet',
  valide:     'a validé',
  refuse:     'a refusé',
  annule:     'a annulé',
  echeance:   'a fixé l’échéance de',
}

export const terminee = e => e.statut === 'terminee' || e.statut === 'sans_objet'

/** Les étapes regroupées par phase, dans l'ordre du parcours. */
export function parPhase(etapes = []) {
  const phases = []
  for (const e of [...etapes].sort((a, b) => a.position - b.position)) {
    let p = phases.at(-1)
    if (!p || p.phase !== e.phase) {
      p = { phase: e.phase, etapes: [], faites: 0 }
      phases.push(p)
    }
    p.etapes.push(e)
    if (terminee(e)) p.faites += 1
  }
  return phases
}

/** Avancement : étapes terminées sur le total, et la prochaine à traiter. */
export function avancement(etapes = []) {
  const triees = [...etapes].sort((a, b) => a.position - b.position)
  const faites = triees.filter(terminee).length
  return {
    faites,
    total: triees.length,
    pct: triees.length ? Math.round((faites / triees.length) * 100) : 0,
    prochaine: triees.find(e => e.statut === 'a_faire' || e.statut === 'a_valider') ?? null,
    aValider: triees.filter(e => e.statut === 'a_valider').length,
    enRetard: triees.filter(e => e.en_retard).length,
  }
}

/** « Trésorier·ère », ou le chef de projet de la mission, nommé si on le connaît. */
export function responsable(e, chefNom = null) {
  if (e.responsable_label) return e.responsable_label
  return chefNom ? `Chef de projet (${chefNom})` : 'Chef de projet'
}

export const jourCourt = d =>
  d ? new Date(String(d).length === 10 ? `${d}T00:00:00` : d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : ''

/** Un lien de preuve acceptable pour la base : http(s), sans espace. */
export const lienValide = url => /^https?:\/\/\S+$/i.test(String(url ?? '').trim())

/**
 * Le modèle tel que l'éditeur le manipule, prêt pour
 * parcours_modele_enregistrer : dans l'ordre, et chaque prérequis placé
 * avant l'étape qui en dépend (sinon la base refuse).
 */
export function versModeleSql(etapes = []) {
  const vus = new Set()
  return etapes.map(e => {
    const prerequis = (e.prerequis ?? []).filter(c => vus.has(c))
    if (e.code) vus.add(e.code)
    return {
      code: e.code || null,
      phase: (e.phase ?? '').trim(),
      libelle: (e.libelle ?? '').trim(),
      aide: e.aide?.trim() || null,
      responsable_role: e.responsable_role || null,
      validation: e.validation || null,
      preuve_requise: Boolean(e.preuve_requise),
      sans_objet_possible: Boolean(e.sans_objet_possible),
      prerequis,
      delai_jours: e.delai_jours === '' || e.delai_jours == null ? null : Number(e.delai_jours),
    }
  })
}
