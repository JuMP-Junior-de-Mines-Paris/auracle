import { NavLink, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { Icon } from '../../shared/lib/icons'
import { roleMeta } from '../../shared/lib/roles'
import { useAuth } from '../../features/auth/hooks/useAuth'
import { usePermissions } from '../../features/auth/hooks/usePermissions'
import { PREFERENCES, useTheme } from '../../shared/lib/theme'

const THEMES = {
  system: { icon: 'monitor', label: 'Thème du système' },
  light:  { icon: 'sun',     label: 'Thème clair' },
  dark:   { icon: 'moon',    label: 'Thème sombre' },
}

// Trois sections, une icône par entrée, la page active en pastille.
//
// Pilotage : ce qui touche aux missions se suit (missions, conventions,
// archives), puis les outils de l'équipe.
// Prospection : trois entrées au lieu de cinq — les segments sont les
// filtres enregistrés de l'annuaire, les relances un onglet des campagnes.
const NAV_SECTIONS = [
  {
    title: 'Pilotage',
    items: [
      { to: '/dashboard', icon: 'home',      label: 'Accueil' },
      { to: '/taches',    icon: 'check',     label: 'Tâches' },
      { to: '/missions',    icon: 'briefcase', label: 'Missions' },
      { to: '/conventions', icon: 'edit',      label: 'Conventions' },
      { to: '/archives',    icon: 'inbox',     label: 'Archives' },
      { to: '/carnets',     icon: 'book',      label: 'Carnets' },
      { to: '/services',    icon: 'key',       label: 'Services' },
    ],
  },
  {
    title: 'Prospection',
    items: [
      { to: '/annuaire',             icon: 'users',    label: 'Annuaire' },
      { to: '/annuaire/listes',      icon: 'bookmark', label: 'Campagnes' },
      { to: '/annuaire/progression', icon: 'trending', label: 'Progression' },
    ],
  },
  {
    title: 'Réglages',
    items: [
      { to: '/membres',  icon: 'user',     label: 'Membres' },
      { to: '/settings', icon: 'settings', label: 'Mon profil' },
      { to: '/admin',    icon: 'lock',     label: 'Administration', perm: ['members.set_role', 'permissions.manage', 'audit.read'] },
    ],
  },
]

export default function Sidebar() {
  const [narrow, setNarrow] = useState(false)
  const { user, role, profil, logout } = useAuth()
  const { can } = usePermissions()
  const navigate = useNavigate()
  const { preference, changer } = useTheme()
  const suivant = PREFERENCES[(PREFERENCES.indexOf(preference) + 1) % PREFERENCES.length]
  const nom = [profil?.prenom, profil?.nom].filter(Boolean).join(' ') || user?.email
  const initiales = (profil?.prenom || profil?.nom
    ? `${profil?.prenom?.[0] ?? ''}${profil?.nom?.[0] ?? ''}`
    : (user?.email?.[0] ?? '?')).toUpperCase()

  async function handleLogout() {
    await logout()
    navigate('/login')
  }

  return (
    <>
      {/* Bureau */}
      <aside
        className={`sb hidden md:flex flex-col h-screen sticky top-0 flex-shrink-0 ${narrow ? 'sb-narrow' : ''}`}
        style={{ width: narrow ? 68 : 240, transition: 'width .2s ease' }}
      >
        <div className="sb-brand" onClick={() => setNarrow(v => !v)} title={narrow ? 'Agrandir le menu' : 'Réduire le menu'}>
          <img src="/jump-logo.png" alt="JuMP" />
          <div className="sb-label">
            <b>Oracle</b>
            <span>JuMP · Mines Paris</span>
          </div>
        </div>

        <nav className="flex-1 overflow-auto" style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '2px 12px 8px' }}>
          {NAV_SECTIONS.map(section => (
            <div key={section.title} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <div className="sb-section-title">{section.title}</div>
              {section.items.filter(item => can(item.perm)).map(item => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/annuaire'}
                  title={narrow ? item.label : undefined}
                  className={({ isActive }) => `sb-item ${isActive ? 'active' : ''}`}
                >
                  <Icon name={item.icon} size={17} />
                  <span className="sb-label flex-1">{item.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="sb-pied">
          <span className="avatar" title={nom}>{initiales}</span>
          <div className="sb-footer-text flex-1 min-w-0">
            <b title={user?.email}>{nom}</b>
            <span>{roleMeta(role).short}</span>
          </div>
          <button onClick={() => changer(suivant)}
                  title={`${THEMES[preference].label} — passer au ${THEMES[suivant].label.toLowerCase()}`}
                  aria-label={`${THEMES[preference].label}. Passer au ${THEMES[suivant].label.toLowerCase()}`}>
            <Icon name={THEMES[preference].icon} size={14} />
          </button>
          <button className="sb-footer-text" onClick={handleLogout} title="Déconnexion" aria-label="Déconnexion">
            <Icon name="logout" size={14} />
          </button>
        </div>
      </aside>

      {/* Mobile */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 flex" style={{ background: 'var(--side)', borderTop: '1px solid var(--side-line)' }}>
        {NAV_SECTIONS.flatMap(s => s.items).slice(0, 4).map(item => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/annuaire'}
            className="flex-1 flex flex-col items-center py-2 gap-1"
            style={({ isActive }) => ({ color: isActive ? 'var(--ember)' : 'var(--side-ink-2)', textDecoration: 'none' })}
          >
            <Icon name={item.icon} size={18} />
            <span style={{ fontSize: 10 }}>{item.label}</span>
          </NavLink>
        ))}
        <button
          className="flex-1 flex flex-col items-center py-2 gap-1"
          style={{ color: 'var(--side-ink-2)', fontSize: 10, background: 'transparent', border: 'none', cursor: 'pointer' }}
          onClick={handleLogout}
        >
          <Icon name="logout" size={18} />
          <span>Déco.</span>
        </button>
      </nav>
    </>
  )
}
