import { Link, useNavigate } from 'react-router-dom'
import { Icon } from '../../../shared/lib/icons'
import { useAuth } from '../../auth/hooks/useAuth'
import { useDashboard } from '../hooks/useDashboard'
import { StatusBadge } from '../../missions/pages/MissionsPage'
import MaPassation from '../../services/components/MaPassation'
import MesEtapes from '../../missions/components/MesEtapes'
import '../accueil.css'

const fr = n => Number(n ?? 0).toLocaleString('fr-FR')
const jourCourt = d => new Date(`${d}T00:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })

/** Une carte de l'accueil : un titre, un compte, des lignes — ou une phrase courte. */
function Carte({ titre, icone, couleur, compte, alerte, lien, vide, children }) {
  return (
    <section className="card acc-carte">
      <div className="titre-section">
        <span>
          <span className="ico-rond petit" style={{ color: couleur }}><Icon name={icone} size={14} /></span>
          {titre}
          {compte > 0 && <span className="num" style={alerte ? { background: 'var(--tint-bad)', color: 'var(--bad)' } : undefined}>{compte}</span>}
        </span>
        {lien && <Link to={lien}>Tout voir</Link>}
      </div>
      {children || (
        <div className="acc-vide">
          {vide}
        </div>
      )}
    </section>
  )
}

function Ligne({ titre, detail, date, alerte, onClick, droite }) {
  return (
    <button type="button" className="acc-ligne" onClick={onClick}>
      <span style={{ minWidth: 0 }}>
        <span className="acc-ligne-titre">{titre}</span>
        {detail && <span className="acc-ligne-detail">{detail}</span>}
      </span>
      {droite ?? (date && (
        <span className="acc-date" style={alerte ? { color: 'var(--bad)', fontWeight: 700 } : undefined}>{jourCourt(date)}</span>
      ))}
    </button>
  )
}

/** Premier écran d'un membre qui n'a encore rien à faire. */
function Demarrer({ equipe }) {
  const etapes = [
    { to: '/annuaire', icone: 'filter', titre: 'Filtrer l’annuaire',
      texte: `${fr(equipe?.contacts_total)} fiches. Un secteur, un niveau, une promo ; ou laissez votre IA choisir sur un export.` },
    { to: '/annuaire/listes', icone: 'bookmark', titre: 'En faire une campagne',
      texte: 'Versez les résultats dans une campagne et suivez chaque contact jusqu’à la réponse.' },
    { to: '/annuaire', icone: 'send', titre: 'Démarcher et le noter',
      texte: 'Notez chaque prise de contact : le statut suit, et personne ne relance deux fois la même personne.' },
  ]
  return (
    <section style={{ marginBottom: 24 }}>
      <div className="titre-section"><span>Par où commencer</span></div>
      <div className="acc-grille">
        {etapes.map((e, i) => (
          <Link key={e.titre} to={e.to} className="card acc-pas">
            <span className="acc-pas-ico"><Icon name={e.icone} size={16} /></span>
            <span className="acc-pas-titre">{i + 1}. {e.titre}</span>
            <span className="acc-pas-texte">{e.texte}</span>
          </Link>
        ))}
      </div>
    </section>
  )
}

export default function DashboardPage() {
  const { user, profil } = useAuth()
  const { moi, equipe, enRetard, premierJour, loading, error } = useDashboard()
  const navigate = useNavigate()
  const today = new Date().toISOString().split('T')[0]

  if (loading) return <div className="px-8 py-6" style={{ color: 'var(--ink-3)', fontSize: 14 }}>Chargement…</div>

  const rien = moi.relances.length === 0 && moi.taches.length === 0 && moi.missions.length === 0
  const salut = new Date().getHours() < 18 ? 'Bonjour' : 'Bonsoir'
  // Le prénom du profil ; à défaut, « leah.toledano@… » → « Leah ».
  const brut = user?.email?.split('@')[0]?.split('.')[0] ?? ''
  const prenom = profil?.prenom || (brut ? brut[0].toUpperCase() + brut.slice(1) : '')
  const retards = enRetard.relances + enRetard.taches
  const jourBrut = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  const jour = jourBrut[0].toUpperCase() + jourBrut.slice(1)   // « Jeudi 3 décembre »

  const touches = equipe?.contacts_touches ?? 0
  const total = equipe?.contacts_total ?? 0

  return (
    <div className="acc">
      <header className="acc-hero">
        <div>
          <div className="acc-hero-date">{jour}</div>
          <h1 className="page-title">{salut}{prenom ? `, ${prenom}` : ''}</h1>
          <p className="acc-hero-sub">
            {retards > 0
              ? <><b>{retards} en retard</b> — commencez par là.</>
              : rien ? 'Rien ne vous attend aujourd’hui.' : 'Voici ce qui vous attend.'}
          </p>
        </div>
        <div className="acc-hero-actions">
          <Link to="/annuaire" className="acc-hero-btn">Ouvrir l’annuaire</Link>
          <Link to="/annuaire/listes" className="acc-hero-btn clair">Mes campagnes</Link>
        </div>
      </header>

      {error && <div style={{ color: 'var(--bad)', fontSize: 13.5, marginBottom: 14 }}>{error}</div>}

      {premierJour && rien && <Demarrer equipe={equipe} />}

      <MaPassation />
      <MesEtapes />

      {/* Ce qui m'attend, avant ce que fait l'équipe. */}
      <div className="acc-grille" style={{ marginBottom: 28 }}>
        <Carte titre="Relances" icone="bell" couleur="var(--warn)" compte={moi.relances.length} alerte={enRetard.relances > 0}
               lien="/annuaire/listes?onglet=relances" vide="Aucune relance due.">
          {moi.relances.length > 0 && moi.relances.map(r => (
            <Ligne key={r.id} titre={`${r.prenom} ${r.nom?.toUpperCase() ?? ''}`}
                   detail={r.entreprise_actuelle} date={r.next_action_at}
                   alerte={r.next_action_at < today}
                   onClick={() => navigate('/annuaire/listes?onglet=relances')} />
          ))}
        </Carte>

        <Carte titre="Tâches" icone="check" couleur="var(--ok)" compte={moi.taches.length} alerte={enRetard.taches > 0}
               lien="/taches" vide="Rien à faire.">
          {moi.taches.length > 0 && moi.taches.map(t => (
            <Ligne key={t.id} titre={t.title}
                   detail={t.mission?.title ?? t.notebook?.title}
                   date={t.due_date} alerte={t.due_date && t.due_date < today}
                   onClick={() => navigate('/taches')} />
          ))}
        </Carte>

        <Carte titre="Mes missions" icone="briefcase" couleur="var(--violet)" compte={moi.missions.length} lien="/missions"
               vide="Aucune mission à votre nom.">
          {moi.missions.length > 0 && moi.missions.map(m => (
            <Ligne key={m.id} titre={m.title} onClick={() => navigate(`/missions/${m.id}`)}
                   droite={<StatusBadge status={m.status} />} />
          ))}
        </Carte>
      </div>

      {/* Là où en est l'équipe — après soi, jamais à la place. */}
      {equipe && (
        <section>
          <div className="titre-section">
            <span>Prospection de l’équipe</span>
            <Link to="/annuaire/progression">Progression</Link>
          </div>
          <div className="acc-kpis">
            <div className="card acc-kpi">
              <span className="ico-rond" style={{ color: 'var(--ember)' }}><Icon name="users" size={16} /></span>
              <span className="acc-legende">Contacts démarchés</span>
              <span className="acc-chiffre num">{fr(touches)}</span>
              <div className="bar" aria-hidden="true" style={{ marginTop: 10 }}>
                <i style={{ width: `${Math.max(touches > 0 ? 1 : 0, (touches / Math.max(1, total)) * 100)}%`, background: 'var(--ember)' }} />
              </div>
              <span className="acc-note">sur {fr(total)} fiches</span>
            </div>
            <div className="card acc-kpi">
              <span className="ico-rond" style={{ color: 'var(--violet)' }}><Icon name="send" size={16} /></span>
              <span className="acc-legende">Démarches sur 30 jours</span>
              <span className="acc-chiffre num">{fr(equipe.demarches_30j)}</span>
              <span className="acc-note">
                {fr(equipe.membres_actifs_30j)} membre{(equipe.membres_actifs_30j ?? 0) !== 1 ? 's' : ''} actif{(equipe.membres_actifs_30j ?? 0) !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="card acc-kpi">
              <span className="ico-rond" style={{ color: 'var(--warn)' }}><Icon name="inbox" size={16} /></span>
              <span className="acc-legende">En discussion</span>
              <span className="acc-chiffre num">{fr(equipe.en_discussion)}</span>
              {(equipe.relances_en_retard ?? 0) > 0 && (
                <span className="acc-note" style={{ color: 'var(--bad)' }}>
                  {equipe.relances_en_retard} relance{equipe.relances_en_retard > 1 ? 's' : ''} en retard
                </span>
              )}
            </div>
            <div className="card acc-kpi">
              <span className="ico-rond" style={{ color: 'var(--ok)' }}><Icon name="check" size={16} /></span>
              <span className="acc-legende">Convertis</span>
              <span className="acc-chiffre num" style={{ color: (equipe.convertis ?? 0) > 0 ? 'var(--ok)' : undefined }}>{fr(equipe.convertis)}</span>
            </div>
          </div>
        </section>
      )}
    </div>
  )
}
