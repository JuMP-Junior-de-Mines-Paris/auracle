/**
 * Annuaire : vocabulaire des filtres, export CSV pour l'IA, prompts, et
 * lecture de la réponse de l'IA. Fonctions pures, testées sans base.
 *
 * Les secteurs et niveaux sont calculés en base (028) : groupe d'entreprise
 * normalisé, secteur tiré d'une table de correspondance, niveau tiré du poste.
 */

export const SECTEURS = [
  { code: 'energie',       label: 'Énergie' },
  { code: 'industrie',     label: 'Industrie & matériaux' },
  { code: 'aero_defense',  label: 'Aéronautique & défense' },
  { code: 'transport',     label: 'Transport & mobilité' },
  { code: 'sante_chimie',  label: 'Santé & chimie' },
  { code: 'finance',       label: 'Banque & finance' },
  { code: 'conseil',       label: 'Conseil' },
  { code: 'numerique',     label: 'Numérique' },
  { code: 'construction',  label: 'Construction & ingénierie' },
  { code: 'environnement', label: 'Environnement' },
  { code: 'conso',         label: 'Conso & luxe' },
  { code: 'public',        label: 'Secteur public' },
  { code: 'recherche',     label: 'Recherche & enseignement' },
  { code: 'autre',         label: 'Autre' },
  { code: '__inconnu__',   label: 'Secteur inconnu' },
  // Hors cible : jamais proposés par défaut, mais nommés si on les croise.
  { code: 'ecole',         label: 'Mines Paris (école)' },
  { code: 'independant',   label: 'Indépendant' },
  { code: 'sans_activite', label: 'Sans activité' },
]

export const secteurLabel = code => SECTEURS.find(s => s.code === (code ?? '__inconnu__'))?.label ?? code

export const NIVEAUX = [
  { code: 'decideurs', label: 'Décideurs (dirigeants + directeurs)' },
  { code: 'dirigeant', label: 'Dirigeants' },
  { code: 'directeur', label: 'Directeurs' },
  { code: 'manager',   label: 'Managers' },
  { code: 'expert',    label: 'Experts' },
]

export const NIVEAU_COURT = { dirigeant: 'Dirigeant', directeur: 'Directeur', manager: 'Manager', expert: 'Expert' }

export const PROMOS = [
  { code: '',          label: 'Toutes les promos' },
  { code: '2015-',     label: 'Depuis 2015' },
  { code: '2005-2014', label: '2005 – 2014' },
  { code: '1995-2004', label: '1995 – 2004' },
  { code: '-1994',     label: 'Avant 1995' },
]

/** « 2005-2014 » → { promo_min: 2005, promo_max: 2014 }. */
export function bornesPromo(code) {
  if (!code) return {}
  const [a, b] = code.split('-')
  return { ...(a ? { promo_min: Number(a) } : {}), ...(b ? { promo_max: Number(b) } : {}) }
}

export const FILTRES_VIDES = {
  q: '', secteur: '', niveau: '', promo: '', zone: '', statut: '', demarche: '', groupe: '',
  prospectables: true, dejaClient: false,
}

/**
 * Les filtres de l'écran, traduits pour annuaire_filtre (028). Seuls les
 * filtres renseignés partent : un champ absent veut dire « pas de filtre ».
 *   demarche  '' | 'jamais' | <uuid du membre>
 *   statut    '' | '__aucun__' | <code>
 */
export function versFiltresSql(f = {}, ids = null) {
  const out = {}
  if (f.q?.trim()) out.q = f.q.trim()
  if (f.secteur) out.secteur = f.secteur
  if (f.niveau) out.niveau = f.niveau
  if (f.groupe) out.groupe = f.groupe
  if (f.zone) out.zone = f.zone
  if (f.statut) out.statut = f.statut
  if (f.demarche === 'jamais') out.jamais_demarche = true
  else if (f.demarche) out.demarche_par = f.demarche
  if (f.prospectables) out.prospectables = true
  if (f.dejaClient) out.deja_client = true
  Object.assign(out, bornesPromo(f.promo))
  if (ids?.length) out.ids = ids
  return out
}

