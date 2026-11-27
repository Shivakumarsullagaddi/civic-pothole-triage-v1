import { useCallback, useEffect, useMemo, useState } from 'react'
import { staff, type ReportRow } from '../api/client'
import Thumb from '../components/Thumb'
import { Empty, Icon, LiveChip, Meter, StatePill, StatusPill, Toast, useToast } from '../components/ui'
import { ago, when } from '../lib/format'
import { useLive } from '../lib/live'
import { useCompact } from '../lib/useMedia'
import { IssueDrawer, ReportDrawer } from './Drawers'
import { matches, type Open } from './Queue'

function ReportCard({ r, selected, onOpen }: { r: ReportRow; selected: boolean; onOpen: () => void }) {
  return (
    <article className={`w-card${selected ? ' selected' : ''}`}>
    <button className="w-main" onClick={onOpen}>
      <Thumb reportId={r.id} frames={r.frame_count} size={64} />
      <span className="w-body">
        <span className="w-title">{r.ward_name ? `Ward ${r.ward_no} ${r.ward_name}` : 'Outside GBA wards'}</span>
        <span className="w-pills"><StatePill state={r.state} /><span className="w-trust">Photo trust <Meter value={r.trust_score} label="Photo trust" /></span></span>
        {r.reasons[0] && <span className="w-sub" title={r.reasons.join(', ')}>{r.reasons[0]}</span>}
        <span className="w-foot">
          <span title={when(r.received_at)}><Icon name="schedule" />{ago(r.received_at)}</span>
          <span><Icon name={r.capture_source === 'camera' ? 'photo_camera' : 'photo_library'} />{r.capture_source === 'camera' ? 'live camera' : 'gallery'}</span>
          <span><Icon name="crop_free" />{r.boxes} {r.boxes === 1 ? 'box' : 'boxes'}</span>
          {r.issue_status && <span><Icon name="place" />pothole {r.issue_status.replace(/_/g, ' ')}</span>}
        </span>
      </span>
    </button>
    </article>
  )
}

const STATES: [string, string][] = [['all', 'All'], ['accepted', 'Accepted'], ['needs_review', 'Held'], ['no_damage', 'No pothole'], ['rejected', 'Not accepted']]

export default function Reports() {
  const [reports, setReports] = useState<ReportRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [state, setState] = useState('all')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Open>(null)
  const [toast, notify] = useToast()
  const compact = useCompact()

  const load = useCallback(() => {
    staff.reports(300).then((r) => { setReports(r); setError(null) }).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useLive(load)

  const rows = useMemo(() => (reports ?? []).filter((r) => (state === 'all' || r.state === state)
    && matches(query, r.ward_name, r.ward_no, r.corporation, r.state, r.capture_source, ...r.reasons)), [reports, state, query])

  return (
    <div className="staff-page">
      <header className="page-head">
        <div>
          <h1>Reports <LiveChip /></h1>
          <p className="small muted">Every citizen report as it arrives, with the AI decision and its evidence record. Open one to replay it.</p>
        </div>
      </header>
      {error && <div className="card callout bad small">{error}</div>}
      <div className="toolbar">
        <div className="seg fade-x" role="tablist">
          {STATES.map(([k, label]) => (
            <button key={k} className={state === k ? 'active' : ''} onClick={() => setState(k)}>
              {label}{reports && <span className="faint">&nbsp;{k === 'all' ? reports.length : reports.filter((r) => r.state === k).length}</span>}
            </button>
          ))}
        </div>
        <label className="search"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ward, reason…" aria-label="Search" /></label>
      </div>
      {compact ? (
        <div className="w-list">
          {!reports && [0, 1, 2].map((k) => <div key={k} className="skeleton" style={{ height: 116, borderRadius: 14 }} />)}
          {rows.map((r) => (
            <ReportCard key={r.id} r={r} selected={open?.kind === 'report' && open.id === r.id} onOpen={() => setOpen({ kind: 'report', id: r.id })} />
          ))}
          {reports && rows.length === 0 && <div className="card"><Empty title="No reports match" /></div>}
        </div>
      ) : (
      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th style={{ width: 72 }}>Photo</th><th>Received</th><th>AI decision</th><th>Photo trust</th><th className="num">Boxes</th><th>Location</th><th>Pothole</th></tr>
          </thead>
          <tbody>
            {!reports && [0, 1, 2, 3].map((i) => <tr key={i}><td colSpan={7}><div className="skeleton" style={{ height: 40 }} /></td></tr>)}
            {rows.map((r) => (
              <tr key={r.id} tabIndex={0} className={`clickable${open?.kind === 'report' && open.id === r.id ? ' selected' : ''}`}
                  onClick={() => setOpen({ kind: 'report', id: r.id })} onKeyDown={(e) => e.key === 'Enter' && setOpen({ kind: 'report', id: r.id })}>
                <td><Thumb reportId={r.id} frames={r.frame_count} /></td>
                <td title={when(r.received_at)}>
                  <div className="cell-main">{ago(r.received_at)}</div>
                  <div className="cell-sub">{r.capture_source === 'camera' ? 'live camera' : 'gallery upload'}</div>
                </td>
                <td>
                  <StatePill state={r.state} />
                  {r.reasons[0] && <div className="cell-sub clip" title={r.reasons.join('\n')}>{r.reasons[0]}</div>}
                </td>
                <td><Meter value={r.trust_score} label="Trust" /></td>
                <td className="num">{r.boxes}</td>
                <td>
                  <div className="cell-main">{r.ward_name ? `Ward ${r.ward_no} ${r.ward_name}` : '—'}</div>
                  <div className="cell-sub">{r.corporation ?? ''}</div>
                </td>
                <td>{r.issue_status ? <StatusPill status={r.issue_status} /> : <span className="faint small">none</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {reports && rows.length === 0 && <Empty title="No reports match" />}
      </div>
      )}
      {open?.kind === 'report' && (
        <ReportDrawer id={open.id} onClose={() => setOpen(null)} onOpenIssue={(id) => setOpen({ kind: 'issue', id })} onChanged={load} notify={notify} />
      )}
      {open?.kind === 'issue' && (
        <IssueDrawer id={open.id} onClose={() => setOpen(null)} onChanged={load} onOpenReport={(id) => setOpen({ kind: 'report', id })} notify={notify} />
      )}
      <Toast toast={toast} />
    </div>
  )
}
