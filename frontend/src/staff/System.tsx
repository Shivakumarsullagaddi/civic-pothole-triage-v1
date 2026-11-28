import { useCallback, useEffect, useState } from 'react'
import { api, staff, type Health, type Versions } from '../api/client'
import { SpoofSwitch, useAntispoof } from '../components/SpoofSwitch'
import { Hash, Icon, LiveChip, Toast, useToast } from '../components/ui'
import { useStaff } from '../lib/auth'
import { when } from '../lib/format'
import { useLive } from '../lib/live'

function Check({ ok, title, detail }: { ok: boolean | null; title: string; detail: string }) {
  return (
    <div className="spread card" style={{ padding: 14 }}>
      <div className="row" style={{ flexWrap: 'nowrap' }}>
        <Icon name={ok === null ? 'pending' : ok ? 'check_circle' : 'error'} fill className={ok === null ? 'faint' : ok ? 'good' : 'bad'} size={26} />
        <div><strong>{title}</strong><div className="small muted">{detail}</div></div>
      </div>
      <span className={`pill ${ok === null ? 'pill-muted' : ok ? 'pill-good' : 'pill-bad'}`}>{ok === null ? 'Checking' : ok ? 'OK' : 'Problem'}</span>
    </div>
  )
}

export default function System() {
  const [health, setHealth] = useState<Health | null>(null)
  const [versions, setVersions] = useState<Versions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { user } = useStaff()
  const [spoof] = useAntispoof()
  const [toast, notify] = useToast()
  const [labels, setLabels] = useState<Awaited<ReturnType<typeof staff.labels>> | null>(null)
  const check = useCallback(() => {
    staff.labels().then(setLabels).catch(() => setLabels(null))
    setError(null)
    api.health().then(setHealth).catch((e: Error) => setError(`Backend not reachable: ${e.message}`))
    api.versions().then(setVersions).catch(() => setVersions(null))
  }, [])
  useEffect(check, [check])
  useLive(check) // health, versions, labels and the switch history follow changes live

  return (
    <div className="staff-page" style={{ maxWidth: 980 }}>
      <header className="page-head">
        <div>
          <h1>System &amp; versions <LiveChip /></h1>
          <p className="small muted">What is running, and exactly which model, rules and data are deciding: the API, PostgreSQL + PostGIS, and the model on CPU, with nothing sent to an outside AI service.</p>
        </div>
        <button onClick={check}><Icon name="refresh" size={18} /> Check again</button>
      </header>
      <div className="stack">
        <Check ok={error ? false : health ? true : null} title="Backend API" detail={error ?? (health ? `Status: ${health.status}` : 'Connecting…')} />
        <Check ok={health ? health.database.ok : error ? false : null} title="Database (PostgreSQL + PostGIS)"
               detail={health ? (health.database.ok ? `Connected · PostGIS ${health.database.postgis}` : `${health.database.error}: ${health.database.detail}`) : '—'} />
        <Check ok={health ? health.model.loaded : error ? false : null} title="Pothole model (CPU, deterministic)"
               detail={health ? (health.model.loaded ? `${health.model.file} · ${health.model.mode} mode` : `Not loaded: ${health.model.error ?? 'unknown'}`) : '—'} />
        <Check ok={health?.auth ? health.auth.firebase : null} title="Firebase Authentication"
               detail={health?.auth ? (health.auth.firebase ? `ID tokens checked against Google's public keys · demo sign-in ${health.auth.demo_login ? 'ON' : 'off'}` : 'FIREBASE_PROJECT_ID not set') : '—'} />
        <Check ok={health?.antispoof ? health.antispoof.screen_model.loaded : null} title="Fake-photo check (phone / laptop / TV detector)"
               detail={health?.antispoof ? (health.antispoof.screen_model.loaded
                 ? `${health.antispoof.screen_model.file} · ${health.antispoof.enabled ? 'ON' : 'OFF'} · plus moiré check`
                 : `Not loaded: ${health.antispoof.screen_model.error ?? 'unknown'} (moiré check still runs)`) : '—'} />
      </div>

      {spoof && (
        <section className="card stack">
          <div className="spread">
            <div>
              <h3 style={{ margin: 0 }}>Fake-photo check</h3>
              <p className="small muted">Catches photos of a phone, laptop or TV screen: a local screen detector (~15 ms) plus the moiré check.
                Switching it changes the rules version, so every evidence record shows which setting decided it.</p>
            </div>
            <SpoofSwitch canChange={user?.role === 'admin'} notify={notify} />
          </div>
          {spoof.history.length > 0 && (
            <ul className="reasons small">
              {spoof.history.map((h, i) => <li key={i}>{when(h.at)} · turned <strong>{h.enabled ? 'on' : 'off'}</strong> by {h.by}{h.reason ? `: ${h.reason}` : ''}</li>)}
            </ul>
          )}
        </section>
      )}

      {labels && (
        <section className="card stack">
          <div className="spread">
            <h3 style={{ margin: 0 }}>Training labels collected</h3>
            <span className="pill pill-info"><Icon name="dataset" />{labels.total} labelled reports</span>
          </div>
          <p className="small muted">
            Every office action, decided appeal, two-device confirmation and repair check is stored as a label on the full
            original photos, ready for retraining on Google Cloud Vertex AI after the release gate (<code>tools/export_training_labels.py</code>).
            Nothing is trained automatically.
          </p>
          <div className="table-wrap" style={{ border: 0 }}>
            <table className="grid stack-phone">
              <thead><tr><th>Label</th><th>Strength</th><th>Source</th><th className="num">Reports</th></tr></thead>
              <tbody>
                {labels.rows.map((r) => (
                  <tr key={`${r.label}-${r.strength}-${r.source}`}>
                    <td><span className={`pill ${r.label === 'pothole' ? 'pill-bad' : r.label === 'no_pothole' ? 'pill-good' : 'pill-muted'}`}>{r.label.replace('_', ' ')}</span></td>
                    <td className="small" data-label="Strength">{r.strength}</td>
                    <td className="small" data-label="Source">{r.source.replace(/_/g, ' ')}</td>
                    <td className="num" data-label="Reports">{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {versions && (
        <section className="card stack">
          <h3 style={{ margin: 0 }}>Deciding right now</h3>
          <div className="facts">
            <div><span>Evidence schema</span><span className="mono small">{versions.schema}</span></div>
            <div><span>Model file</span><span className="small">{versions.model?.file as string}</span></div>
            <div><span>Model SHA-256</span><Hash value={versions.model?.sha256 as string} n={24} /></div>
            <div><span>Inference</span><span className="small">CPU · {String(versions.model?.threads)} threads · {String(versions.model?.input_px)} px input</span></div>
            <div><span>Rules version</span><span className="mono small">{versions.rules_version}</span></div>
            <div><span>Ward data</span><span className="mono small">{versions.ward_data_version}</span></div>
          </div>
          <details>
            <summary className="section-title" style={{ cursor: 'pointer' }}>Rules (all thresholds as data)</summary>
            <pre className="evidence-json" style={{ marginTop: 8 }}>{JSON.stringify(versions.rules, null, 2)}</pre>
          </details>
        </section>
      )}
      <Toast toast={toast} />
    </div>
  )
}
