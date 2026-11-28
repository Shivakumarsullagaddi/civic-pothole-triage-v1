import { useCallback, useEffect, useState } from 'react'
import { admin, type Office, type User } from '../api/client'
import { useAsk } from '../components/Ask'
import { Icon, Toast, useToast } from '../components/ui'
import { useStaff } from '../lib/auth'
import { ago } from '../lib/format'
import { useCompact } from '../lib/useMedia'

function OfficePicker({ value, onChange }: { value: Office | null; onChange: (o: Office | null) => void }) {
  const [q, setQ] = useState('')
  const [options, setOptions] = useState<Office[]>([])
  useEffect(() => {
    if (!q) return
    const t = setTimeout(() => admin.offices(q).then(setOptions).catch(() => setOptions([])), 200)
    return () => clearTimeout(t)
  }, [q])
  if (value) {
    return (
      <div className="row"><span className="pill pill-info"><Icon name="apartment" />{value.name}</span>
        <button type="button" className="link-btn small" onClick={() => onChange(null)}>change</button></div>
    )
  }
  return (
    <div style={{ position: 'relative' }}>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search ward, zone or corporation (optional)" />
      {q && (
        <div className="card" style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%', marginTop: 4, padding: 6, maxHeight: 240, overflow: 'auto', boxShadow: 'var(--shadow-2)' }}>
          {options.map((o) => (
            <button key={o.id} type="button" className="btn-ghost btn-block" style={{ justifyContent: 'space-between', borderRadius: 8 }}
                    onClick={() => { onChange(o); setQ('') }}>
              <span>{o.name}</span><span className="tiny faint">{o.level}</span>
            </button>
          ))}
          {options.length === 0 && <div className="small faint" style={{ padding: 8 }}>No match</div>}
        </div>
      )}
    </div>
  )
}

export default function Accounts() {
  const { user: me } = useStaff()
  const [users, setUsers] = useState<User[] | null>(null)
  const [form, setForm] = useState({ name: '', email: '', password: '', role: 'officer' as 'officer' | 'admin' })
  const [office, setOffice] = useState<Office | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const compact = useCompact()
  const [adding, setAdding] = useState(false) // phones: the form opens on demand, the staff list comes first
  const [toast, notify] = useToast()
  const [dialog, ask] = useAsk()

  const load = useCallback(() => {
    admin.users().then(setUsers).catch((e: Error) => notify(e.message, 'bad'))
  }, [notify])
  useEffect(load, [load])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    setNotice(null)
    try {
      const u = await admin.create({ ...form, authority_id: office?.id ?? null })
      if (u.notice) setNotice(`${u.email} was added to the staff list, but: ${u.notice}`)
      else notify(`${u.email} can now sign in with the temporary password`)
      setForm({ name: '', email: '', password: '', role: 'officer' })
      setOffice(null)
      load()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not create the account', 'bad')
    } finally {
      setBusy(false)
    }
  }

  async function act(fn: () => Promise<unknown>, done: string) {
    try {
      await fn()
      notify(done)
      load()
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed', 'bad')
    }
  }

  return (
    <div className="staff-page">
      <header className="page-head">
        <div>
          <h1>Staff accounts</h1>
          <p className="small muted">Staff sign in with Firebase (email + password). Who is staff, and their role, is decided here only.</p>
        </div>
      </header>

      {compact && !adding && (
        <button className="btn-primary" onClick={() => setAdding(true)}><Icon name="person_add" size={18} /> Add a staff member</button>
      )}
      {(!compact || adding) && (
      <form className="card card-lg stack" onSubmit={create}>
        <h3 style={{ margin: 0 }}>Add a staff member</h3>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          <label className="field"><span>Name</span><input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label className="field"><span>Work email</span><input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required /></label>
          <label className="field"><span>Temporary password (min 8)</span><input type="password" autoComplete="new-password" value={form.password} minLength={8} onChange={(e) => setForm({ ...form, password: e.target.value })} required /></label>
          <label className="field"><span>Role</span>
            <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as 'officer' | 'admin' })}>
              <option value="officer">Officer: works the queue and appeals</option>
              <option value="admin">Admin: also accounts and escalation</option>
            </select>
          </label>
        </div>
        <div className="field"><span>Office</span><OfficePicker value={office} onChange={setOffice} /></div>
        {notice && <div className="card callout warn small">{notice}</div>}
        <div className="row">
          <button className="btn-primary" type="submit" disabled={busy}><Icon name="person_add" size={18} />{busy ? 'Creating…' : 'Create account'}</button>
          {compact && <button type="button" className="btn-ghost" onClick={() => setAdding(false)}>Cancel</button>}
          <span className="tiny faint">Creates the Firebase sign-in too. Share the temporary password privately; they can reset it from the sign-in page.</span>
        </div>
      </form>
      )}

      <div className="table-wrap">
        <table className="grid stack-phone">
          <thead><tr><th>Name</th><th>Role</th><th>Office</th><th>Sign-in</th><th>Last sign-in</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>
            {!users && <tr><td colSpan={7}><div className="skeleton" style={{ height: 40 }} /></td></tr>}
            {users?.map((u) => (
              <tr key={u.id}>
                <td><div className="cell-main">{u.name} {u.is_demo && <span className="pill pill-demo">DEMO</span>}</div><div className="cell-sub">{u.email}</div></td>
                <td data-label="Role"><span className={`pill ${u.role === 'admin' ? 'pill-warn' : 'pill-muted'}`}>{u.role}</span></td>
                <td data-label="Office" className="small">{u.authority_name ?? <span className="faint">—</span>}</td>
                <td data-label="Sign-in">
                  {u.is_demo ? <span className="small faint">one-click demo</span>
                    : u.firebase_linked ? <span className="pill pill-good"><Icon name="verified_user" />Firebase</span>
                      : <span className="pill pill-warn"><Icon name="link_off" />Not linked</span>}
                </td>
                <td data-label="Last sign-in" className="small">{u.last_login ? ago(u.last_login) : <span className="faint">never</span>}</td>
                <td data-label="Status"><span className={`pill ${u.active ? 'pill-good' : 'pill-bad'}`}>{u.active ? 'Active' : 'Disabled'}</span></td>
                <td data-label="Actions">
                  <div className="row">
                    {!u.is_demo && u.firebase_linked && (
                      <button className="btn-sm" onClick={() => act(() => admin.sendReset(u.id), `Password-reset email sent to ${u.email}`)}>
                        <Icon name="mail" size={16} />Reset email</button>
                    )}
                    {!u.is_demo && !u.firebase_linked && (
                      <button className="btn-sm" onClick={async () => {
                        const pw = await ask({ title: `Create a sign-in for ${u.name}`, input: 'password', minLength: 8,
                          label: 'Temporary password', icon: 'key', confirm: 'Create sign-in',
                          message: `${u.email} signs in with this password; share it privately. They can reset it from the sign-in page.` })
                        if (pw) act(() => admin.linkFirebase(u.id, pw), `Firebase sign-in created for ${u.email}`)
                      }}><Icon name="link" size={16} />Create sign-in</button>
                    )}
                    {u.id !== me?.id && (
                      <button className={`btn-sm ${u.active ? 'btn-danger' : ''}`}
                              onClick={() => act(() => admin.update(u.id, { active: !u.active }), `${u.email} ${u.active ? 'disabled' : 'enabled'}`)}>
                        {u.active ? 'Disable' : 'Enable'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Toast toast={toast} />
      {dialog}
    </div>
  )
}
