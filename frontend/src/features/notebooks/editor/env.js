import { createContext, useContext } from 'react'

/**
 * Ce que les blocs personnalisés (tâche, mention, lien de page) doivent
 * savoir du monde extérieur à l'éditeur : membres, pages, tâches, droits.
 * Ils sont rendus par BlockNote, loin dans l'arbre : un contexte évite de
 * faire transiter tout cela par les props du document.
 */
export const EditorEnv = createContext({
  canWrite: false,
  membersById: new Map(),
  pagesById: new Map(),
  tasksById: new Map(),
  tasksLoaded: false,
  members: [],
  createTask: async () => null,
  updateTask: async () => null,
  openPage: () => {},
})

export const useEditorEnv = () => useContext(EditorEnv)
