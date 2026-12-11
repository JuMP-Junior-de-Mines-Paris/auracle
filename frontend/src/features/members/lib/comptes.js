/**
 * Les comptes des membres : le message à envoyer à quelqu'un dont on vient
 * de créer le compte, ou de renouveler le mot de passe.
 *
 * Le mot de passe est généré par le backend (app/routers/admin.py) et
 * renvoyé une seule fois : rien ne le garde, ni en base, ni ici. Le message
 * est donc la seule trace qu'en aura le bureau — à envoyer tout de suite.
 */

/** Le message prêt à copier-coller. `nouveau` : création de compte, sinon nouveau mot de passe. */
export function messageAcces({ prenom, email, motDePasse, url, nouveau = true }) {
  const salut = `Bonjour${prenom?.trim() ? ` ${prenom.trim()}` : ''},`
  const acces = [
    `Adresse : ${url}`,
    `Identifiant : ${email}`,
    `Mot de passe : ${motDePasse}`,
  ].join('\n')

  return nouveau
    ? [
        salut,
        'Ton compte sur l’Oracle, l’outil de la JuMP, est prêt.',
        acces,
        'Le mot de passe ne se change pas depuis l’Oracle : garde-le de côté (dans Bitwarden, par exemple). En cas d’oubli, demande au bureau de t’en générer un nouveau.',
        'À bientôt sur l’Oracle !',
      ].join('\n\n')
    : [
        salut,
        'Voici ton nouveau mot de passe pour l’Oracle de la JuMP. L’ancien ne fonctionne plus.',
        acces,
        'Garde-le de côté (dans Bitwarden, par exemple).',
      ].join('\n\n')
}

/** Les autres titulaires d'un poste : pendant une passation, ils sont deux. */
export function autresTitulaires(membres, role, saufId = null) {
  return (membres ?? []).filter(m => m.role === role && m.id !== saufId)
}

export const nomCourt = m => [m?.prenom, m?.nom].filter(Boolean).join(' ') || m?.email || 'un membre'

/** « p 26 » → « P26 » ; vide → null. */
export const normaliserPromo = promo => (promo ?? '').replace(/\s+/g, '').toUpperCase() || null

/** La promo la plus récente parmi les membres : celle qu'on propose à un nouveau. */
export function promoRecente(membres) {
  const promos = [...new Set((membres ?? []).map(m => m.promo).filter(Boolean))]
  const num = p => Number(String(p).match(/\d+/)?.[0] ?? -1)
  return promos.sort((a, b) => num(b) - num(a))[0] ?? ''
}

/** Les promos connues, pour les proposer à la saisie. */
export const promosConnues = membres =>
  [...new Set((membres ?? []).map(m => m.promo).filter(Boolean))].sort()