/** Nombre de filtres posés, hors ceux qui sont actifs par défaut. */
export function nbFiltresActifs(f) {
  const d = FILTRES_VIDES
  return ['secteur', 'niveau', 'promo', 'zone', 'statut', 'demarche', 'groupe']
    .filter(k => f[k] && f[k] !== d[k]).length
    + (f.dejaClient ? 1 : 0)
    + (f.prospectables === d.prospectables ? 0 : 1)
}

// ── Export CSV ─────────────────────────────────────────────────────────

/** Colonnes du CSV, dans l'ordre, avec ce que chacune veut dire pour l'IA. */
export const COLONNES_EXPORT = [
  ['numero', 'identifiant de la fiche dans l’Oracle'],
  ['prenom', null], ['nom', null],
  ['promo', 'année de diplôme'],
  ['mastere', 'mastère spécialisé, le cas échéant'],
  ['poste', null],
  ['niveau', 'dirigeant, directeur, manager ou expert (déduit du poste)'],
  ['entreprise', 'libellé brut de l’employeur'],
  ['groupe', 'entreprise normalisée (filiales regroupées)'],
  ['secteur', null],
  ['ville', null], ['pays', null],
  ['linkedin', null],
  ['fiche_alumni', 'fiche Mines Paris Alumni'],
  ['statut', 'où en est la prospection'],
  ['dernier_contact', 'date de la dernière démarche JuMP'],
  ['demarche_par', 'membre JuMP qui l’a démarché'],
  ['deja_client', 'oui si son entreprise a déjà confié une étude à la JuMP'],
]

function cellule(v) {
  if (v === null || v === undefined) return ''
  const s = typeof v === 'boolean' ? (v ? 'oui' : 'non') : String(v)
  // RFC 4180 : guillemets doublés, champ entre guillemets s'il le faut.
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Lignes de exporter_contacts() → texte CSV (UTF-8, séparateur virgule). */
export function versCsv(lignes) {
  const entete = COLONNES_EXPORT.map(([c]) => c)
  const corps = lignes.map(l => entete.map(c => {
    if (c === 'secteur') return cellule(l.secteur ? secteurLabel(l.secteur) : '')
    return cellule(l[c])
  }).join(','))
  return [entete.join(','), ...corps].join('\r\n')
}

/** « annuaire-energie-decideurs-2026-12-01.csv » */
export function nomFichier(f, date = new Date()) {
  const morceaux = ['annuaire']
  if (f.secteur && f.secteur !== '__inconnu__') morceaux.push(f.secteur)
  if (f.niveau) morceaux.push(f.niveau)
  if (f.groupe) morceaux.push(f.groupe)
  if (f.q?.trim()) morceaux.push(f.q.trim())
  const slug = morceaux.join('-').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60)
  return `${slug}-${date.toISOString().slice(0, 10)}.csv`
}

// ── Prompts ────────────────────────────────────────────────────────────

export const PITCH_DEFAUT =
  'La JuMP est la Junior-Entreprise de Mines Paris. Des élèves ingénieurs y réalisent, encadrés, des études '
  + 'pour les entreprises et le secteur public : études techniques et scientifiques, analyses de marché, '
  + 'stratégie, énergie et transition écologique, industrie, santé, numérique et données.'

