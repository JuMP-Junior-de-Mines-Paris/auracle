import { api } from '../../../shared/lib/api'
import { supabase } from '../../../shared/lib/supabase'
import { describeError } from '../../../shared/lib/errors'
import { normaliserPromo } from '../lib/comptes'

/**
 * Créer un compte ou renouveler un mot de passe passe par le backend : il
 * détient la clé service-role de Supabase Auth, que le navigateur ne doit
 * jamais voir. Il vérifie aussi la permission (members.create,
 * members.reset_password) avant d'agir.
 */

async function appel(chemin, body) {
  const r = await api(chemin, { method: 'POST', body })
  if (!r.ok) throw new Error(r.message)
  return r.data
}

/** { id, email, password } — le mot de passe n'est renvoyé qu'une fois. */
export const creerCompte = ({ email, prenom, nom, role, promo }) =>
  appel('/api/admin/members', {
    email: email.trim(), prenom: prenom.trim(), nom: nom.trim(), role,
    promo: normaliserPromo(promo),
  })

/** { id, password } */
export const nouveauMotDePasse = id => appel(`/api/admin/members/${id}/reset-password`)

/** La promo d'un membre (migration 033) : soi-même, ou le bureau pour les autres. */
export async function changerPromo(id, promo) {
  const { error } = await supabase.from('profiles').update({ promo: normaliserPromo(promo) }).eq('id', id)
  if (error) throw new Error(describeError(error))
}
