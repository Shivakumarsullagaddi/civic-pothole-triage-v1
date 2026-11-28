import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { v1, type V1Key } from '../api/client'
import { Icon } from '../components/ui'
import { useCitizen } from '../lib/citizen'
import { authMessage } from '../lib/firebase'

/*
 * Developer portal: the Open API v1 for builders. English only on purpose (code and API names
 * are English); the rest of the citizen app follows the language switch.
 */

type Endpoint = { path: string; what: string; sample: string }
const ENDPOINTS: Endpoint[] = [
  { path: '/api/v1/potholes', what: 'Potholes as GeoJSON. Filter by status, ward + corporation, overdue, bbox.', sample: '/api/v1/potholes?status=open,escalated&limit=5' },
  { path: '/api/v1/potholes/{id}', what: 'One pothole: deadline, escalation, public timeline and its evidence records.', sample: '' },
  { path: '/api/v1/records/{sha256}', what: 'A public evidence record found by its seal (12+ hex characters is enough).', sample: '' },
  { path: '/api/v1/records/{sha256}/verify', what: 'Recompute the seal yourself: proof the decision was not changed afterwards.', sample: '' },
  { path: '/api/v1/wards/lookup', what: 'Which of the 369 GBA wards and offices is responsible for a point.', sample: '/api/v1/wards/lookup?lat=12.9716&lng=77.5946' },
  { path: '/api/v1/stats', what: 'City-wide live numbers: open, overdue, escalated, verified repairs, labels.', sample: '/api/v1/stats' },
  { path: '/api/v1/stats/fairness', what: 'Open, overdue and verified-fixed potholes per city corporation.', sample: '/api/v1/stats/fairness' },
  { path: '/api/v1/model', what: 'The model and rules deciding right now, with measured accuracy and limits.', sample: '/api/v1/model' },
  { path: '/api/live', what: 'Server-Sent Events: a ping whenever reports or statuses change.', sample: '' },
]

const IDEAS = [
  { icon: 'forum', title: 'A WhatsApp bot for your RWA', text: 'Post every new or overdue pothole in your ward to the residents’ group, with the deadline and the responsible office.' },
  { icon: 'newspaper', title: 'A newsroom accountability tracker', text: 'Chart overdue potholes and verified repairs per corporation each week; link each claim to a verifiable record.' },
  { icon: 'two_wheeler', title: 'A safer two-wheeler route', text: 'Avoid streets with open critical potholes: pull GeoJSON for your bbox and weight the route around them.' },
]

function Snippet({ base, keyHint }: { base: string; keyHint: string }) {
  const [lang, setLang] = useState<'curl' | 'js' | 'py'>('curl')
  const url = `${base}/api/v1/potholes?status=open&limit=20`
  const code = {
    curl: `curl -H "X-API-Key: ${keyHint}" \\\n  "${url}"`,
    js: `const res = await fetch("${url}", {\n  headers: { "X-API-Key": "${keyHint}" },\n})\nconst { features } = await res.json()\nconsole.log(features.length, "open potholes")`,
    py: `import requests\n\nr = requests.get("${url}",\n                 headers={"X-API-Key": "${keyHint}"})\nfor f in r.json()["features"]:\n    print(f["properties"]["ward"], f["properties"]["due_at"])`,
  }[lang]
  return (
    <div className="dev-code">
      <div className="dev-code-tabs" role="tablist">
        {(['curl', 'js', 'py'] as const).map((l) => (
          <button key={l} role="tab" aria-selected={lang === l} className={lang === l ? 'on' : ''} onClick={() => setLang(l)}>
            {l === 'curl' ? 'curl' : l === 'js' ? 'JavaScript' : 'Python'}
          </button>
        ))}
        <button className="dev-copy" onClick={() => navigator.clipboard?.writeText(code)} aria-label="Copy code"><Icon name="content_copy" size={16} /></button>
      </div>
      <pre><code>{code}</code></pre>
    </div>
  )
}

