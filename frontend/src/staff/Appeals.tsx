import { useCallback, useEffect, useState } from 'react'
import { staff, type AppealRow, type ReportDetail } from '../api/client'
import { Empty, Icon, LiveChip, Meter, StatePill, Toast, useToast } from '../components/ui'
import { ago, pct, when } from '../lib/format'
import { useLive } from '../lib/live'
import { ReportPhotos } from './Drawers'

type Appeal = { status: string; note: string; at: string; decided_by?: string; reason?: string; decided_at?: string }

function AppealCard({ row, onDecided, notify }: { row: AppealRow; onDecided: () => void; notify: (m: string, t?: 'good' | 'bad') => void }) {
  const a = row.appeal as Appeal
  const [detail, setDetail] = useState<ReportDetail | null>(null)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    staff.report(row.id).then(setDetail).catch(() => setDetail(null))
  }, [row.id])

  async function decide(decision: 'overturn' | 'uphold') {
    setBusy(true)
    try {
      await staff.decide(row.id, decision, reason.trim())
      notify(decision === 'overturn' ? 'Report accepted: the pothole is now on record' : 'AI decision upheld')
      onDecided()
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not save the decision', 'bad')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="card appeal-card">
      <div className="spread">
        <div className="row">
          <span className={`pill ${a.status === 'pending' ? 'pill-info' : a.status === 'overturned' ? 'pill-good' : 'pill-muted'}`}>
            <Icon name="gavel" />{a.status === 'pending' ? 'Waiting for a decision' : a.status === 'overturned' ? 'Overturned: accepted' : 'Upheld'}
          </span>
          <span className="small faint">appealed {ago(a.at)} · report {row.id.slice(0, 8)}</span>
        </div>
        <a className="small" href={`https://www.openstreetmap.org/?mlat=${row.lat}&mlon=${row.lng}#map=19/${row.lat}/${row.lng}`} target="_blank" rel="noreferrer">
          <Icon name="location_on" size={16} /> {row.lat.toFixed(5)}, {row.lng.toFixed(5)}</a>
      </div>
      <div className="appeal-quote"><span className="tiny faint">Citizen says</span><br />“{a.note}”</div>
      <div className="row">
        <span className="small muted">AI decided</span><StatePill state={row.ai_state} />
        {row.state !== row.ai_state && <><span className="small muted">now</span><StatePill state={row.state} /></>}
        <span className="small muted">median confidence</span><strong className="small">{pct(row.burst_score)}</strong>
        <span className="small muted">photo trust</span><Meter value={row.trust_score} label="Trust" />
      </div>
      {(row.reject_reason || row.reasons.length > 0) && (
        <ul className="reasons small">{row.reject_reason && <li className="bad">{row.reject_reason}</li>}{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      )}
      {detail ? <ReportPhotos report={detail} /> : <div className="skeleton" style={{ height: 140 }} />}
      {a.status === 'pending' ? (
        <div className="stack">
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500}
                    placeholder="Reason for the record (required), e.g. pothole clearly visible on the road surface; safe to route to the ward office" />
          <div className="row">
            <button className="btn-teal" disabled={busy || reason.trim().length < 5} onClick={() => decide('overturn')}>
              <Icon name="check_circle" size={18} /> Accept the report (overturn the AI)
            </button>
            <button disabled={busy || reason.trim().length < 5} onClick={() => decide('uphold')}>
              <Icon name="do_not_disturb_on" size={18} /> Uphold the AI decision
            </button>
          </div>
          <p className="tiny faint">The decision and reason are added to the report's evidence record and shown to the citizen.</p>
        </div>
      ) : (
        <div className="card callout info small">
          Decided {when(a.decided_at)}{a.decided_by ? ` by ${a.decided_by}` : ''}: {a.reason}
        </div>
      )}
    </section>
  )
}

export default function Appeals() {
  const [rows, setRows] = useState<AppealRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [toast, notify] = useToast()
  const load = useCallback(() => {
    staff.appeals().then((r) => { setRows(r); setError(null) }).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useLive(load)
  const pending = rows?.filter((r) => (r.appeal as Appeal).status === 'pending').length ?? 0

  return (
    <div className="staff-page" style={{ maxWidth: 900 }}>
      <header className="page-head">
        <div>
          <h1>Appeals <LiveChip /></h1>
          <p className="small muted">Citizens who think the AI got it wrong. A person looks at the photos and decides, with a reason. {rows && `${pending} waiting.`}</p>
        </div>
      </header>
      {error && <div className="card callout bad small">{error}</div>}
      {!rows && <div className="skeleton" style={{ height: 260 }} />}
      {rows && rows.length === 0 && <div className="card"><Empty icon="gavel" title="No appeals yet">When a citizen appeals a "no pothole" or "held" decision, it appears here.</Empty></div>}
      {rows?.map((r) => <AppealCard key={r.id} row={r} onDecided={load} notify={notify} />)}
      <Toast toast={toast} />
    </div>
  )
}
