import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Ledger, type Stats } from '../api/client'
import { Hash, Icon, StatePill, StatusPill } from '../components/ui'
import { ago, corporationName, pct, reasonLabel, when } from '../lib/format'
import { t } from '../lib/i18n'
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

  const tot = ledger.totals
  const v = ledger.versions
  const maxReason = Math.max(1, ...stats.blocked_reasons.map((r) => r.count))
  const intact = ledger.records.filter((r) => r.record_intact).length

  return (
    <main className="c-main wide">
      <div className="c-page-head">
        <h1>{t('MRV ledger')}</h1>
        <p className="muted small">
          {t('Every report is Measured, Reported to an office and Verified after repair. Each decision has a sealed evidence record: the photo hashes, the exact model and rules, and the result.')}
          {' '}{t('Updated live')} · {when(ledger.generated_at)}
        </p>
      </div>

      <div className="tiles">
        <Tile icon="receipt_long" label={t('Evidence records')} value={tot.records} hint={intact === ledger.records.length ? t('latest {n} all intact', { n: intact }) : t('{n} of latest {m} intact', { n: intact, m: ledger.records.length })} />
        <Tile icon="error" label={t('Open potholes')} value={stats.open_issues} hint={t('{n} past deadline', { n: stats.overdue_issues })} />
        <Tile icon="keyboard_double_arrow_up" label={t('Escalated')} value={stats.escalated_issues} />
        <Tile icon="verified" label={t('Verified repairs')} value={stats.verified_fixed}
              hint={stats.median_days_to_verified_fix != null ? t('median {n} days', { n: stats.median_days_to_verified_fix }) : undefined} tone="good" />
        <Tile icon="replay" label={t('Falsely closed')} value={stats.falsely_closed} tone="bad" />
        <Tile icon="shield" label={t('Fakes blocked')} value={stats.fakes_blocked} hint={t('{n} held for confirmation', { n: tot.held })} />
        <Tile icon="gavel" label={t('Appeals')} value={tot.appeals_pending + tot.appeals_overturned + tot.appeals_upheld}
              hint={t('{n} AI decisions overturned by staff', { n: tot.appeals_overturned })} />
        <Tile icon="delete_history" label={t('Deleted by admins')} value={tot.deleted} hint={t('each with a reason and final hash')} />
      </div>

      <div className="two-col">
        <section className="card">
          <div className="card-head">
            <h3>{t('Deciding right now')}</h3>
            <Link to="/how-it-works" className="small">{t('How the AI works →')}</Link>
          </div>
          <div className="versions">
            <div><span>{t('Model')}</span><span className="small">{String(v.model?.file ?? t('not loaded'))}</span></div>
            <div><span>{t('Model SHA-256')}</span><Hash value={v.model?.sha256 as string | undefined} /></div>
            <div><span>{t('Decision rules')}</span><span className="mono small">{v.rules_version}</span></div>
            <div><span>{t('Pothole confirmed at')}</span><span className="small">{t('{p} (median of 3 frames)', { p: pct(v.rules.accept_conf as number) })}</span></div>
            <div><span>{t('Ward boundaries')}</span><span className="mono small">{v.ward_data_version}</span></div>
            <div><span>{t('Fake-photo check')}</span>
              <span className={`pill ${v.rules.antispoof ? 'pill-good' : 'pill-bad'}`}>
                <Icon name={v.rules.antispoof ? 'verified_user' : 'gpp_bad'} />{v.rules.antispoof ? t('On') : t('Off')}
              </span></div>
          </div>
          <p className="tiny faint" style={{ marginTop: 10 }}>{t('A change to any of these gets a new version, so every past decision can be replayed against what decided it.')}</p>
        </section>

        <section className="card">
          <h3>{t('Is every area served the same?')}</h3>
          <div className="table-wrap" style={{ border: 0 }}>
            <table className="grid stack-phone two-up">
              <thead><tr><th>{t('Corporation')}</th><th className="num">{t('Open')}</th><th className="num">{t('Overdue')}</th><th className="num">{t('Verified fixed')}</th><th className="num">{t('Median days')}</th></tr></thead>
              <tbody>
                {ledger.fairness.map((f) => (
                  <tr key={f.corporation}>
                    <td className="cell-main">{corporationName(f.corporation)}</td>
                    <td className="num" data-label={t('Open')}>{f.open}</td>
                    <td className={`num ${f.overdue ? 'bad' : ''}`} data-label={t('Overdue')}>{f.overdue}</td>
                    <td className="num" data-label={t('Verified fixed')}>{f.verified_fixed}</td>
                    <td className="num" data-label={t('Median days')}>{f.median_days_to_verified_fix ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {stats.blocked_reasons.length > 0 && (
        <section className="card">
          <h3>{t('Why reports were blocked or held')}</h3>
          {stats.blocked_reasons.map((r) => (
            <div key={r.key} className="bar-row" title={`${r.key}: ${r.count}`}>
              <span className="bar-label">{reasonLabel(r.key)}</span>
              <span className="bar-track"><span className="bar-fill" style={{ width: `${(r.count / maxReason) * 100}%` }} /></span>
              <span className="bar-value">{r.count}</span>
            </div>
          ))}
        </section>
      )}

      {ledger.deleted.length > 0 && (
        <section className="card list-card">
          <div className="card-head" style={{ padding: '14px 14px 0', marginBottom: 10 }}>
            <h3>{t('Deleted records')}</h3>
            <span className="tiny faint">{t('Photos removed; the trail stays')}</span>
          </div>
          {ledger.deleted.map((d) => (
            <div key={d.report_ref} className="ledger-row">
              <div className="row"><span className="pill pill-muted"><Icon name="delete" />{t('Deleted')}</span>{d.state && <StatePill state={d.state} />}</div>
              <span className="tiny faint">{ago(d.deleted_at)}</span>
              <div className="ledger-row-meta" style={{ gridColumn: '1 / -1' }}>
                <span>{t('Reason')}: {d.reason}</span>
                <span>{t('final record')}</span><Hash value={d.final_record_sha256} />
              </div>
            </div>
          ))}
        </section>
      )}

      <section className="card list-card">
        <div className="card-head" style={{ padding: '14px 14px 0', marginBottom: 10 }}>
          <h3>{t('Latest evidence records')}</h3>
          <span className="tiny faint">{t('No photos, device ids or exact locations')}</span>
        </div>
        {ledger.records.map((r) => (
          <div key={r.report_ref} className="ledger-row">
            <div className="row">
              {r.repair_check === 'verified_fixed'
                ? <span className="pill pill-good"><Icon name="check_circle" fill />{t('Road clear: repair verified')}</span>
                : <StatePill state={r.state} />}
              {r.issue_status && <StatusPill status={r.issue_status} />}
              {r.appeal && <span className="pill pill-info"><Icon name="gavel" />{t(r.appeal === 'pending' ? 'appeal waiting' : r.appeal === 'overturned' ? 'appeal accepted' : r.appeal === 'upheld' ? 'appeal not accepted' : 'Appeals')}</span>}
            </div>
            <span className="tiny faint">{ago(r.received_at)}</span>
            <div className="ledger-row-meta" style={{ gridColumn: '1 / -1' }}>
              <span>{r.ward ?? (r.issue_id ? t('Outside GBA wards') : t('Not sent to an office'))}</span>
              <span>{r.repair_check === 'verified_fixed' ? t('no pothole detected') : t('confidence {p}', { p: pct(r.burst_score) })}</span>
              <span className="mono">{r.rules_version ?? t('rules not versioned')}</span>
              <span>{r.record_intact ? t('✓ intact') : t('⚠ check failed')}{r.backfilled ? ` · ${t('created after the fact')}` : ''}</span>
              <Hash value={r.record_sha256} />
              {r.issue_id && <Link to={`/issue/${r.issue_id}`}>{t('MRV record →')}</Link>}
            </div>
          </div>
        ))}
      </section>
    </main>
  )
}
