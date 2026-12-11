import { useEffect, useState, useMemo } from 'react'
import * as Y from 'yjs'
import { BlockNoteEditor, filterSuggestionItems, insertOrUpdateBlockForSlashMenu } from '@blocknote/core'
import { withCollaboration, blocksToYDoc } from '@blocknote/core/yjs'
import { fr } from '@blocknote/core/locales'
import { useCreateBlockNote, SuggestionMenuController, getDefaultReactSlashMenuItems } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import '@blocknote/mantine/style.css'
import './editor.css'

import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'
import { Icon } from '../../../shared/lib/icons'
import { SupabaseYProvider } from '../lib/SupabaseYProvider'
import { blocksToText, extractMentions, normalize } from '../lib/blocks'
import { colorFor, initiales, nomComplet } from '../lib/look'
import { pageLabel } from '../lib/pageTree'
import { dateFr } from '../lib/templates'
import { useLatest } from '../components/Popover'
import { useTheme } from '../../../shared/lib/theme'
import { EditorEnv } from './env'
import { schema, FRAGMENT } from './schema'
import { tachesAFocaliser } from './TaskBlock'

const dictionnaire = {
  ...fr,
  placeholders: {
    ...fr.placeholders,
    default: 'Tapez « / » pour les blocs, « @ » pour citer un membre ou une page',
  },
}

// L'appli n'a qu'un thème clair. Passer un objet de thème laisserait
// BlockNote suivre le réglage sombre du système (cases à cocher et menus
// natifs en noir) : on force « light » et les couleurs du papier sont
// posées en variables CSS dans editor.css.

// ── Fichiers : seau privé, affichés par URL signée ───────────────────────

const SCHEMA_FICHIER = 'carnets://'
const urlsSignees = new Map()

async function deposer(file, notebookId, pageId) {
  const propre = file.name
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .slice(-80)
  const chemin = `${notebookId}/${pageId}/${crypto.randomUUID()}-${propre}`
  const { error } = await supabase.storage.from('carnets').upload(chemin, file, {
    contentType: file.type || undefined,
    upsert: false,
  })
  if (error) throw new Error(describeError(error))
  return SCHEMA_FICHIER + chemin
}

async function resoudre(url) {
  if (!url?.startsWith(SCHEMA_FICHIER)) return url
  const memo = urlsSignees.get(url)
  if (memo && memo.expire > Date.now()) return memo.url
  const { data, error } = await supabase.storage.from('carnets')
    .createSignedUrl(url.slice(SCHEMA_FICHIER.length), 3600)
  if (error) throw new Error(describeError(error))
  urlsSignees.set(url, { url: data.signedUrl, expire: Date.now() + 50 * 60 * 1000 })
  return data.signedUrl
}

// ── Contenu initial d'une page (modèle, reprise des anciennes notes) ────

let editeurSansTete = null

/**
 * Prend le contenu initial de la page, s'il en reste, et le verse dans le
 * journal Yjs. Une seule ouverture l'obtient (take_page_seed verrouille la
 * ligne). Une fois pris, il ne doit plus pouvoir se perdre : il part en
 * base AVANT d'entrer dans l'éditeur, même si le composant est démonté
 * entre-temps ; et si l'écriture échoue, il est rendu à la page.
 */
async function verserContenuInitial(pageId, provider) {
  // Instance déjà abandonnée (double montage du mode strict, navigation
  // rapide) : on laisse le contenu à celle qui la remplace.
  if (provider.destroyed) return false
  const { data: blocs, error } = await supabase.rpc('take_page_seed', { p: pageId })
  if (error || !Array.isArray(blocs) || blocs.length === 0) return false
  try {
    editeurSansTete ??= BlockNoteEditor.create({ schema })
    const update = Y.encodeStateAsUpdate(blocksToYDoc(editeurSansTete, blocs, FRAGMENT))
    await provider.inject(update)
    return true
  } catch (e) {
    await supabase.from('notebook_pages').update({ seed: blocs }).eq('id', pageId)
    throw e
  }
}