export const MODELES_PROMPT = [
  {
    code: 'choisir',
    label: 'Choisir les plus pertinents',
    rediger: ({ pitch, objectif, nb, combien }) => `Tu es l’assistant de prospection de la JuMP.

${pitch}

Le fichier CSV joint contient ${nb} anciens élèves de Mines Paris, un par ligne.
${legendeColonnes()}

Objectif : ${objectif || 'décrocher de nouvelles études.'}

Choisis les ${combien} personnes à contacter en premier. Critères, dans l’ordre :
1. Pouvoir de décision ou d’influence sur l’achat d’une étude (poste, niveau).
2. Adéquation entre leur entreprise ou leur métier et ce que la JuMP sait faire.
3. Entreprises déjà clientes (deja_client = oui) : ce sont des contacts chauds.
4. Évite les personnes démarchées récemment (dernier_contact), sauf relance justifiée.

Réponds par un tableau : numéro | prénom nom | entreprise | pourquoi (une phrase) | angle d’approche (une phrase).
Écris chaque numéro précédé de # (par exemple #14474) : je recollerai ta réponse dans l’Oracle pour créer la campagne.`,
  },
  {
    code: 'messages',
    label: 'Rédiger les messages d’approche',
    rediger: ({ pitch, objectif, nb }) => `Tu es l’assistant de prospection de la JuMP.

${pitch}

Le fichier CSV joint contient ${nb} anciens élèves de Mines Paris, un par ligne.
${legendeColonnes()}

Objectif : ${objectif || 'obtenir un échange de 20 minutes pour présenter la JuMP.'}

Pour chaque personne, rédige un message LinkedIn de moins de 600 caractères, en français (ou en anglais si elle travaille hors de France) :
- tutoiement d’alumni à alumni si la promo est récente (depuis 2010), vouvoiement sinon ;
- cite sa promo et un élément concret de son poste ou de son entreprise ;
- une proposition claire et légère (un échange court), sans pièce jointe.

Réponds par : #numéro — prénom nom, puis le message.`,
  },
  {
    code: 'comptes',
    label: 'Repérer les entreprises à cibler',
    rediger: ({ pitch, objectif, nb }) => `Tu es l’assistant de prospection de la JuMP.

${pitch}

Le fichier CSV joint contient ${nb} anciens élèves de Mines Paris, un par ligne.
${legendeColonnes()}

Objectif : ${objectif || 'savoir sur quelles entreprises concentrer nos efforts.'}

Regroupe ces personnes par entreprise (colonne groupe). Propose les 10 entreprises les plus prometteuses pour la JuMP : pourquoi, quel type d’étude leur proposer, et qui contacter en premier chez elles (avec le #numéro).`,
  },
]

function legendeColonnes() {
  return 'Colonnes : ' + COLONNES_EXPORT
    .map(([c, sens]) => (sens ? `${c} (${sens})` : c))
    .join(', ') + '.'
}

// ── Réponse de l'IA ────────────────────────────────────────────────────

/**
 * Les numéros de fiche cités dans une réponse d'IA, dans l'ordre, sans
 * doublon. On cherche « #12345 » ; à défaut de dièses (l'IA les a perdus),
 * on prend les nombres de la liste exportée qui apparaissent dans le texte.
 */
