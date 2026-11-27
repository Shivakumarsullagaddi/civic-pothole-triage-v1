import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { User } from 'firebase/auth'
import { firebaseConfigured, firebaseSignOut, googleSignIn, watchFirebaseUser } from './firebase'

/** Optional citizen sign-in with Google. Reporting never needs it; it only syncs "My reports". */
type CitizenAuth = {
  user: User | null
  ready: boolean
  available: boolean
  signIn: () => Promise<void>
  signOut: () => Promise<void>
}

const Ctx = createContext<CitizenAuth | null>(null)

export function CitizenAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [ready, setReady] = useState(false)

  useEffect(
    () =>
      watchFirebaseUser((u) => {
        // Only Google accounts count as citizen sign-in (staff never stay signed in to Firebase).
        setUser(u && u.providerData.some((p) => p.providerId === 'google.com') ? u : null)
        setReady(true)
      }),
    [],
  )

  const signIn = useCallback(async () => {
    await googleSignIn()
  }, [])
  const signOut = useCallback(() => firebaseSignOut(), [])

  return (
    <Ctx.Provider value={{ user, ready, available: firebaseConfigured, signIn, signOut }}>{children}</Ctx.Provider>
  )
}

export function useCitizen(): CitizenAuth {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useCitizen must be used inside <CitizenAuthProvider>')
  return ctx
}
