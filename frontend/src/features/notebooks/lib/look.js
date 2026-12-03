/** Couleurs, couvertures et emojis des carnets. */

// Couleurs de curseur et d'avatar : lisibles sur le papier, distinctes.
const PALETTE = ['var(--orange)', 'var(--ember)', 'var(--ok)', 'var(--violet)', 'var(--rose)', '#0e7490', 'var(--warn)', 'var(--indigo)']

export function colorFor(id) {
  const s = String(id ?? '')
  let h = 0
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0
  return PALETTE[h % PALETTE.length]
}

export const initiales = (prenom, nom, email) =>
  ((prenom?.[0] ?? '') + (nom?.[0] ?? '')).toUpperCase() || (email?.[0] ?? '?').toUpperCase()

export const nomComplet = m => (m ? [m.prenom, m.nom].filter(Boolean).join(' ') || m.email || '' : '')

/** « à l'instant », « il y a 5 min », « hier », « 3 sept. ». */
export function ilYa(date, maintenant = Date.now()) {
  if (!date) return ''
  const t = new Date(date).getTime()
  const s = Math.round((maintenant - t) / 1000)
  if (s < 45) return 'à l’instant'
  const min = Math.round(s / 60)
  if (min < 60) return `il y a ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `il y a ${h} h`
  const j = Math.round(h / 24)
  if (j === 1) return 'hier'
  if (j < 7) return `il y a ${j} jours`
  return new Date(date).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })
}

export const COVERS = [
  { key: 'jump',   css: 'linear-gradient(120deg, #013863 0%, var(--ember) 55%, #2f6dc4 100%)' },
  { key: 'aube',   css: 'linear-gradient(120deg, #f6d365 0%, #fda085 100%)' },
  { key: 'lagon',  css: 'linear-gradient(120deg, #84fab0 0%, #8fd3f4 100%)' },
  { key: 'lavande', css: 'linear-gradient(120deg, #a18cd1 0%, #fbc2eb 100%)' },
  { key: 'sable',  css: 'linear-gradient(120deg, var(--paper-2) 0%, #e8d8b9 100%)' },
  { key: 'nuit',   css: 'linear-gradient(120deg, #0f2027 0%, #203a43 50%, #2c5364 100%)' },
  { key: 'braise', css: 'linear-gradient(120deg, var(--bad) 0%, #f08c00 100%)' },
  { key: 'foret',  css: 'linear-gradient(120deg, #134e5e 0%, #71b280 100%)' },
]

export const coverCss = key => COVERS.find(c => c.key === key)?.css ?? null

export const EMOJIS = [
  '📄', '📝', '📓', '📒', '📚', '🗒️', '📌', '📎', '🗂️', '📁',
  '🎯', '💡', '🚀', '✅', '📅', '⏰', '📈', '📊', '💰', '🧾',
  '🤝', '👥', '🗣️', '💬', '📣', '✉️', '☎️', '🏢', '🏭', '🏗️',
  '⚙️', '🔧', '🧪', '🔬', '🖥️', '🧠', '🎓', '🏆', '⭐', '🔥',
  '❤️', '🌱', '🌍', '🔒', '🔑', '⚠️', '❓', '🎉', '☕', '🍕',
]
