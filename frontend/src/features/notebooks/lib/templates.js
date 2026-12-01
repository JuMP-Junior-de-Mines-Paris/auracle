/**
 * Modèles de pages fournis d'office.
 *
 * Chaque modèle est une fonction : la date du jour, par exemple, doit être
 * celle de la création de la page, pas celle du chargement de l'appli.
 * Les modèles enregistrés par les membres vivent en base (page_templates).
 */

const t = (text, styles = {}) => ({ type: 'text', text, styles })
const p = (...content) => ({ type: 'paragraph', content })
const h = (level, text) => ({ type: 'heading', props: { level }, content: text })
const li = (text = '') => ({ type: 'bulletListItem', content: text })
const ol = (text = '') => ({ type: 'numberedListItem', content: text })
const todo = (text = '') => ({ type: 'checkListItem', props: { checked: false }, content: text })
const tache = () => ({ type: 'task', props: { taskId: '' } })
const aide = text => p(t(text, { italic: true, textColor: 'gray' }))
// L'espace après les deux-points est hors du gras : le curseur posé en fin
// de ligne écrit alors en texte normal, au lieu d'hériter du libellé.
const champ = (label, valeur = '') => p(t(label + ' :', { bold: true }), t(' ' + valeur))

export const dateFr = (d = new Date()) =>
  d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })

const dateCourte = (d = new Date()) =>
  d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })

export const BUILTIN_TEMPLATES = [
  {
    key: 'compte-rendu',
    icon: '📝',
    title: 'Compte rendu de réunion',
    description: 'Ordre du jour, décisions et actions assignées',
    make: () => ({
      title: `Réunion du ${dateCourte()}`,
      blocks: [
        champ('Date', dateFr()),
        champ('Participants'),
        champ('Animation'),
        h(2, 'Ordre du jour'),
        ol(), ol(), ol(),
        h(2, 'Points abordés'),
        li(),
        h(2, 'Décisions'),
        li(),
        h(2, 'Actions'),
        aide('Chaque action est une vraie tâche : assignez-la, elle remonte dans « Mes tâches ». Tapez /tâche pour en ajouter.'),
        tache(),
        h(2, 'Prochaine réunion'),
        p(),
      ],
    }),
  },
  {
    key: 'passation',
    icon: '🤝',
    title: 'Passation',
    description: 'Ce que le prochain mandat doit savoir',
    make: () => ({
      title: 'Passation — ',
      blocks: [
        champ('Poste'),
        champ('De'),
        champ('À'),
        h(2, 'Le rôle en deux phrases'),
        p(),
        h(2, 'Dossiers en cours'),
        todo(),
        h(2, 'Contacts clés'),
        li(),
        h(2, 'Accès et outils'),
        aide('Où sont les documents, quels comptes transmettre — pas de mot de passe ici.'),
        li(),
        h(2, 'Calendrier de l’année'),
        li(),
        h(2, 'Pièges et conseils'),
        li(),
      ],
    }),
  },
  {
    key: 'brief-mission',
    icon: '🎯',
    title: 'Brief de mission',
    description: 'Client, besoin, livrables, équipe',
    make: () => ({
      title: 'Brief — ',
      blocks: [
        champ('Client'),
        champ('Interlocuteur'),
        champ('Chef de projet'),
        h(2, 'Contexte'),
        p(),
        h(2, 'Besoin exprimé'),
        p(),
        h(2, 'Livrables'),
        todo(),
        h(2, 'Calendrier'),
        li(),
        h(2, 'Risques et questions ouvertes'),
        li(),
        h(2, 'Prochaines étapes'),
        tache(),
      ],
    }),
  },
  {
    key: 'brainstorm',
    icon: '💡',
    title: 'Brainstorm',
    description: 'Une question, des idées, une décision',
    make: () => ({
      title: 'Brainstorm — ',
      blocks: [
        h(2, 'La question'),
        p(),
        h(2, 'Idées'),
        li(), li(), li(),
        h(2, 'À creuser'),
        todo(),
        h(2, 'Décision'),
        p(),
      ],
    }),
  },
  {
    key: 'evenement',
    icon: '📅',
    title: 'Organisation d’événement',
    description: 'Logistique, budget, communication, rétro',
    make: () => ({
      title: 'Événement — ',
      blocks: [
        champ('Date'),
        champ('Lieu'),
        champ('Budget'),
        champ('Responsable'),
        h(2, 'Objectif'),
        p(),
        h(2, 'Logistique'),
        tache(),
        h(2, 'Communication'),
        todo(),
        h(2, 'Rétro'),
        aide('À remplir après l’événement : ce qui a marché, ce qu’on change la prochaine fois.'),
        li(),
      ],
    }),
  },
]
