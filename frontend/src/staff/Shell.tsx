import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { staff, type User as StaffUser } from '../api/client'
import { Brand } from '../citizen/Shell'
import { SpoofSwitch, useAntispoof } from '../components/SpoofSwitch'
import { Icon, LiveChip, Toast, useToast } from '../components/ui'
import { useStaff } from '../lib/auth'
import { useLive } from '../lib/live'

type Notify = (msg: string, tone?: 'good' | 'bad') => void

/*
 * Adaptive navigation (Material 3 window size classes):
 *   phone  (< 600 px)      bottom navigation bar: Queue, Reports, Appeals, More
 *   tablet (600-1099 px)   navigation rail with the same four destinations
 *   desktop (>= 1100 px)   full sidebar
 * "More" opens a sheet with the accountability pages, the fake-photo switch and the account.
 */

type Counts = { overdue: number; appeals: number }

function UserCard({ user, onSignOut }: { user: StaffUser; onSignOut: () => void }) {
  return (
    <div className="s-user">
      <div className="s-user-row">
        <span className={`s-user-avatar${user.is_demo ? ' demo' : ''}`}>{user.name.slice(0, 1).toUpperCase()}</span>
        <div style={{ minWidth: 0 }}>
          <div className="s-user-name">{user.name}</div>
          <div className="s-user-role">{user.role}{user.authority_name ? ` · ${user.authority_name}` : ''}</div>
        </div>
        {user.is_demo && <span className="pill pill-demo" style={{ marginLeft: 'auto' }}>DEMO</span>}
      </div>
      <button className="btn-sm" onClick={onSignOut}><Icon name="logout" size={18} /> Sign out</button>
    </div>
  )
}

function SecondaryLinks({ isAdmin }: { isAdmin: boolean }) {
  return (
    <>
      <NavLink to="/staff/system"><Icon name="monitor_heart" />System &amp; versions</NavLink>
      {isAdmin && <NavLink to="/staff/accounts"><Icon name="manage_accounts" />Staff accounts</NavLink>}
      <Link to="/ledger" target="_blank"><Icon name="open_in_new" />Public ledger</Link>
      <Link to="/" target="_blank"><Icon name="smartphone" />Citizen app</Link>
    </>
  )
}

function MoreSheet({ user, isAdmin, notify, onSignOut, onClose }: {
  user: StaffUser; isAdmin: boolean; notify: Notify; onSignOut: () => void; onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return createPortal(
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <div className="s-more" role="dialog" aria-label="More">
        <div className="sheet-grip" aria-hidden="true" />
        <div className="spread">
          <strong>More</strong>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <nav className="s-nav" onClick={onClose}><SecondaryLinks isAdmin={isAdmin} /></nav>
        <div className="s-spoof"><SpoofSwitch canChange={isAdmin} notify={notify} /></div>
        <UserCard user={user} onSignOut={onSignOut} />
      </div>
    </>,
    document.body,
  )
}

export default function StaffShell() {
  const { user, signOut } = useStaff()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [more, setMore] = useState(false)
  const [toast, notify] = useToast()
  const [counts, setCounts] = useState<Counts>({ overdue: 0, appeals: 0 })
  const [spoof] = useAntispoof()

  const loadCounts = useCallback(() => {
    if (!user) return
    Promise.all([staff.issues(), staff.appeals()])
      .then(([i, a]) => setCounts({ overdue: i.filter((x) => x.overdue).length, appeals: a.filter((x) => x.appeal.status === 'pending').length }))
      .catch(() => {})
  }, [user])
  useEffect(loadCounts, [loadCounts])
  useLive(loadCounts)
  useEffect(() => setMore(false), [pathname])
  const closeMore = useCallback(() => setMore(false), [])

  if (!user) return <Outlet />
  const isAdmin = user.role === 'admin'
  // Leave the current page first, so the sign-in page does not remember it for the next person.
  const onSignOut = async () => { navigate('/staff/login', { replace: true }); await signOut() }
  const primary = [
    { to: '/staff', end: true, icon: 'inbox', label: 'Queue', long: 'Work queue', badge: counts.overdue, title: 'Overdue' },
    { to: '/staff/reports', end: false, icon: 'photo_library', label: 'Reports', long: 'Reports', badge: 0, title: '' },
    { to: '/staff/appeals', end: false, icon: 'gavel', label: 'Appeals', long: 'Appeals', badge: counts.appeals, title: 'Waiting for a decision' },
  ]
  const inMore = pathname.startsWith('/staff/system') || pathname.startsWith('/staff/accounts')

  return (
    <div className="s-app">
      {/* Desktop sidebar */}
      <aside className="s-side" aria-label="Staff navigation">
        <Brand to="/staff" sub="Staff portal" />
        <nav className="s-nav">
          {primary.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end}>
              <Icon name={n.icon} />{n.long}{n.badge > 0 && <span className="badge" title={n.title}>{n.badge}</span>}
            </NavLink>
          ))}
          <div className="s-nav-label">Accountability</div>
          <SecondaryLinks isAdmin={isAdmin} />
        </nav>
        <div className="s-spoof"><SpoofSwitch canChange={isAdmin} notify={notify} /></div>
        <UserCard user={user} onSignOut={onSignOut} />
      </aside>

      {/* Phone bottom bar / tablet rail */}
      <nav className="s-bar" aria-label="Staff navigation">
        {primary.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end}>
            <span className="s-bar-icon"><Icon name={n.icon} />{n.badge > 0 && <span className="s-bar-badge" title={n.title}>{n.badge > 99 ? '99+' : n.badge}</span>}</span>
            {n.label}
          </NavLink>
        ))}
        <button type="button" className={inMore || more ? 'active' : ''} onClick={() => setMore(true)} aria-haspopup="dialog" aria-expanded={more}>
          <span className="s-bar-icon"><Icon name="menu" /></span>
          More
        </button>
      </nav>

      <div className="s-main">
        <div className="s-top">
          <Brand to="/staff" sub="Staff portal" />
          <span style={{ marginLeft: 'auto' }} className="row"><span className="s-top-spoof"><SpoofSwitch canChange={isAdmin} notify={notify} compact /></span><LiveChip /></span>
        </div>
        {spoof && !spoof.enabled && (
          <div className="spoof-off-strip" role="status">
            <Icon name="gpp_bad" size={18} fill /><span>Fake-photo check is OFF: photos of screens are not being caught.</span>
          </div>
        )}
        {user.is_demo && (
          <div className="demo-banner">
            <Icon name="science" size={18} />
            <span><strong>Demo {user.role}</strong><span className="demo-long">: a shared demo account. Changes affect only demo data.</span></span>
          </div>
        )}
        <Outlet />
      </div>
      {more && <MoreSheet user={user} isAdmin={isAdmin} notify={notify} onSignOut={onSignOut} onClose={closeMore} />}
      <Toast toast={toast} />
    </div>
  )
}
