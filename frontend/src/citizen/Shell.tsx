import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Icon, LiveChip } from '../components/ui'
import { useCitizen } from '../lib/citizen'
import { LangSwitch } from '../components/LangSwitch'
import { authMessage } from '../lib/firebase'
import { t, tk } from '../lib/i18n'

const NAV = [
  { to: '/report', label: tk('Report'), icon: 'photo_camera', end: false },
  { to: '/map', label: tk('Map'), icon: 'map' },
  { to: '/mine', label: tk('My reports'), icon: 'receipt_long' },
  { to: '/ledger', label: tk('Ledger'), icon: 'verified_user' },
]

export function Brand({ to = '/', sub }: { to?: string; sub?: string }) {
  return (
    <Link to={to} className="brand" aria-label="Pothole MRV home">
      <span className="brand-mark">
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <ellipse cx="12" cy="14.5" rx="9" ry="4.5" fill="currentColor" opacity="0.4" />
          <ellipse cx="12" cy="13.5" rx="5.2" ry="2.6" fill="currentColor" />
          <path d="M12 3.5v5M9.5 6l2.5 2.5L14.5 6" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </svg>
      </span>
      <span>
        <span className="brand-name">Pothole <b>MRV</b></span>
        <span className="brand-sub">{sub ?? t('Bengaluru · GBA wards')}</span>
      </span>
    </Link>
  )
}

function Account() {
  const { user, available, ready, signIn, signOut } = useCitizen()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [open])

  if (!available || !ready) return null
  return (
    <div ref={ref}>
      <button className="account-btn" onClick={() => setOpen((v) => !v)} aria-label={t('Account')} aria-expanded={open}>
        {user?.photoURL ? (
          <img className="avatar" src={user.photoURL} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span className="avatar">{user ? (user.displayName ?? user.email ?? '?').slice(0, 1).toUpperCase() : <Icon name="person" />}</span>
        )}
      </button>
      {open && (
        <div className="account-menu" role="dialog" aria-label={t('Account')}>
          {user ? (
            <>
              <div>
                <strong>{user.displayName ?? t('Signed in')}</strong>
                <div className="small muted">{user.email}</div>
              </div>
              <p className="small muted">{t('Your reports show up under My reports on every device you sign in on.')}</p>
              <button onClick={() => { signOut(); setOpen(false) }}><Icon name="logout" size={18} /> {t('Sign out')}</button>
            </>
          ) : (
            <>
              <strong>{t('Sign in is optional')}</strong>
              <p className="small muted">{t('You can report without an account. Sign in with Google to see your reports on every device.')}</p>
              {error && <p className="small bad">{error}</p>}
              <button
                className="btn-primary"
                onClick={async () => {
                  setError(null)
                  try {
                    await signIn()
                    setOpen(false)
                  } catch (e) {
                    setError(authMessage(e))
                  }
                }}
              >
                <Icon name="login" size={18} /> {t('Sign in with Google')}
              </button>
            </>
          )}
          <Link to="/staff" className="small" onClick={() => setOpen(false)}>{t('Staff portal →')}</Link>
        </div>
      )}
    </div>
  )
}

export default function CitizenShell() {
  const { pathname } = useLocation()
  useEffect(() => {
    window.scrollTo(0, 0) // newer browsers return a Promise here; never return it from an effect
  }, [pathname])
  return (
    <div className="c-app">
      <header className="c-bar">
        <Brand />
        <nav className="c-bar-links" aria-label={t('Main')}>
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon name={n.icon} size={18} /> {t(n.label)}
            </NavLink>
          ))}
          <NavLink to="/developers" className={({ isActive }) => (isActive ? 'active' : '')}>
            <Icon name="api" size={18} /> {t('Developer API')}
          </NavLink>
        </nav>
        <div className="c-bar-right">
          <LangSwitch compact />
          <NavLink to="/how-it-works" className="icon-btn btn" title={t('How the AI works')} aria-label={t('How the AI works')}>
            <Icon name="psychology" />
          </NavLink>
          <LiveChip hideUntilLive />
          <Account />
        </div>
      </header>
      <Outlet />
      <nav className="c-nav" aria-label={t('Main')}>
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="c-nav-icon"><Icon name={n.icon} /></span>
            {t(n.label)}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