/** Live console: run a real request against this server and show status, timing and limits. */
function TryIt({ apiKey }: { apiKey: string | null }) {
  const runnable = ENDPOINTS.filter((e) => e.sample)
  const [path, setPath] = useState(runnable[0].sample)
  const [out, setOut] = useState<{ status: number; ms: number; limit: string | null; left: string | null; body: string } | null>(null)
  const [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true)
    const t0 = performance.now()
    try {
      const res = await fetch(path, { headers: apiKey ? { 'X-API-Key': apiKey } : undefined })
      const text = await res.text()
      let body = text
      try { body = JSON.stringify(JSON.parse(text), null, 2) } catch { /* not JSON */ }
      setOut({ status: res.status, ms: Math.round(performance.now() - t0), limit: res.headers.get('X-RateLimit-Limit'),
        left: res.headers.get('X-RateLimit-Remaining'), body: body.length > 6000 ? `${body.slice(0, 6000)}\n…` : body })
    } catch (e) {
      setOut({ status: 0, ms: 0, limit: null, left: null, body: e instanceof Error ? e.message : 'Request failed' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="dev-card dev-try" id="try">
      <div className="dev-card-head">
        <h2><Icon name="terminal" /> Try it live</h2>
        <span className="small muted">{apiKey ? 'Using your new key' : 'No key needed (60 requests a minute)'}</span>
      </div>
      <div className="dev-try-bar">
        <span className="dev-method">GET</span>
        <input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Request path" spellCheck={false} />
        <button className="btn-primary" onClick={run} disabled={busy || !path.startsWith('/api/')}><Icon name="play_arrow" />{busy ? 'Running…' : 'Send'}</button>
      </div>
      <div className="chips">
        {runnable.map((e) => <button key={e.sample} className={`btn-sm${path === e.sample ? ' btn-tonal' : ''}`} onClick={() => setPath(e.sample)}>{e.path.replace('/api/v1', '') || '/'}</button>)}
      </div>
      {out && (
        <div className="dev-response">
          <div className="dev-response-meta">
            <span className={`pill ${out.status >= 200 && out.status < 300 ? 'pill-good' : 'pill-bad'}`}>{out.status || 'error'}</span>
            <span className="small">{out.ms} ms</span>
            {out.limit && <span className="small muted">limit {out.limit} · {out.left} left</span>}
          </div>
          <pre><code>{out.body}</code></pre>
        </div>
      )}
    </section>
  )
}

function Sparkline({ days }: { days: { day: string; requests: number }[] }) {
  const max = Math.max(1, ...days.map((d) => d.requests))
  return (
    <span className="dev-spark" title={days.map((d) => `${d.day}: ${d.requests}`).join('\n')} aria-label="Requests over the last 7 days">
      {days.map((d) => <i key={d.day} style={{ height: `${Math.max(6, (d.requests / max) * 100)}%` }} />)}
    </span>
  )
}

function Keys({ onNewKey }: { onNewKey: (k: string) => void }) {
  const { user, available, ready, signIn } = useCitizen()
  const [keys, setKeys] = useState<V1Key[] | null>(null)
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<V1Key | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => {
    if (!user) return
    v1.keys().then(setKeys).catch((e: Error) => setError(e.message))
  }, [user])
  useEffect(load, [load])

  if (!available) return <p className="small muted">Keys need Google sign-in, which is not configured on this server. Everything works without a key at 60 requests a minute.</p>
  if (!ready) return <div className="skeleton" style={{ height: 80 }} />
  if (!user) {
    return (
      <div className="dev-signin">
        <p>Sign in with Google to create up to 3 free keys (1,000 requests a day each). We keep only a hash of each key.</p>
        <button className="btn-primary" onClick={() => signIn().catch((e) => setError(authMessage(e)))}><Icon name="login" />Sign in with Google</button>
        {error && <p className="small bad">{error}</p>}
      </div>
    )
  }
  return (
    <div className="stack">
      <form className="dev-newkey" onSubmit={async (e) => {
        e.preventDefault()
        setBusy(true); setError(null)
        try {
          const k = await v1.createKey(name.trim())
          setFresh(k); setName(''); if (k.key) onNewKey(k.key); load()
        } catch (err) { setError(err instanceof Error ? err.message : 'Could not create the key') } finally { setBusy(false) }
      }}>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="What is it for? e.g. RWA WhatsApp bot" minLength={2} maxLength={80} required aria-label="Key name" />
        <button className="btn-primary" disabled={busy || name.trim().length < 2}><Icon name="key" />Create key</button>
      </form>
      {error && <p className="small bad">{error}</p>}
      {fresh?.key && (
        <div className="dev-fresh" role="status">
          <strong><Icon name="warning" size={18} /> Copy your key now: it is shown only once.</strong>
          <div className="dev-fresh-row"><code>{fresh.key}</code>
            <button className="btn-sm" onClick={() => navigator.clipboard?.writeText(fresh.key!)}><Icon name="content_copy" size={16} />Copy</button></div>
        </div>
      )}
      {keys && keys.length === 0 && <p className="small muted">No keys yet.</p>}
      {keys?.map((k) => (
        <div key={k.id} className={`dev-key${k.revoked ? ' revoked' : ''}`}>
          <div className="dev-key-main">
            <strong>{k.name}</strong>
            <code className="small">{k.prefix}…</code>
            <span className="tiny faint">created {new Date(k.created_at).toLocaleDateString()}{k.last_used_at ? ` · last used ${new Date(k.last_used_at).toLocaleString()}` : ' · never used'}</span>
          </div>
          <div className="dev-key-use">
            <Sparkline days={k.last_7_days} />
            <span className="small"><strong>{k.today}</strong> / {k.daily_limit.toLocaleString()} today</span>
            <span className="meter-track" style={{ width: 120 }}><span className={`meter-fill ${k.today / k.daily_limit > 0.8 ? 'bad' : 'good'}`} style={{ width: `${Math.min(100, (k.today / k.daily_limit) * 100)}%` }} /></span>
          </div>
          {k.revoked ? <span className="pill pill-muted">Revoked</span>
            : <button className="btn-sm btn-danger" onClick={async () => { await v1.revokeKey(k.id).catch(() => null); load() }}>Revoke</button>}
        </div>
      ))}
    </div>
  )
}

export default function Developers() {
  const base = useMemo(() => window.location.origin, [])
  const [newKey, setNewKey] = useState<string | null>(null)
  return (
    <main className="dev-page">
      <section className="dev-hero">
        <span className="site-eyebrow"><Icon name="data_object" size={18} /> Open API v1 · free</span>
        <h1>Build on verified civic data</h1>
        <p>Open potholes, ward responsibility, fairness per city corporation, and evidence records anyone can verify
          with a SHA-256. No photos, device ids or staff names, ever.</p>
        <div className="row">
          <a className="btn btn-primary btn-lg" href="#keys"><Icon name="key" />Get a free key</a>
          <a className="btn btn-lg" href="#try"><Icon name="terminal" />Try it live</a>
          <a className="btn btn-lg btn-ghost" href="/docs" target="_blank" rel="noreferrer"><Icon name="menu_book" />API reference</a>
        </div>
      </section>

      <div className="dev-grid">
        <section className="dev-card">
          <div className="dev-card-head"><h2><Icon name="rocket_launch" /> Quick start</h2></div>
          <p className="small muted">Works without a key. Add the header to use your quota.</p>
          <Snippet base={base} keyHint={newKey ?? 'mrv_live_…'} />
        </section>
        <TryIt apiKey={newKey} />
      </div>

      <section className="dev-card">
        <div className="dev-card-head"><h2><Icon name="api" /> Endpoints</h2><span className="small muted">Read-only JSON under /api/v1, plus one live event stream</span></div>
        <div className="dev-endpoints">
          {ENDPOINTS.map((e) => (
            <div key={e.path} className="dev-endpoint">
              <span className="dev-method">GET</span>
              <code>{e.path}</code>
              <span className="small muted">{e.what}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="dev-card" id="keys">
        <div className="dev-card-head"><h2><Icon name="key" /> Your API keys</h2></div>
        <Keys onNewKey={setNewKey} />
      </section>

      <section className="dev-ideas">
        <h2>What you could build</h2>
        <div className="dev-ideas-grid">
          {IDEAS.map((i) => (
            <div key={i.title} className="dev-idea"><Icon name={i.icon} /><strong>{i.title}</strong><p className="small muted">{i.text}</p></div>
          ))}
        </div>
      </section>

      <div className="dev-grid">
        <section className="dev-card" id="limits">
          <div className="dev-card-head"><h2><Icon name="speed" /> Limits</h2></div>
          <div className="facts">
            <div><span>Without a key</span><strong>60 requests / minute per address</strong></div>
            <div><span>Free key</span><strong>1,000 requests / day · 300 / minute</strong></div>
            <div><span>Keys per developer</span><strong>3 active</strong></div>
            <div><span>Every response</span><code className="small">X-RateLimit-Limit · X-RateLimit-Remaining</code></div>
          </div>
        </section>
        <section className="dev-card" id="errors">
          <div className="dev-card-head"><h2><Icon name="error" /> Errors</h2></div>
          <p className="small muted">Standard <a href="https://www.rfc-editor.org/rfc/rfc9457" target="_blank" rel="noreferrer">RFC 9457</a> problem details (<code>application/problem+json</code>) with a stable code:</p>
          <pre className="dev-pre"><code>{`{
  "type": "/developers#error-quota_exceeded",
  "title": "Too many requests",
  "status": 429,
  "detail": "Daily quota of 1000 requests reached; it resets at 00:00 UTC.",
  "code": "quota_exceeded",
  "instance": "/api/v1/potholes"
}`}</code></pre>
          <div className="dev-codes">
            {[['invalid_key', 'The key is wrong or revoked: create one below.'], ['rate_limited', 'Over the per-minute limit: wait a minute or use a key.'],
              ['quota_exceeded', 'Daily key quota used: it resets at 00:00 UTC.'], ['invalid_parameter', 'A query parameter has the wrong type or range.'],
              ['not_found', 'No pothole, record or key with that id.'], ['bad_hash', 'Give at least 12 hex characters of the SHA-256.'],
              ['ambiguous_hash', 'More than one record matches: give more characters.'], ['outside_gba', 'The point is outside the 369 GBA wards.'],
              ['sign_in_required', 'Managing keys needs Google sign-in.'], ['too_many_keys', 'Revoke a key before creating a 4th.']].map(([code, text]) => (
              <div key={code} id={`error-${code}`} className="dev-code-row"><code>{code}</code><span className="small muted">{text}</span></div>
            ))}
          </div>
        </section>
      </div>

      <p className="tiny faint" style={{ textAlign: 'center' }}>
        Data: GBA ward boundaries (Dec 2025) · map © OpenStreetMap contributors · <Link to="/how-it-works">How the AI works</Link> · <Link to="/ledger">Public ledger</Link>
      </p>
    </main>
  )
}