function estVide(editor) {
  const doc = editor.document
  if (doc.length === 0) return true
  if (doc.length > 1) return false
  const b = doc[0]
  return b.type === 'paragraph' && (!b.content || b.content.length === 0) && (!b.children || b.children.length === 0)
}

// ── L'éditeur, une fois le document chargé ───────────────────────────────

function EditeurCollaboratif({ doc, provider, pageId, notebookId, canWrite, user, env, rappels, seme }) {
  // BlockNote et ses menus (Mantine) suivent le thème de l'appli.
  const { theme } = useTheme()
  const editor = useCreateBlockNote(
    withCollaboration({
      schema,
      dictionary: dictionnaire,
      uploadFile: canWrite ? file => deposer(file, notebookId, pageId) : undefined,
      resolveFileUrl: resoudre,
      collaboration: {
        fragment: doc.getXmlFragment(FRAGMENT),
        user: { name: user.name, color: user.color },
        provider,
        showCursorLabels: 'activity',
      },
    }),
    [doc]
  )

  const envRef = useLatest(env)

  // Le nom du membre arrive parfois après l'ouverture : l'étiquette de son
  // curseur suit, sans recréer l'éditeur.
  useEffect(() => {
    editor.getExtension?.('yCursor')?.updateUser?.({ name: user.name, color: user.color })
  }, [editor, user.name, user.color])

  // Instantané texte et mentions, pour la recherche et « où l'on me cite ».
  // Seulement sur nos propres modifications : chacun enregistre ce qu'il a
  // écrit, pas ce qu'il a reçu.
  useEffect(() => {
    if (!canWrite) return
    let minuteur = null
    let dernier = null
    let enAttente = false

    const enregistrer = async () => {
      enAttente = false
      const blocs = editor.document
      const titres = {}
      for (const [id, t] of envRef.current.tasksById) titres[id] = t.title
      const texte = blocksToText(blocs, titres)
      const mentions = extractMentions(blocs)
      const cle = texte + '\u0000' + mentions.join(',')
      if (cle === dernier) return
      dernier = cle
      await supabase.from('notebook_pages').update({ content_text: texte, mentions }).eq('id', pageId)
    }

    const off = editor.onChange(() => {
      enAttente = true
      clearTimeout(minuteur)
      minuteur = setTimeout(enregistrer, 2000)
    }, false)

    // Contenu initial tout juste versé (modèle, reprise) : la page doit être
    // trouvable par la recherche sans attendre qu'on y tape quelque chose.
    if (seme) { enAttente = true; minuteur = setTimeout(enregistrer, 500) }

    return () => {
      off?.()
      clearTimeout(minuteur)
      if (enAttente) enregistrer()
    }
  }, [editor, pageId, canWrite, envRef, seme])

  // Vide ou pas : la page propose des modèles tant qu'elle est vierge.
  useEffect(() => {
    const signaler = () => rappels.current.onEmptyChange?.(estVide(editor))
    signaler()
    return editor.onChange(signaler, true)
  }, [editor, rappels])

  // Ce que la page parente peut demander à l'éditeur.
  useEffect(() => {
    rappels.current.onReady?.({
      isEmpty: () => estVide(editor),
      getBlocks: () => editor.document,
      applyTemplate: blocs => {
        if (estVide(editor)) editor.replaceBlocks(editor.document, blocs)
        else editor.insertBlocks(blocs, editor.document[editor.document.length - 1], 'after')
      },
      focusStart: () => {
        const premier = editor.document[0]
        if (premier) editor.setTextCursorPosition(premier, 'start')
        editor.focus()
      },
    })
  }, [editor, rappels])

  const itemsSlash = async query => {
    const nos = [
      {
        title: 'Tâche',
        subtext: 'Une action assignée, qui remonte dans « Mes tâches »',
        aliases: ['tache', 'todo', 'action', 'task', 'assigner', 'faire'],
        group: 'Carnet',
        icon: <Icon name="check" size={18} />,
        onItemClick: () => {
          const b = insertOrUpdateBlockForSlashMenu(editor, { type: 'task', props: { taskId: '' } })
          if (b?.id) tachesAFocaliser.add(b.id)
        },
      },
      {
        title: 'Sous-page',
        subtext: 'Une nouvelle page rangée dans celle-ci',
        aliases: ['page', 'souspage', 'subpage', 'enfant'],
        group: 'Carnet',
        icon: <Icon name="book" size={18} />,
        onItemClick: async () => {
          const p = await rappels.current.onCreateSubpage?.()
          if (!p) return
          insertOrUpdateBlockForSlashMenu(editor, {
            type: 'paragraph',
            content: [{ type: 'pageLink', props: { pageId: p.id, label: pageLabel(p) } }],
          })
        },
      },
      {
        title: 'Date du jour',
        subtext: dateFr(),
        aliases: ['date', 'aujourdhui', 'today', 'jour'],
        group: 'Carnet',
        icon: <Icon name="calendar" size={18} />,
        onItemClick: () => editor.insertInlineContent([{ type: 'text', text: dateFr(), styles: {} }, ' ']),
      },
    ]
    return filterSuggestionItems([...nos, ...getDefaultReactSlashMenuItems(editor)], query)
  }

  const itemsArobase = async query => {
    const q = normalize(query)
    const { members, pagesById } = envRef.current
    const membres = members
      .filter(m => normalize(nomComplet(m)).includes(q))
      .slice(0, 8)
      .map(m => ({
        title: nomComplet(m),
        subtext: m.email ?? undefined,
        group: 'Membres',
        icon: (
          <span className="avatar" style={{ width: 22, height: 22, fontSize: 10, background: colorFor(m.id), color: '#fff' }}>
            {initiales(m.prenom, m.nom, m.email)}
          </span>
        ),
        onItemClick: () => editor.insertInlineContent([
          { type: 'mention', props: { userId: m.id, label: nomComplet(m) } }, ' ',
        ]),
      }))
    const pages = [...pagesById.values()]
      .filter(p => p.id !== pageId && normalize(pageLabel(p)).includes(q))
      .slice(0, 6)
      .map(p => ({
        title: pageLabel(p),
        group: 'Pages du carnet',
        icon: <span style={{ fontSize: 16 }}>{p.icon || '📄'}</span>,
        onItemClick: () => editor.insertInlineContent([
          { type: 'pageLink', props: { pageId: p.id, label: pageLabel(p) } }, ' ',
        ]),
      }))
    return [...membres, ...pages]
  }

  return (
    <EditorEnv.Provider value={env}>
      <BlockNoteView
        editor={editor}
        editable={canWrite}
        theme={theme}
        slashMenu={false}
        className="nb-editor"
      >
        <SuggestionMenuController triggerCharacter="/" getItems={itemsSlash} />
        <SuggestionMenuController triggerCharacter="@" getItems={itemsArobase} />
      </BlockNoteView>
    </EditorEnv.Provider>
  )
}

