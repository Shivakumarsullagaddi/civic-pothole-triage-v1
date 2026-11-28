import { useState } from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { Brand } from '../citizen/Shell'
import { Icon } from '../components/ui'
import { useStaff } from '../lib/auth'
import { authMessage, firebaseConfigured, staffPasswordReset } from '../lib/firebase'

export default function StaffSignIn() {
  const { user, config, signIn, demo } = useStaff()
  const [params] = useSearchParams()
  const raw = params.get('next') || '/staff'
  const next = raw.startsWith('/staff') && !raw.startsWith('//') ? raw : '/staff' // never leave the staff portal
  const linked = next.includes('open=pothole:')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // Never send someone to a page their role cannot open (e.g. an officer to Staff accounts).
  if (user) return <Navigate to={next.startsWith('/staff/accounts') && user.role !== 'admin' ? '/staff' : next} replace />

  async function run(label: string, fn: () => Promise<unknown>) {
    setBusy(label)
    setError(null)
    setInfo(null)
    try {
      await fn() // signed in: the redirect above runs on the next render
    } catch (e) {
      setError(authMessage(e))
    } finally {
      setBusy(null)
    }
  }

  async function forgot() {
    setError(null)
    setInfo(null)
    if (!email.trim()) return setError('Enter your email first, then press "Forgot password?".')
    try {
      await staffPasswordReset(email.trim())
      setInfo('If this email has a staff account, a password-reset link is on its way.')
    } catch (e) {
      setError(authMessage(e))
    }
  }

  return (
    <div className="signin">
      <section className="signin-art">
        <Brand to="/" sub="Staff portal · Bengaluru" />
        <h1><span>Measure.</span><span>Report.</span><span>Verify.</span></h1>
        <div className="signin-steps">
          <div className="signin-step"><Icon name="straighten" /><div><strong>Measure</strong><p>Citizen photos are checked for fakes and measured by a fixed, replayable model.</p></div></div>
          <div className="signin-step"><Icon name="campaign" /><div><strong>Report</strong><p>Each pothole is routed to its ward office with a deadline, and escalates when it is missed.</p></div></div>
          <div className="signin-step"><Icon name="verified_user" /><div><strong>Verify</strong><p>A repair counts only when a new citizen photo shows the pothole is gone.</p></div></div>
        </div>
        <p className="small" style={{ opacity: 0.8 }}>Prototype for ward offices. Every staff action is written to the public record, without staff names.</p>
      </section>

      <section className="signin-form-wrap">
        <form className="signin-form" onSubmit={(e) => { e.preventDefault(); run('password', () => signIn(email, password)) }}>
          {config?.demo_login && (
            <div className="demo-panel">
              <div>
                <strong><Icon name="rocket_launch" size={18} /> Exploring or judging? Try it in one tap</strong>
                <p className="small muted">Shared demo accounts on this demo server, clearly labelled. No password needed.</p>
              </div>
              <div className="demo-buttons">
                <button type="button" className="demo-btn" disabled={!!busy} onClick={() => run('officer', () => demo('officer'))}>
                  <strong><Icon name="badge" size={18} /> Demo officer</strong>
                  <span>A ward engineer in the field: the office's queue, deadlines, directions, appeals</span>
                </button>
                <button type="button" className="demo-btn" disabled={!!busy} onClick={() => run('admin', () => demo('admin'))}>
                  <strong><Icon name="admin_panel_settings" size={18} /> Demo admin</strong>
                  <span>Everything an officer does, plus staff accounts, the fake-photo switch and escalation</span>
                </button>
              </div>
            </div>
          )}
          {linked && (
            <div className="card callout info small" role="status"><Icon name="link" size={16} /> Sign in to open the pothole from your e-mail link.</div>
          )}
          <div>
            <h2>Staff sign in</h2>
            <p className="muted small">For GBA ward office officers and admins. Citizens never need an account.</p>
          </div>
          <label className="field">
            <span>Work email</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required disabled={!firebaseConfigured} />
          </label>
          <label className="field">
            <span className="spread">Password <button type="button" className="link-btn small" onClick={forgot}>Forgot password?</button></span>
            <div style={{ position: 'relative' }}>
              <input type={show ? 'text' : 'password'} value={password} onChange={(e) => setPassword(e.target.value)}
                     autoComplete="current-password" required disabled={!firebaseConfigured} style={{ paddingRight: 48 }} />
              <button type="button" className="icon-btn" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'}
                      style={{ position: 'absolute', right: 2, top: 2 }}><Icon name={show ? 'visibility_off' : 'visibility'} /></button>
            </div>
          </label>
          {error && <div className="card callout bad small" role="alert">{error}</div>}
          {info && <div className="card callout good small" role="status">{info}</div>}
          <button className="btn-primary btn-lg" type="submit" disabled={!!busy || !email || !password || !firebaseConfigured}>
            {busy === 'password' ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Icon name="login" />}
            Sign in
          </button>
          <p className="tiny faint" style={{ textAlign: 'center' }}>
            <Icon name="shield_lock" size={14} /> Secured by Firebase Authentication. Your role comes from the staff list, not from the sign-in.
          </p>

          <details className="invite-card">
            <summary><Icon name="person_add" size={18} /> New ward officer? How to get an account</summary>
            <div className="stack" style={{ gap: 10, marginTop: 10 }}>
              <p className="small"><strong>Accounts are invite-only.</strong> Every staff action changes a public record, so only verified GBA staff can act. There is no open sign-up.</p>
              <ol className="invite-steps small">
                <li>Ask your ward or zone <strong>admin</strong> to add you under <em>Staff accounts → Add a staff member</em>, with your work email and your ward office.</li>
                <li>You receive a temporary password from them.</li>
                <li>Sign in above, then use <em>Forgot password?</em> to set your own.</li>
              </ol>
              <div className="role-grid">
                <div><strong><Icon name="badge" size={16} /> Officer</strong><span className="small muted">Works one ward office's queue: acknowledge, mark fixed, dismiss with a reason, decide citizen appeals.</span></div>
                <div><strong><Icon name="admin_panel_settings" size={16} /> Admin</strong><span className="small muted">All of that, plus staff accounts, the fake-photo switch and escalating overdue potholes.</span></div>
              </div>
            </div>
          </details>
          <Link to="/" className="small" style={{ textAlign: 'center' }}>← Back to the citizen app</Link>
        </form>
      </section>
    </div>
  )
}
