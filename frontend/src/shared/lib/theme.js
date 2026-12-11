import { useSyncExternalStore } from 'react'

/**
 * Thème clair, sombre, ou celui du système.
 *
 * La préférence est un confort de l'appareil (localStorage), pas un réglage
 * du compte. Elle est appliquée avant le premier rendu par un script de
 * index.html — sans quoi la page clignoterait en blanc — puis tenue ici :
 * l'attribut data-theme de <html> porte toujours le thème effectif
 * ('light' | 'dark'), et toutes les couleurs en découlent (index.css).
 */

const CLE = 'oracle:theme'
export const PREFERENCES = ['system', 'light', 'dark']

const sombreSysteme = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches

function lire() {
  try {
    const p = localStorage.getItem(CLE)
    return PREFERENCES.includes(p) ? p : 'system'
  } catch {
    return 'system'
  }
}

export const themeEffectif = pref => (pref === 'dark' || (pref === 'system' && sombreSysteme()) ? 'dark' : 'light')

let preference = lire()
const abonnes = new Set()

function appliquer() {
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = themeEffectif(preference)
  abonnes.forEach(f => f())
}

if (typeof window !== 'undefined') {
  // « Système » suit le système, même pendant la session.
  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => {
    if (preference === 'system') appliquer()
  })
}

export function changerTheme(pref) {
  preference = PREFERENCES.includes(pref) ? pref : 'system'
  try { localStorage.setItem(CLE, preference) } catch { /* navigation privée */ }
  appliquer()
}

const abonner = f => { abonnes.add(f); return () => abonnes.delete(f) }
const instantane = () => `${preference}|${themeEffectif(preference)}`

/** { preference: 'system' | 'light' | 'dark', theme: 'light' | 'dark', changer } */
export function useTheme() {
  const [pref, theme] = useSyncExternalStore(abonner, instantane, () => 'system|light').split('|')
  return { preference: pref, theme, changer: changerTheme }
}