/**
 * Éditeur d'une page de carnet, collaboratif.
 *
 *   pageId, notebookId, canWrite
 *   user        { id, name, color } — curseur et présence
 *   members     les membres, pour les @mentions et les tâches
 *   pagesById   les pages du carnet, pour les liens
 *   tasks       { tasksById, loaded, create(titre), update(id, champs) }
 *   onStatus    'connecting' | 'live' | 'degraded'
 *   onSave      'saved' | 'unsaved' | 'saving' | 'error'
 *   onPresence  [{ id, name, color }]
 *   onEmptyChange(bool), onReady(api), onOpenPage(id), onCreateSubpage()
 */
export default function PageEditor(props) {
  const { pageId, notebookId, canWrite, user, members, pagesById, tasks } = props
  // Session et erreur portent la clé qui les a produites : une session
  // d'une autre page ou d'autres droits est ignorée d'office, sans avoir à
  // la remettre à zéro dans l'effet.
  const userId = user?.id
  const cle = `${pageId}|${canWrite}|${userId}`
  const [etat, setEtat] = useState({ cle: null, session: null, erreur: null })
  const session = etat.cle === cle && !etat.session?.provider.destroyed ? etat.session : null
  const erreur = etat.cle === cle ? etat.erreur : null

  // Les rappels changent à chaque rendu du parent ; l'éditeur, lui, ne doit
  // pas être recréé pour autant. Le nom et la couleur non plus : seul
  // l'identifiant du membre justifie une nouvelle connexion.
  const rappels = useLatest(props)
  const userRef = useLatest(user)

  useEffect(() => {
    let annule = false
    const doc = new Y.Doc()
    const provider = new SupabaseYProvider({ supabase, pageId, doc, canWrite, user: userRef.current })
    const offs = [
      provider.on('status', s => rappels.current.onStatus?.(s)),
      provider.on('save', s => rappels.current.onSave?.(s)),
      provider.on('presence', l => rappels.current.onPresence?.(l)),
      provider.on('task', () => rappels.current.tasks?.refetch?.()),
    ]

    const k = `${pageId}|${canWrite}|${userId}`
    provider.connect()
      .then(async () => ({ seme: canWrite ? await verserContenuInitial(pageId, provider) : false }))
      .then(({ seme }) => { if (!annule) setEtat({ cle: k, session: { doc, provider, seme }, erreur: null }) })
      .catch(e => { if (!annule) setEtat({ cle: k, session: null, erreur: describeError(e) }) })

    // Onglet caché : verser tout de suite ce qui a été tapé.
    // Retour sur l'onglet : rattraper ce qui a pu être manqué entre-temps.
    const visibilite = () => {
      if (document.visibilityState === 'hidden') provider.flush()
      else provider.refresh().catch(() => {})
    }
    document.addEventListener('visibilitychange', visibilite)

    return () => {
      annule = true
      document.removeEventListener('visibilitychange', visibilite)
      offs.forEach(off => off())
      provider.destroy()
    }
  }, [pageId, canWrite, userId, rappels, userRef])

  // Nom chargé après coup : présence et curseur suivent.
  useEffect(() => {
    if (user) session?.provider.setUser(user)
  }, [session, user])

  const membersById = useMemo(() => new Map(members.map(m => [m.id, m])), [members])

  const env = useMemo(() => ({
    canWrite,
    members,
    membersById,
    pagesById,
    tasksById: tasks.tasksById,
    tasksLoaded: tasks.loaded,
    createTask: async titre => {
      const t = await tasks.create(titre)
      session?.provider.broadcast('task', { id: t?.id })
      return t
    },
    updateTask: async (id, champs) => {
      const t = await tasks.update(id, champs)
      session?.provider.broadcast('task', { id })
      return t
    },
    openPage: id => rappels.current.onOpenPage?.(id),
  }), [canWrite, members, membersById, pagesById, tasks, session, rappels])

  if (erreur) {
    return (
      <div style={{ padding: '24px 0', color: 'var(--bad)', fontSize: 14 }}>
        Impossible de charger la page : {erreur}
      </div>
    )
  }

  if (!session) {
    return (
      <div style={{ padding: '24px 4px', color: 'var(--ink-4)', fontSize: 14, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className="spin" style={{ display: 'inline-flex' }}><Icon name="zap" size={14} /></span>
        Chargement du contenu…
      </div>
    )
  }

  return (
    <EditeurCollaboratif
      key={pageId}
      doc={session.doc}
      provider={session.provider}
      pageId={pageId}
      notebookId={notebookId}
      canWrite={canWrite}
      user={user}
      env={env}
      rappels={rappels}
      seme={session.seme}
    />
  )
}
