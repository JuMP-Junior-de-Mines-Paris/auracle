/**
 * Vocabulaire de l'annuaire des services, et suggestions par poste.
 *
 * Les suggestions ne sont que des points de départ : rien n'est créé tant
 * qu'on ne clique pas, et chaque champ reste modifiable. Elles évitent la
 * page blanche le jour où un trésorier ouvre l'écran pour la première fois.
 */

export const CATEGORIES = [
  { code: 'banque',         label: 'Banque',         icone: '🏦' },
  { code: 'administration', label: 'Administration', icone: '🏛️' },
  { code: 'comptabilite',   label: 'Comptabilité',   icone: '🧾' },
  { code: 'communication',  label: 'Communication',  icone: '📣' },
  { code: 'outils',         label: 'Outils',         icone: '🧰' },
  { code: 'materiel',       label: 'Matériel',       icone: '🔑' },
  { code: 'autre',          label: 'Autre',          icone: '📦' },
]

export const categorie = code => CATEGORIES.find(c => c.code === code) ?? CATEGORIES[CATEGORIES.length - 1]

/**
 * Comment un accès se transmet. C'est la donnée qui compte pour la
 * passation : elle dira quoi faire, service par service.
 */
export const ACCES = [
  {
    code: 'nominatif',
    label: 'Compte nominatif',
    court: 'Nominatif',
    aide: 'Chacun son compte. À la passation : inviter l’entrant, puis retirer le sortant.',
    bg: 'var(--tint-blue)', fg: 'var(--ember)',
  },
  {
    code: 'partage',
    label: 'Identifiant partagé',
    court: 'Partagé',
    aide: 'Un seul compte pour le poste. Le mot de passe vit dans Bitwarden et se change à chaque passation.',
    bg: 'var(--tint-warn)', fg: 'var(--warn)',
  },
  {
    code: 'physique',
    label: 'Objet physique',
    court: 'Physique',
    aide: 'Carte, chéquier, clé, tampon : remis en main propre.',
    bg: 'var(--tint-violet)', fg: 'var(--violet)',
  },
]

export const acces = code => ACCES.find(a => a.code === code) ?? ACCES[0]

export const NIVEAUX = [
  { code: 'admin',       label: 'Administrateur' },
  { code: 'utilisateur', label: 'Utilisateur' },
  { code: 'lecture',     label: 'Lecture seule' },
]

export const niveau = code => NIVEAUX.find(n => n.code === code) ?? NIVEAUX[1]

/** Les postes qui peuvent tenir des services, dans l'ordre du bureau. */
export const POSTES = [
  'president', 'vice_president', 'secretaire_general', 'tresorier', 'vice_tresorier',
  'respo_dev_co', 'respo_qualite', 'respo_com', 'respo_info', 'chef_de_projet',
]

const P_BANQUE = "Dans l’espace de gestion des utilisateurs : inviter l’entrant avec les mêmes droits, vérifier qu’il se connecte, puis retirer le sortant."

