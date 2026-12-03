/**
 * Six teintes choisies pour distinguer des personnes ou des objets
 * (avatars, pastilles), toujours la même pour une même graine. Ce sont des
 * variables du thème : elles suivent le mode sombre.
 */
export const TEINTES = ['var(--ember)', 'var(--teal)', 'var(--violet)', 'var(--warn)', 'var(--rose)', 'var(--ok)']

export function teinte(graine = '') {
  let h = 0
  for (const c of String(graine)) h = (h * 31 + c.charCodeAt(0)) >>> 0
  return TEINTES[h % TEINTES.length]
}

/** Style d'un avatar teinté : le texte de la teinte sur un fond pâle de la même. */
export const styleAvatar = graine => {
  const c = teinte(graine)
  return { color: c, background: `color-mix(in srgb, ${c} 15%, var(--surface))` }
}
