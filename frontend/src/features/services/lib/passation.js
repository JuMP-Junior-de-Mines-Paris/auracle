import { roleMeta } from '../../../shared/lib/roles'

/**
 * Passation : tirer la checklist du registre, et savoir où on en est.
 *
 * La checklist est calculée ici, en fonctions pures, puis envoyée à la base
 * qui vérifie qu'elle ne vise que des services du poste (026).
 */

const nom = m => (m ? [m.prenom, m.nom].filter(Boolean).join(' ') || m.email || '' : '')

/** Ce qu'il faut faire pour un service, selon la façon dont l'accès se transmet. */
export function itemsDuService(s, { sortant, entrant }) {
  const E = nom(entrant)
  const S = sortant ? nom(sortant) : null
  const titulaires = s.titulaires ?? []
  const entrantDeja = titulaires.some(t => t.profile_id === entrant?.id)
  const base = { service_id: s.id }
  const out = []

  if (s.acces === 'physique') {
    out.push({ ...base, kind: 'remettre', label: `Remettre en main propre à ${E}`, detail: s.procedure ?? null })
    return out
  }

  // D'abord donner, puis basculer la double authentification, enfin
  // retirer l'ancien : on ne coupe jamais avant que l'entrant ait la main.
  if (!entrantDeja) {
    out.push({
      ...base,
      kind: 'donner',
      label: s.acces === 'partage' ? `Donner l’accès à ${E} (identifiants dans Bitwarden)` : `Inviter ${E}`,
      detail: s.procedure ?? null,
    })
  }
  if (s.double_auth?.trim()) {
    out.push({
      ...base,
      kind: 'double_auth',
      label: `Basculer la double authentification sur ${E}`,
      detail: `Aujourd’hui : ${s.double_auth.trim()}`,
    })
  }
  if (s.acces === 'partage') {
    // L'ancien connaît le mot de passe : le changer est la seule façon de
    // lui retirer l'accès.
    out.push({
      ...base,
      kind: 'changer_secret',
      label: 'Changer le mot de passe et le mettre à jour dans Bitwarden',
      detail: s.coffre?.trim() ? `Emplacement : ${s.coffre.trim()}` : 'Emplacement Bitwarden pas encore renseigné dans la fiche du service.',
    })
  } else if (S) {
    out.push({ ...base, kind: 'retirer', label: `Retirer l’accès de ${S}`, detail: null })
  }
  return out
}

/** La checklist complète d'un poste. */
export function genererChecklist(services, { poste, sortant, entrant }) {
  const actifs = services.filter(s => s.role_code === poste && !s.archived)
  const items = []
  if (actifs.some(s => s.acces === 'partage')) {
    items.push({
      service_id: null,
      kind: 'libre',
      label: `Ajouter ${nom(entrant)} à la collection Bitwarden « ${roleMeta(poste).label} »`
        + (sortant ? ` et en retirer ${nom(sortant)}` : ''),
      detail: 'Dans Bitwarden : organisation JuMP › Collections › le poste › Membres.',
    })
  }
  for (const s of actifs) items.push(...itemsDuService(s, { sortant, entrant }))
  return items
}

/** Services du poste entrés au registre après le lancement : pas encore dans la checklist. */
export function servicesOublies(services, poste, items) {
  const couverts = new Set(items.map(i => i.service_id).filter(Boolean))
  return services.filter(s => s.role_code === poste && !s.archived && !couverts.has(s.id))
}

export const estFini = it => Boolean(it.confirme_at) || Boolean(it.sans_objet)

export function progression(items) {
  const total = items.length
  const finis = items.filter(estFini).length
  return { total, finis, ratio: total ? finis / total : 0, complet: total > 0 && finis === total }
}

/**
 * Qui peut cocher quoi — miroir de set_handover_item (026). L'interface
 * n'en est que le reflet : la base refuse de toute façon.
 */
export function droits(handover, userId, { gereTout = false, monRole = null } = {}) {
  const estSortant = Boolean(userId) && handover.sortant_id === userId
  const estEntrant = Boolean(userId) && handover.entrant_id === userId
  const pilote = estSortant || handover.role_code === monRole || gereTout
  // Symétrie (027) : le sortant ne confirme pas, l'entrant ne coche pas
  // « fait » — même s'il occupe déjà le poste dans l'Oracle.
  const peutFaire = pilote && !estEntrant
  const peutConfirmer = estEntrant || (gereTout && !estSortant)
  return { pilote, peutFaire, peutConfirmer, estSortant, estEntrant }
}

/** Ce qui attend la personne connectée. */
export function enAttenteDe(items, handover, userId) {
  if (handover.statut !== 'en_cours') return []
  return items.filter(it => {
    if (estFini(it)) return false
    if (handover.entrant_id === userId) return true                  // à confirmer
    if (handover.sortant_id === userId) return !it.fait_at            // à faire
    return false
  })
}

/** Regroupe les éléments consécutifs d'un même service, dans l'ordre de la checklist. */
export function grouperParService(items) {
  const groupes = []
  for (const it of items) {
    const dernier = groupes[groupes.length - 1]
    if (dernier && dernier.service_id === (it.service_id ?? null)) dernier.items.push(it)
    else groupes.push({ service_id: it.service_id ?? null, service: it.service ?? null, items: [it] })
  }
  return groupes
}