export const SUGGESTIONS = {
  tresorier: [
    { name: 'Banque en ligne', categorie: 'banque', acces: 'nominatif', procedure: P_BANQUE,
      double_auth: 'À préciser : sur quel téléphone arrivent les codes ?' },
    { name: 'Carte bancaire', categorie: 'materiel', acces: 'physique',
      procedure: 'Commander une carte au nom de l’entrant ; restituer ou détruire l’ancienne.' },
    { name: 'Chéquier', categorie: 'materiel', acces: 'physique', procedure: 'Remis en main propre.' },
    { name: 'impots.gouv — espace professionnel', url: 'https://www.impots.gouv.fr/professionnel',
      categorie: 'administration', acces: 'partage',
      procedure: 'Changer le mot de passe, le mettre à jour dans Bitwarden, partager la collection avec l’entrant.' },
    { name: 'URSSAF', url: 'https://www.urssaf.fr', categorie: 'administration', acces: 'partage',
      procedure: 'Changer le mot de passe, le mettre à jour dans Bitwarden.' },
    { name: 'Logiciel de facturation', categorie: 'comptabilite', acces: 'nominatif' },
    { name: 'Portail de l’expert-comptable', categorie: 'comptabilite', acces: 'nominatif' },
  ],
  vice_tresorier: [
    { name: 'Banque en ligne (consultation)', categorie: 'banque', acces: 'nominatif', procedure: P_BANQUE },
  ],
  president: [
    { name: 'Espace Junior-Entreprises (CNJE)', categorie: 'administration', acces: 'nominatif' },
    { name: 'Le Compte Asso', url: 'https://lecompteasso.associations.gouv.fr', categorie: 'administration', acces: 'nominatif' },
    { name: 'Assurance responsabilité civile', categorie: 'administration', acces: 'partage' },
    { name: 'Signature électronique', categorie: 'outils', acces: 'nominatif' },
  ],
  vice_president: [],
  secretaire_general: [
    { name: 'Archives (OneDrive)', categorie: 'outils', acces: 'nominatif' },
    { name: 'Boîte mail de contact', categorie: 'communication', acces: 'partage' },
    { name: 'Tampon de la JuMP', categorie: 'materiel', acces: 'physique' },
  ],
  respo_com: [
    { name: 'Instagram', url: 'https://www.instagram.com', categorie: 'communication', acces: 'partage' },
    { name: 'Page LinkedIn', url: 'https://www.linkedin.com', categorie: 'communication', acces: 'nominatif',
      procedure: 'Ajouter l’entrant comme super-administrateur de la page, puis retirer le sortant.' },
    { name: 'Canva', url: 'https://www.canva.com', categorie: 'communication', acces: 'nominatif' },
    { name: 'Site web — hébergement', categorie: 'outils', acces: 'partage' },
  ],
  respo_info: [
    { name: 'Nom de domaine jump-mines.fr', categorie: 'outils', acces: 'partage' },
    { name: 'Microsoft 365 — administration', url: 'https://admin.microsoft.com', categorie: 'outils', acces: 'nominatif' },
    { name: 'Bitwarden — organisation JuMP', url: 'https://vault.bitwarden.com', categorie: 'outils', acces: 'nominatif',
      procedure: 'Inviter l’entrant dans l’organisation, lui donner les collections de son poste, retirer le sortant.' },
    { name: 'Supabase', url: 'https://supabase.com/dashboard', categorie: 'outils', acces: 'nominatif' },
    { name: 'Vercel', url: 'https://vercel.com', categorie: 'outils', acces: 'nominatif' },
  ],
  respo_dev_co: [
    { name: 'LinkedIn Sales Navigator', url: 'https://www.linkedin.com/sales', categorie: 'communication', acces: 'nominatif' },
  ],
  respo_qualite: [],
  chef_de_projet: [],
}

/** Échéance dans moins de 30 jours (ou dépassée) : on le signale. */
export function echeanceProche(date, maintenant = new Date()) {
  if (!date) return null
  const jours = Math.ceil((new Date(date + 'T00:00:00') - new Date(maintenant.toDateString())) / 864e5)
  if (jours < 0) return { jours, label: 'Échéance dépassée', urgent: true }
  if (jours <= 30) return { jours, label: jours === 0 ? 'Échéance aujourd’hui' : `Échéance dans ${jours} j`, urgent: jours <= 7 }
  return null
}

/**
 * Un accès détenu par quelqu'un qui n'occupe pas (ou plus) le poste du
 * service. Pas forcément une erreur — le président co-signe souvent à la
 * banque — mais c'est exactement ce qu'on vérifie après une passation.
 */
export function horsPoste(access, service) {
  if (!service.role_code) return false
  if (!access.profile_id) return true            // personne extérieure : à garder à l'œil
  return access.membre?.role !== service.role_code
}

/** Ce qui mérite l'attention sur une fiche, du plus grave au moins grave. */
export function alertes(service) {
  const out = []
  if (service.acces === 'partage' && !service.coffre?.trim()) {
    out.push({ code: 'coffre', label: 'Mot de passe : emplacement Bitwarden à renseigner' })
  }
  if ((service.titulaires ?? []).length === 0) {
    out.push({ code: 'personne', label: service.acces === 'physique' ? 'Personne ne le détient' : 'Personne n’a accès' })
  }
  return out
}

/** « www.impots.gouv.fr » — pour afficher un lien sans son protocole. */
export function domaine(url) {
  try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url ?? '' }
}
