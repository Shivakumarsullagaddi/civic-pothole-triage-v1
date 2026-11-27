import { useCallback, useEffect, useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { staff } from '../api/client'
import { Brand } from '../citizen/Shell'
import { SpoofSwitch } from '../components/SpoofSwitch'
import { Icon, LiveChip, Toast, useToast } from '../components/ui'
import { useStaff } from '../lib/auth'
import { useLive } from '../lib/live'

export default function StaffShell() {
  const { user, signOut } = useStaff()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  const [toast, notify] = useToast()
  const [counts, setCounts] = useState<{ overdue: number; appeals: number }>({ overdue: 0, appeals: 0 })

  const loadCounts = useCallback(() => {
    if (!user) return
    Promise.all([staff.issues(), staff.appeals()])
      .then(([i, a]) => setCounts({ overdue: i.filter((x) => x.overdue).length, appeals: a.filter((x) => x.appeal.status === 'pending').length }))
      .catch(() => {})
  }, [user])
  useEffect(loadCounts, [loadCounts])
  useLive(loadCounts)
  useEffect(() => setOpen(false), [pathname])

  if (!user) return <Outlet />
  const isAdmin = user.role === 'admin'

  return (
    <div className="s-app">
      <aside className={`s-side${open ? ' open' : ''}`} aria-label="Staff navigation">
        <Brand to="/staff" sub="Staff portal" />
        <nav className="s-nav">
          <NavLink to="/staff" end><Icon name="inbox" />Work queue{counts.overdue > 0 && <span className="badge" title="Overdue">{counts.overdue}</span>}</NavLink>
          <NavLink to="/staff/reports"><Icon name="photo_library" />Reports</NavLink>
          <NavLink to="/staff/appeals"><Icon name="gavel" />Appeals{counts.appeals > 0 && <span className="badge">{counts.appeals}</span>}</NavLink>
          <div className="s-nav-label">Accountability</div>
          <NavLink to="/staff/system"><Icon name="monitor_heart" />System &amp; versions</NavLink>
          {isAdmin && <NavLink to="/staff/accounts"><Icon name="manage_accounts" />Staff accounts</NavLink>}
          <Link to="/ledger" target="_blank"><Icon name="open_in_new" />Public ledger</Link>
          <Link to="/" target="_blank"><Icon name="smartphone" />Citizen app</Link>
        </nav>
        <div className="s-spoof">
          <SpoofSwitch canChange={isAdmin} notify={notify} />
        </div>
        <div className="s-user">
          <div className="s-user-row">
            <span className={`s-user-avatar${user.is_demo ? ' demo' : ''}`}>{user.name.slice(0, 1).toUpperCase()}</span>
            <div style={{ minWidth: 0 }}>
              <div className="s-user-name">{user.name}</div>
              <div className="s-user-role">{user.role}{user.authority_name ? ` · ${user.authority_name}` : ''}</div>
            </div>
            {user.is_demo && <span className="pill pill-demo" style={{ marginLeft: 'auto' }}>DEMO</span>}
          </div>
          <button className="btn-sm" onClick={async () => { await signOut(); navigate('/staff/login') }}>
            <Icon name="logout" size={18} /> Sign out
          </button>
        </div>
      </aside>
      <div className="s-main">
        <div className="s-top">
          <button className="icon-btn" onClick={() => setOpen((v) => !v)} aria-label="Menu"><Icon name="menu" /></button>
          <Brand to="/staff" sub="Staff portal" />
          <span style={{ marginLeft: 'auto' }} className="row"><SpoofSwitch canChange={isAdmin} notify={notify} compact /><LiveChip /></span>
        </div>
        {user.is_demo && (
          <div className="demo-banner">
            <Icon name="science" size={18} />
            <span>Demo account <strong>{user.name}</strong>: actions change the local demo data only.</span>
          </div>
        )}
        <Outlet />
      </div>
      <Toast toast={toast} />
    </div>
  )
}
