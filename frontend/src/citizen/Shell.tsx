import { useEffect, useRef, useState } from 'react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { Icon, LiveChip } from '../components/ui'
import { useCitizen } from '../lib/citizen'
import { authMessage } from '../lib/firebase'

const NAV = [
  { to: '/', label: 'Report', icon: 'photo_camera', end: true },
  { to: '/map', label: 'Map', icon: 'map' },
  { to: '/mine', label: 'My reports', icon: 'receipt_long' },
  { to: '/ledger', label: 'Ledger', icon: 'verified_user' },
]

export function Brand({ to = '/', sub = 'Bengaluru · GBA wards' }: { to?: string; sub?: string }) {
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
        <span className="brand-sub" style={{ display: 'block' }}>{sub}</span>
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
      <button className="account-btn" onClick={() => setOpen((v) => !v)} aria-label="Account" aria-expanded={open}>
        {user?.photoURL ? (
          <img className="avatar" src={user.photoURL} alt="" referrerPolicy="no-referrer" />
        ) : (
          <span className="avatar">{user ? (user.displayName ?? user.email ?? '?').slice(0, 1).toUpperCase() : <Icon name="person" />}</span>
        )}
      </button>
      {open && (
        <div className="account-menu" role="dialog" aria-label="Account">
          {user ? (
            <>
              <div>
                <strong>{user.displayName ?? 'Signed in'}</strong>
                <div className="small muted">{user.email}</div>
              </div>
              <p className="small muted">Your reports show up under My reports on every device you sign in on.</p>
              <button onClick={() => { signOut(); setOpen(false) }}><Icon name="logout" size={18} /> Sign out</button>
            </>
          ) : (
            <>
              <strong>Sign in is optional</strong>
              <p className="small muted">You can report without an account. Sign in with Google to see your reports on every device.</p>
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
                <Icon name="login" size={18} /> Sign in with Google
              </button>
            </>
          )}
          <Link to="/staff" className="small" onClick={() => setOpen(false)}>Staff portal →</Link>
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
        <nav className="c-bar-links" aria-label="Main">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
              <Icon name={n.icon} size={18} /> {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="c-bar-right">
          <NavLink to="/how-it-works" className="icon-btn btn" title="How the AI works" aria-label="How the AI works">
            <Icon name="psychology" />
          </NavLink>
          <LiveChip hideUntilLive />
          <Account />
        </div>
      </header>
      <Outlet />
      <nav className="c-nav" aria-label="Main">
        {NAV.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            <span className="c-nav-icon"><Icon name={n.icon} /></span>
            {n.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
