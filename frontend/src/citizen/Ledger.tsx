import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Ledger, type Stats } from '../api/client'
import { Hash, Icon, StatePill, StatusPill } from '../components/ui'
import { ago, pct, when } from '../lib/format'
import { useLive } from '../lib/live'

function Tile({ icon, label, value, hint, tone }: { icon: string; label: string; value: number | string; hint?: string; tone?: string }) {
  return (
    <div className="tile">
      <div className="tile-value">{value}</div>
      <div className={`tile-label ${tone ?? ''}`}><Icon name={icon} />{label}</div>
      {hint && <div className="tiny faint">{hint}</div>}
    </div>
  )
}

export default function LedgerScreen() {
  const [ledger, setLedger] = useState<Ledger | null>(null)
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    Promise.all([api.ledger(60), api.stats()])
      .then(([l, s]) => { setLedger(l); setStats(s); setError(null) })
      .catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useLive(load)

  if (error && !ledger) return <main className="c-main"><div className="card callout bad">{error}</div></main>
  if (!ledger || !stats) return <main className="c-main wide"><div className="skeleton" style={{ height: 420 }} /></main>

  const t = ledger.totals
  const v = ledger.versions
  const maxReason = Math.max(1, ...stats.blocked_reasons.map((r) => r.count))
  const intact = ledger.records.filter((r) => r.record_intact).length

  return (
    <main className="c-main wide">
      <div className="c-page-head">
        <h1>MRV ledger</h1>
        <p className="muted small">
          Every report is Measured, Reported to an office and Verified after repair. Each decision has a sealed evidence record:
          the photo hashes, the exact model and rules, and the result. Updated live · {when(ledger.generated_at)}
        </p>
      </div>

      <div className="tiles">
        <Tile icon="receipt_long" label="Evidence records" value={t.records} hint={intact === ledger.records.length ? `latest ${intact} all intact` : `${intact} of latest ${ledger.records.length} intact`} />
        <Tile icon="error" label="Open potholes" value={stats.open_issues} hint={`${stats.overdue_issues} past deadline`} />
        <Tile icon="keyboard_double_arrow_up" label="Escalated" value={stats.escalated_issues} />
        <Tile icon="verified" label="Verified repairs" value={stats.verified_fixed}
              hint={stats.median_days_to_verified_fix != null ? `median ${stats.median_days_to_verified_fix} days` : undefined} tone="good" />
        <Tile icon="replay" label="Falsely closed" value={stats.falsely_closed} tone="bad" />
        <Tile icon="shield" label="Fakes blocked" value={stats.fakes_blocked} hint={`${t.held} held for confirmation`} />
        <Tile icon="gavel" label="Appeals" value={t.appeals_pending + t.appeals_overturned + t.appeals_upheld}
              hint={`${t.appeals_overturned} AI decisions overturned by staff`} />
        <Tile icon="delete_history" label="Deleted by admins" value={t.deleted} hint="each with a reason and final hash" />
      </div>

      <div className="two-col">
        <section className="card">
          <div className="card-head">
            <h3>Deciding right now</h3>
            <Link to="/how-it-works" className="small">How the AI works →</Link>
          </div>
          <div className="versions">
            <div><span>Model</span><span className="small">{String(v.model?.file ?? 'not loaded')}</span></div>
            <div><span>Model SHA-256</span><Hash value={v.model?.sha256 as string | undefined} /></div>
            <div><span>Decision rules</span><span className="mono small">{v.rules_version}</span></div>
            <div><span>Pothole confirmed at</span><span className="small">{pct(v.rules.accept_conf as number)} (median of 3 frames)</span></div>
            <div><span>Ward boundaries</span><span className="mono small">{v.ward_data_version}</span></div>
            <div><span>Fake-photo check</span>
              <span className={`pill ${v.rules.antispoof ? 'pill-good' : 'pill-bad'}`}>
                <Icon name={v.rules.antispoof ? 'verified_user' : 'gpp_bad'} />{v.rules.antispoof ? 'On' : 'Off'}
              </span></div>
          </div>
          <p className="tiny faint" style={{ marginTop: 10 }}>A change to any of these gets a new version, so every past decision can be replayed against what decided it.</p>
        </section>

        <section className="card">
          <h3>Is every area served the same?</h3>
          <div className="table-wrap" style={{ border: 0 }}>
            <table className="grid">
              <thead><tr><th>Corporation</th><th className="num">Open</th><th className="num">Overdue</th><th className="num">Verified fixed</th><th className="num">Median days</th></tr></thead>
              <tbody>
                {ledger.fairness.map((f) => (
                  <tr key={f.corporation}>
                    <td className="cell-main">{f.corporation}</td>
                    <td className="num">{f.open}</td>
                    <td className={`num ${f.overdue ? 'bad' : ''}`}>{f.overdue}</td>
                    <td className="num">{f.verified_fixed}</td>
                    <td className="num">{f.median_days_to_verified_fix ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {stats.blocked_reasons.length > 0 && (
        <section className="card">
          <h3>Why reports were blocked or held</h3>
          {stats.blocked_reasons.map((r) => (
            <div key={r.key} className="bar-row" title={`${r.key}: ${r.count}`}>
              <span className="bar-label">{r.key}</span>
              <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.count / maxReason) * 100}%` }} /></span>
              <span className="bar-value">{r.count}</span>
            </div>
          ))}
        </section>
      )}

      {ledger.deleted.length > 0 && (
        <section className="card list-card">
          <div className="card-head" style={{ padding: '14px 14px 0', marginBottom: 10 }}>
            <h3>Deleted records</h3>
            <span className="tiny faint">Photos removed; the trail stays</span>
          </div>
          {ledger.deleted.map((d) => (
            <div key={d.report_ref} className="ledger-row">
              <div className="row"><span className="pill pill-muted"><Icon name="delete" />Deleted</span>{d.state && <StatePill state={d.state} />}</div>
              <span className="tiny faint">{ago(d.deleted_at)}</span>
              <div className="ledger-row-meta" style={{ gridColumn: '1 / -1' }}>
                <span>Reason: {d.reason}</span>
                <span>final record</span><Hash value={d.final_record_sha256} />
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card list-card">
        <div className="card-head" style={{ padding: '14px 14px 0', marginBottom: 10 }}>
          <h3>Latest evidence records</h3>
          <span className="tiny faint">No photos, device ids or exact locations</span>
        </div>
        {ledger.records.map((r) => (
          <div key={r.report_ref} className="ledger-row">
            <div className="row">
              <StatePill state={r.state} />
              {r.issue_status && <StatusPill status={r.issue_status} />}
              {r.appeal && <span className="pill pill-info"><Icon name="gavel" />Appeal {r.appeal}</span>}
            </div>
            <span className="tiny faint">{ago(r.received_at)}</span>
            <div className="ledger-row-meta" style={{ gridColumn: '1 / -1' }}>
              <span>{r.ward ?? (r.issue_id ? 'Outside GBA wards' : 'Not sent to an office')}</span>
              <span>confidence {pct(r.burst_score)}</span>
              <span className="mono">{r.rules_version ?? 'rules not versioned'}</span>
              <span>{r.record_intact ? '✓ intact' : '⚠ check failed'}{r.backfilled ? ' · created after the fact' : ''}</span>
              <Hash value={r.record_sha256} />
              {r.issue_id && <Link to={`/issue/${r.issue_id}`}>MRV record →</Link>}
            </div>
          </div>
        ))}
      </section>
    </main>
  )
}