export function numerosCites(texte, connus = null) {
  const t = String(texte ?? '')
  const vus = new Set()
  const out = []
  const ajouter = n => { if (!vus.has(n)) { vus.add(n); out.push(n) } }

  for (const m of t.matchAll(/#\s?(\d{1,7})\b/g)) ajouter(m[1])
  if (out.length === 0 && connus?.size) {
    for (const m of t.matchAll(/\b(\d{1,7})\b/g)) if (connus.has(m[1])) ajouter(m[1])
  }
  return out
}

// ── Doublons avant d'ajouter à une campagne (031) ──────────────────────

const pluriel = (n, un, plusieurs) => (n > 1 ? plusieurs : un)
const nomComplet = c => [c.prenom, c.nom?.toUpperCase()].filter(Boolean).join(' ') || 'Sans nom'
const jourCourt = d => new Date(d).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

const MOTIFS_CONFLIT = {
  approche: n => `${n} ${pluriel(n, 'approchée', 'approchées')} il y a moins de 90 jours`,
  suivi:    n => `${n} ${pluriel(n, 'suivie', 'suivies')} par un autre membre`,
  campagne: n => `${n} déjà dans une autre campagne en cours`,
  mission:  n => `${n} chez une entreprise en mission avec la JuMP`,
}

const LIBELLE_CANAL = { email: 'e-mail', linkedin: 'LinkedIn', telephone: 'téléphone', evenement: 'événement' }

/** « de Tiago », « d’Octavien », « d’un ancien membre ». */
export const deNom = nom => (/^[aeiouyhàâäéèêëîïôöûüAEIOUYHÀÂÄÉÈÊËÎÏÔÖÛÜ]/.test(nom) ? `d’${nom}` : `de ${nom}`)

/**
 * Les lignes de conflits_campagne (une par fiche et par motif), mises en
 * phrases et rangées par motif. Les missions se regroupent par entreprise :
 * « EDF — 356 fiches », pas 356 lignes.
 *   moi  l'utilisateur connecté, pour écrire « par vous ».
 */
export function resumerConflits(conflits = [], moi = null) {
  const qui = k => (k.par_id && k.par_id === moi ? 'vous' : k.par_nom ?? 'un ancien membre')
  const parMotif = new Map()
  for (const k of conflits) {
    if (!MOTIFS_CONFLIT[k.motif]) continue
    if (!parMotif.has(k.motif)) parMotif.set(k.motif, [])
    parMotif.get(k.motif).push(k)
  }

  const groupes = []
  for (const motif of Object.keys(MOTIFS_CONFLIT)) {
    const lignes = parMotif.get(motif)
    if (!lignes) continue
    const fiches = new Set(lignes.map(k => k.contact_id))
    let rendu
    if (motif === 'mission') {
      const parEntreprise = new Map()
      for (const k of lignes) {
        const cle = `${k.groupe}|${k.detail}`
        const e = parEntreprise.get(cle) ?? { k, ids: new Set() }
        e.ids.add(k.contact_id)
        parEntreprise.set(cle, e)
      }
      rendu = [...parEntreprise.entries()].map(([cle, { k, ids }]) => ({
        cle,
        nom: `${k.groupe} — ${ids.size} ${pluriel(ids.size, 'fiche', 'fiches')}`,
        detail: `mission « ${k.detail} »${k.par_nom ? `, chef de projet ${k.par_id === moi ? 'vous' : k.par_nom}` : ''}`,
      }))
    } else {
      const parFiche = new Map()
      for (const k of lignes) {
        const e = parFiche.get(k.contact_id) ?? { k, details: [] }
        if (motif === 'approche') {
          e.details.push(`par ${qui(k)} le ${jourCourt(k.quand)}${LIBELLE_CANAL[k.detail] ? ` (${LIBELLE_CANAL[k.detail]})` : ''}`)
        } else if (motif === 'suivi') {
          e.details.push(`suivie par ${qui(k)}`)
        } else {
          const nom = k.detail ? `« ${k.detail} »` : 'une campagne'
          e.details.push(k.par_id === moi ? (k.detail ? `${nom}, la vôtre` : 'une de vos campagnes') : `${nom} ${deNom(qui(k))}`)
        }
        parFiche.set(k.contact_id, e)
      }
      rendu = [...parFiche.entries()].map(([cle, { k, details }]) => ({
        cle, nom: nomComplet(k), detail: [...new Set(details)].join(' · '),
      }))
    }
    groupes.push({ motif, n: fiches.size, titre: MOTIFS_CONFLIT[motif](fiches.size), lignes: rendu })
  }

  const ids = [...new Set(conflits.filter(k => MOTIFS_CONFLIT[k.motif]).map(k => k.contact_id))]
  return { n: ids.length, ids, groupes }
}

/**
 * Les mêmes conflits, pour une seule fiche, en phrases courtes : le volet
 * d'un contact les affiche avant qu'on l'approche. Les approches faites par
 * soi-même n'y figurent pas, l'historique les montre déjà.
 */
export function phrasesConflitsContact(conflits = [], moi = null) {
  const qui = k => (k.par_id && k.par_id === moi ? 'vous' : k.par_nom ?? 'un ancien membre')
  const out = []
  for (const k of conflits) {
    if (k.motif === 'approche' && !(k.par_id && k.par_id === moi)) {
      out.push(`Approche récente par ${qui(k)} le ${jourCourt(k.quand)}${LIBELLE_CANAL[k.detail] ? ` (${LIBELLE_CANAL[k.detail]})` : ''}`)
    } else if (k.motif === 'suivi') {
      out.push(`Fiche attribuée à ${qui(k)}`)
    } else if (k.motif === 'campagne') {
      out.push(k.par_id && k.par_id === moi
        ? `Déjà dans ${k.detail ? `votre campagne « ${k.detail} »` : 'une de vos campagnes'}`
        : `Déjà dans ${k.detail ? `« ${k.detail} », campagne` : 'une campagne'} ${deNom(qui(k))}`)
    } else if (k.motif === 'mission') {
      out.push(`${k.groupe} est en mission avec la JuMP : « ${k.detail} »${k.par_nom ? `, chef de projet ${qui(k)}` : ''}`)
    }
  }
  return [...new Set(out)]
}
