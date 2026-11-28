import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { auth, type AuthConfig, type User } from '../api/client'
import { firebaseSignOut, staffPasswordSignIn } from './firebase'

/**
 * Staff session. Staff sign in with Firebase (email + password); the backend checks the Firebase
 * ID token once and sets its own httpOnly session cookie. Roles come from our database.
 * Demo accounts ("Demo admin" / "Demo officer") exist only when the server enables them.
 */
type StaffAuth = {
  user: User | null
  loading: boolean
  config: AuthConfig | null
  signIn: (email: string, password: string) => Promise<User>
  demo: (role: 'admin' | 'officer') => Promise<User>
  signOut: () => Promise<void>
}

const Ctx = createContext<StaffAuth | null>(null)

export function StaffAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [config, setConfig] = useState<AuthConfig | null>(null)

  useEffect(() => {
    auth.me().then(setUser).catch(() => setUser(null)).finally(() => setLoading(false))
    auth.config().then(setConfig).catch(() => setConfig({ firebase: false, demo_login: false }))
  }, [])

  const signIn = useCallback(async (email: string, password: string) => {
    const token = await staffPasswordSignIn(email.trim(), password)
    try {
      const u = await auth.firebase(token)
      setUser(u)
      return u
    } finally {
      // The server session is what counts from here; drop the Firebase session in the browser.
      await firebaseSignOut().catch(() => {})
    }
  }, [])

  const demo = useCallback(async (role: 'admin' | 'officer') => {
    const u = await auth.demo(role)
    setUser(u)
    return u
  }, [])

  const signOut = useCallback(async () => {
    await auth.logout()
    setUser(null)
  }, [])

  return <Ctx.Provider value={{ user, loading, config, signIn, demo, signOut }}>{children}</Ctx.Provider>
}

export function useStaff(): StaffAuth {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useStaff must be used inside <StaffAuthProvider>')
  return ctx
}

/** Children only for signed-in staff (optionally admins only); otherwise the sign-in page. */
export function RequireStaff({ admin = false, children }: { admin?: boolean; children: ReactNode }) {
  const { user, loading } = useStaff()
  const location = useLocation()
  if (loading) return <div className="staff-page"><div className="skeleton" style={{ height: 240 }} /></div>
  if (!user) return <Navigate to={`/staff/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace />
  if (admin && user.role !== 'admin') {
    return (
      <div className="staff-page">
        <div className="card callout warn">
          <h3>Admins only</h3>
          <p className="muted">You are signed in as an officer ({user.name}). Ask an admin for access.</p>
        </div>
      </div>
    )
  }
  return <>{children}</>
}
