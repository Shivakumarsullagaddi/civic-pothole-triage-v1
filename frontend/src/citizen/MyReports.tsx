import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ReportOut } from '../api/client'
import { Empty, Icon, STATE_INFO, StatusPill } from '../components/ui'
import { useCitizen } from '../lib/citizen'
import { deviceId } from '../lib/device'
import { ago } from '../lib/format'
import { t, tk } from '../lib/i18n'
import { authMessage } from '../lib/firebase'
import { useLive } from '../lib/live'

const APPEAL: Record<string, string> = { pending: tk('appeal waiting'), overturned: tk('appeal accepted'), upheld: tk('appeal not accepted') }

export default function MyReports() {
  const { user, available, signIn } = useCitizen()
  const [reports, setReports] = useState<ReportOut[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    api.myReports(deviceId()).then((r) => { setReports(r); setError(null) }).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load, user])
  useLive(load)

  return (
    <main className="c-main">
      <div className="c-page-head">
        <h1>{t('My reports')}</h1>
        <p className="muted small">{t('Every report you sent and what happened to it. Updates appear here on their own.')}</p>
      </div>

      {available && !user && (
        <div className="card signin-card">
          <Icon name="devices" size={28} />
          <div style={{ flex: 1 }}>
            <strong>{t('See your reports on every device')}</strong>
            <div className="small muted">{t('Optional. Without signing in, this list shows reports from this browser.')}</div>
            {error && <div className="small bad">{error}</div>}
          </div>
          <button className="btn-tonal btn-sm" onClick={() => signIn().catch((e) => setError(authMessage(e)))}>{t('Sign in with Google')}</button>
        </div>
      )}

      {!reports && !error && <div className="skeleton" style={{ height: 220 }} />}
      {reports && reports.length === 0 && (
        <div className="card">
          <Empty icon="add_a_photo" title={t('No reports yet')}>
            <Link to="/report">{t('Report your first pothole →')}</Link>
          </Empty>
        </div>
      )}
      {reports && reports.length > 0 && (
        <div className="card list-card">
          {reports.map((r) => {
            const s = STATE_INFO[r.state] ?? STATE_INFO.received
            const appeal = (r.appeal as { status?: string } | null)?.status
            const body = (
              <>
                <span className={`report-item-icon ${s.tone}`}><Icon name={s.icon} fill /></span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 500 }}>{r.ward_name ?? (r.issue_id ? t('Outside GBA wards') : (r.state === 'rejected' && r.reject_reason) ? r.reject_reason : t(s.label))}</div>
                  <div className="small muted">
                    {ago(r.received_at)} · {t(s.label)}
                    {appeal && ` · ${t(APPEAL[appeal] ?? appeal)}`}
                  </div>
                </div>
                {r.issue_status ? <StatusPill status={r.issue_status} /> : r.issue_id ? <Icon name="chevron_right" className="faint" /> : null}
              </>
            )
            return r.issue_id
              ? <Link key={r.id} className="report-item" to={`/issue/${r.issue_id}`}>{body}</Link>
              : <div key={r.id} className="report-item">{body}</div>
          })}
        </div>
      )}
      <p className="tiny faint">{t('Photos are shared only with the responsible office. They are never published.')}</p>
    </main>
  )
}
