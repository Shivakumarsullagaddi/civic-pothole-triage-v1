import { useCallback, useEffect, useState } from 'react'
import { staff, type AppealRow, type ReportDetail } from '../api/client'
import { Empty, Icon, LiveChip, Meter, StatePill, Toast, useToast } from '../components/ui'
import { ago, pct, when } from '../lib/format'
import { notifyLocalChange, useLive } from '../lib/live'
import { ReportPhotos } from './Drawers'

type Appeal = { status: string; note: string; at: string; decided_by?: string; reason?: string; decided_at?: string }
type View = 'pending' | 'decided'

// One tap fills a common reason; the person can still edit it.
const QUICK_REASONS = ['Pothole clearly visible on the road', 'Road marking, patch or shadow, not a pothole', 'Photo too unclear to decide']
/** Staff are shown by the name part of their sign-in, never a full e-mail address. */
const staffName = (who: string) => who.split('@')[0]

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
      notifyLocalChange()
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
      <div className="appeal-facts">
        <div><span>AI decided</span><StatePill state={row.ai_state} /></div>
        {row.state !== row.ai_state && <div><span>Now</span><StatePill state={row.state} /></div>}
        <div><span>Median confidence</span><strong>{pct(row.burst_score)}</strong></div>
        <div><span>Photo trust</span><Meter value={row.trust_score} label="Photo trust" /></div>
      </div>
      {(row.reject_reason || row.reasons.length > 0) && (
        <ul className="reasons small">{row.reject_reason && <li className="bad">{row.reject_reason}</li>}{row.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
      )}
      {detail ? <ReportPhotos report={detail} /> : <div className="skeleton" style={{ height: 140 }} />}
      {a.status === 'pending' ? (
        <div className="stack">
          <div className="chips">
            {QUICK_REASONS.map((q) => <button key={q} type="button" className="btn-sm" onClick={() => setReason(q)}>{q}</button>)}
          </div>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500}
                    placeholder="Reason for the record (required), e.g. pothole clearly visible on the road surface; safe to route to the ward office" />
          <div className="appeal-actions">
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
          Decided {when(a.decided_at)}{a.decided_by ? ` by ${staffName(a.decided_by)}` : ''}: {a.reason}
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
  const [view, setView] = useState<View>('pending')
  const shown = (rows ?? []).filter((r) => ((r.appeal as Appeal).status === 'pending') === (view === 'pending'))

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
      {rows && rows.length > 0 && (
        <div className="toolbar">
          <div className="seg" role="tablist" aria-label="Appeals">
            <button role="tab" aria-selected={view === 'pending'} className={view === 'pending' ? 'active' : ''} onClick={() => setView('pending')}>
              Waiting <span className="faint">&nbsp;{pending}</span></button>
            <button role="tab" aria-selected={view === 'decided'} className={view === 'decided' ? 'active' : ''} onClick={() => setView('decided')}>
              Decided <span className="faint">&nbsp;{rows.length - pending}</span></button>
          </div>
        </div>
      )}
      {rows && rows.length === 0 && <div className="card"><Empty icon="gavel" title="No appeals yet">When a citizen appeals a "no pothole" or "held" decision, it appears here.</Empty></div>}
      {rows && rows.length > 0 && shown.length === 0 && (
        <div className="card"><Empty icon="task_alt" title={view === 'pending' ? 'Nothing waiting' : 'Nothing decided yet'}>{view === 'pending' ? 'Every appeal has a decision.' : ''}</Empty></div>
      )}
      {shown.map((r) => <AppealCard key={r.id} row={r} onDecided={load} notify={notify} />)}
      <Toast toast={toast} />
    </div>
  )
}
