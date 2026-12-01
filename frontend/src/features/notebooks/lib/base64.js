/**
 * Uint8Array <-> base64, sans dépendance.
 *
 * Les mises à jour Yjs sont binaires ; PostgREST et Realtime parlent JSON.
 * Le base64 coûte un tiers de volume en plus, mais c'est le seul format
 * qui traverse les deux sans conversion côté serveur.
 */
const TRANCHE = 0x8000   // String.fromCharCode plafonne le nombre d'arguments

export function toBase64(bytes) {
  let s = ''
  for (let i = 0; i < bytes.length; i += TRANCHE) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + TRANCHE))
  }
  return btoa(s)
}

export function fromBase64(b64) {
  const s = atob(b64)
  const out = new Uint8Array(s.length)
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
  return out
}
