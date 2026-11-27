import { initializeApp, type FirebaseApp } from 'firebase/app'
import {
  GoogleAuthProvider,
  getAuth,
  onIdTokenChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth'

// Firebase web config: public by design (it ships in the site). Values come from .env.local.
const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
}

export const firebaseConfigured = Boolean(config.apiKey && config.projectId)

let app: FirebaseApp | null = null
let auth: Auth | null = null

function fbAuth(): Auth {
  if (!firebaseConfigured) throw new Error('Firebase is not configured (frontend/.env.local)')
  app ??= initializeApp(config)
  auth ??= getAuth(app)
  return auth
}

/** Plain-language text for Firebase auth error codes. */
export function authMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? ''
  const map: Record<string, string> = {
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/invalid-email': 'That email address does not look right.',
    'auth/too-many-requests': 'Too many attempts. Wait a few minutes and try again.',
    'auth/user-disabled': 'This sign-in account is disabled.',
    'auth/network-request-failed': 'No connection to the sign-in service. Check the internet connection.',
    'auth/popup-closed-by-user': 'Sign-in window was closed.',
    'auth/cancelled-popup-request': 'Sign-in window was closed.',
    'auth/popup-blocked': 'The browser blocked the sign-in window. Allow pop-ups for this site.',
    'auth/unauthorized-domain': 'Google sign-in is not allowed on this address. Open the site via localhost, or add this domain in Firebase.',
    'auth/operation-not-allowed': 'This sign-in method is turned off in Firebase.',
  }
  return map[code] ?? (e instanceof Error ? e.message : 'Sign-in failed')
}

/** Staff: Firebase email + password. Returns a fresh ID token for the backend to check once. */
export async function staffPasswordSignIn(email: string, password: string): Promise<string> {
  const cred = await signInWithEmailAndPassword(fbAuth(), email, password)
  return cred.user.getIdToken()
}

export function staffPasswordReset(email: string): Promise<void> {
  return sendPasswordResetEmail(fbAuth(), email)
}

/** Citizens: optional Google sign-in. */
export async function googleSignIn(): Promise<User> {
  const provider = new GoogleAuthProvider()
  provider.setCustomParameters({ prompt: 'select_account' })
  const cred = await signInWithPopup(fbAuth(), provider)
  return cred.user
}

export function firebaseSignOut(): Promise<void> {
  return firebaseConfigured ? signOut(fbAuth()) : Promise.resolve()
}

export function watchFirebaseUser(cb: (u: User | null) => void): () => void {
  if (!firebaseConfigured) {
    cb(null)
    return () => {}
  }
  return onIdTokenChanged(fbAuth(), cb)
}

/** ID token of the signed-in Google citizen, or null. */
export async function citizenToken(): Promise<string | null> {
  if (!firebaseConfigured) return null
  const u = fbAuth().currentUser
  if (!u || u.providerData.every((p) => p.providerId !== 'google.com')) return null
  return u.getIdToken()
}
