import { useState } from 'react'
import { useMembers } from '../hooks/useMembers'
import { roleMeta, groupMembers } from '../../../shared/lib/roles'
import { Icon } from '../../../shared/lib/icons'
import { usePermissions } from '../../auth/hooks/usePermissions'
import { useAction } from '../../../shared/components/ToastProvider'
import { usePermissionMatrix, useMemberAdmin } from '../../admin/hooks/useAdmin'
import { Modal } from '../../notebooks/components/Popover'
import { nouveauMotDePasse, changerPromo } from '../hooks/useComptes'
import { autresTitulaires, nomCourt, normaliserPromo, promosConnues } from '../lib/comptes'
import NouveauMembre from '../components/NouveauMembre'
import MessageAcces from '../components/MessageAcces'
import '../membres.css'

function MemberAvatar({ member }) {
  const initials = `${member.prenom?.[0] ?? ''}${member.nom?.[0] ?? ''}`.toUpperCase() || '?'
  const color = roleMeta(member.role).fg
  return (
    <span className="avatar" style={{ width: 32, height: 32, background: `color-mix(in srgb, ${color} 12%, transparent)`, color, fontSize: 12.5 }}>
      {initials}
    </span>
  )
}

/** Générer un nouveau mot de passe : une confirmation, puis le message à envoyer. */
function NouveauMotDePasse({ membre, onClose }) {
  const [etat, setEtat] = useState({ envoi: false, erreur: null, mdp: null })

  async function generer() {
    setEtat({ envoi: true, erreur: null, mdp: null })
    try {
      const r = await nouveauMotDePasse(membre.id)
      setEtat({ envoi: false, erreur: null, mdp: r.password })
    } catch (err) {
      setEtat({ envoi: false, erreur: err.message, mdp: null })
    }
  }

  return (
    <Modal open onClose={etat.mdp ? () => {} : onClose} width={520} top="10vh">
      {etat.mdp ? (
        <MessageAcces membre={membre} email={membre.email} motDePasse={etat.mdp} nouveau={false} onFini={onClose} />
      ) : (
        <div style={{ padding: 22, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontSize: 17, fontWeight: 800 }}>Nouveau mot de passe pour {nomCourt(membre)}</div>
            <div style={{ fontSize: 13.5, color: 'var(--ink-3)', marginTop: 2 }}>
              L’ancien cessera aussitôt de fonctionner. Vous aurez un message à lui envoyer.
            </div>
          </div>
          {etat.erreur && <div style={{ fontSize: 13, color: 'var(--bad)' }}>{etat.erreur}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button type="button" className="btn-ghost" onClick={onClose}>Annuler</button>
            <button type="button" className="btn-ember" disabled={etat.envoi} onClick={generer}>
              {etat.envoi ? 'Génération…' : 'Générer'}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}

export default function MembersPage() {
  // Une seule page pour les membres : un annuaire interne, qui devient
  // modifiable pour qui en a le droit (rôles, comptes, mots de passe).
  const { members, loading, error, refetch } = useMembers()
  const { roles } = usePermissionMatrix()
  const { setRole } = useMemberAdmin()
  const { can } = usePermissions()
  const run = useAction()
  const modifiable = can('members.set_role')
  const peutCreer = can('members.create')
  const peutReinitialiser = can('members.reset_password')
  const [ajout, setAjout] = useState(false)
  const [reinit, setReinit] = useState(null)     // le membre visé

  function changerRole(m, role) {
    // Deux titulaires d'un même poste, c'est permis : pendant une passation,
    // l'ancien et le nouveau président ont les mêmes droits. On le dit.
    const autres = autresTitulaires(members, role, m.id)
    const avec = autres.length && role !== 'chef_de_projet' ? `, comme ${autres.map(nomCourt).join(', ')}` : ''
    return run(
      async () => { await setRole(m.id, role); await refetch() },
      { succes: `${m.prenom ?? 'Ce membre'} est désormais ${roleMeta(role).label.toLowerCase()}${avec}` },
    )
  }

  function enregistrerPromo(m, valeur) {
    const promo = normaliserPromo(valeur)
    if (promo === (m.promo ?? null)) return
    return run(async () => { await changerPromo(m.id, promo); await refetch() },
               { succes: `${m.prenom ?? 'Ce membre'} : ${promo ?? 'promo retirée'}` })
  }

  const colonnes = peutReinitialiser ? 6 : 5

  return (
    <div className="px-8 py-6">
      <header className="ph">
        <div>
          <h1 className="page-title">Membres</h1>
          <p className="ph-sub">
            {members.length} membre{members.length !== 1 ? 's' : ''}
            {modifiable && ' · un poste peut avoir deux titulaires pendant une passation'}
          </p>
        </div>
        {peutCreer && (
          <button className="btn-ember" onClick={() => setAjout(true)}>
            <Icon name="plus" size={14} /> Ajouter un membre
          </button>
        )}
      </header>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>
      ) : error ? (
        <div style={{ textAlign: 'center', padding: '48px 0', color: 'var(--bad)', fontSize: 14 }}>{error}</div>
      ) : (
        <div className="feuille">
          <table className="tbl">
            <thead>
              <tr>
                <th style={{ width: 52 }}></th>
                <th>Nom</th>
                <th style={{ width: 100 }}>Promo</th>
                <th>E-mail</th>
                <th>Rôle</th>
                {peutReinitialiser && <th style={{ width: 60 }} aria-label="Actions" />}
              </tr>
            </thead>
            <tbody>
              {groupMembers(members).flatMap(group => [
                <tr key={`g-${group.groupe}`}>
                  <td colSpan={colonnes} style={{ background: 'var(--paper-2)', color: 'var(--ink-3)', fontSize: 12, fontWeight: 700, padding: '7px 16px' }}>
                    {group.label} · {group.members.length}
                  </td>
                </tr>,
                ...group.members.map(m => {
                  const role = roleMeta(m.role)
                  return (
                    <tr key={m.id}>
                      <td><MemberAvatar member={m} /></td>
                      <td style={{ fontWeight: 700, fontSize: 13.5 }}>{m.prenom} {m.nom?.toUpperCase()}</td>
                      <td>
                        {modifiable ? (
                          <input className="field mb-promo" defaultValue={m.promo ?? ''} key={m.promo ?? ''}
                                 list="promos-membres" placeholder="—" aria-label={`Promo de ${m.prenom ?? ''} ${m.nom ?? ''}`.trim()}
                                 onBlur={e => enregistrerPromo(m, e.target.value)}
                                 onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
                        ) : m.promo
                          ? <span className="tag" style={{ color: 'var(--ink-2)' }}>{m.promo}</span>
                          : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                      </td>
                      <td style={{ fontSize: 13 }}>
                        {m.email
                          ? <a href={`mailto:${m.email}`} style={{ color: 'var(--ember)' }}>{m.email}</a>
                          : <span style={{ color: 'var(--ink-4)' }}>—</span>}
                      </td>
                      <td>
                        {modifiable ? (
                          <select
                            className="field"
                            style={{ minHeight: 32, padding: '4px 10px', fontSize: 12.5, fontWeight: 700, background: `color-mix(in srgb, ${role.fg} 12%, var(--surface))`, color: role.fg, border: 'none' }}
                            value={m.role ?? ''}
                            aria-label={`Rôle de ${m.prenom ?? ''} ${m.nom ?? ''}`.trim()}
                            onChange={e => changerRole(m, e.target.value)}
                          >
                            {roles.map(r => <option key={r.code} value={r.code}>{r.label}</option>)}
                          </select>
                        ) : (
                          <span className="tag" title={role.label} style={{ color: role.fg }}>{role.short}</span>
                        )}
                      </td>
                      {peutReinitialiser && (
                        <td>
                          {m.email && (
                            <button type="button" className="mb-icone" title="Générer un nouveau mot de passe"
                                    aria-label={`Nouveau mot de passe pour ${m.prenom ?? ''} ${m.nom ?? ''}`.trim()}
                                    onClick={() => setReinit(m)}>
                              <Icon name="key" size={15} />
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  )
                }),
              ])}
              {members.length === 0 && (
                <tr>
                  <td colSpan={colonnes} style={{ textAlign: 'center', padding: '48px 0', color: 'var(--ink-3)' }}>
                    Aucun membre trouvé.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <datalist id="promos-membres">{promosConnues(members).map(p => <option key={p} value={p} />)}</datalist>

      {ajout && (
        <NouveauMembre roles={roles} membres={members} onClose={() => setAjout(false)} onCree={refetch} />
      )}
      {reinit && <NouveauMotDePasse membre={reinit} onClose={() => setReinit(null)} />}
    </div>
  )
}
