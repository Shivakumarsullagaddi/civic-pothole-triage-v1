import { useCallback, useEffect, useMemo, useState } from 'react'
import { admin, staff, type IssueRow } from '../api/client'
import Thumb from '../components/Thumb'
import { DeadlineBar, Empty, Icon, LiveChip, SeverityBadge, StatusPill, Toast, useToast } from '../components/ui'
import { useStaff } from '../lib/auth'
import { ago, when, wardLabel } from '../lib/format'
import { useLive } from '../lib/live'
import { IssueDrawer, ReportDrawer } from './Drawers'

const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 }
type Filter = 'all' | 'overdue' | 'escalated' | 'unverified' | 'claimed_fixed'
type Sort = 'deadline' | 'activity' | 'severity' | 'reports'
export type Open = { kind: 'issue' | 'report'; id: string } | null

export function matches(q: string, ...fields: (string | number | null | undefined)[]) {
  if (!q) return true
  const hay = fields.filter((f) => f != null).join(' ').toLowerCase()
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))
}

const isEscalated = (i: IssueRow) => i.escalation_level > 0 && i.status !== 'claimed_fixed'

export default function Queue() {
  const { user } = useStaff()
  const [issues, setIssues] = useState<IssueRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('deadline')
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Open>(null)
  const [toast, notify] = useToast()

  const load = useCallback(() => {
    staff.issues().then((i) => { setIssues(i); setError(null) }).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useLive(load)

  const counts = useMemo(() => {
    const l = issues ?? []
    return {
      all: l.length,
      overdue: l.filter((i) => i.overdue).length,
      escalated: l.filter(isEscalated).length,
      unverified: l.filter((i) => i.status === 'unverified').length,
      claimed_fixed: l.filter((i) => i.status === 'claimed_fixed').length,
    }
  }, [issues])

  const rows = useMemo(() => {
    const list = (issues ?? []).filter((i) => {
      if (filter === 'overdue' && !i.overdue) return false
      if (filter === 'escalated' && !isEscalated(i)) return false
      if ((filter === 'unverified' || filter === 'claimed_fixed') && i.status !== filter) return false
      return matches(query, i.ward_name, i.ward_no, i.corporation, i.authority_name, i.status, i.severity)
    })
    const t = (s: string | null | undefined) => (s ? new Date(s).getTime() : Infinity)
    // Potholes whose clock is running come first; "claimed fixed" (clock stopped) and
    // "unverified" (clock not started) sink below them.
    const tier = (i: IssueRow) => (i.status === 'claimed_fixed' ? 2 : i.status === 'unverified' ? 1 : 0)
    return [...list].sort((a, b) =>
      sort === 'deadline' ? tier(a) - tier(b) || t(a.due_at) - t(b.due_at)
        : sort === 'activity' ? t(b.last_activity_at) - t(a.last_activity_at)
          : sort === 'severity' ? (SEVERITY_RANK[b.severity ?? ''] ?? 0) - (SEVERITY_RANK[a.severity ?? ''] ?? 0)
            : b.report_count - a.report_count)
  }, [issues, filter, query, sort])

  async function escalateNow() {
    try {
      const r = await admin.escalate()
      notify(`${r.overdue} overdue · ${r.moved_up} moved up · ${r.at_top} already at the top`)
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Escalation failed', 'bad')
    }
  }

  const cards: { key: Filter; label: string; icon: string; tone: string; hint: string }[] = [
    { key: 'all', label: 'All open', icon: 'inbox', tone: '', hint: 'still on the books' },
    { key: 'overdue', label: 'Overdue', icon: 'timer_off', tone: 'bad', hint: 'past deadline right now' },
    { key: 'escalated', label: 'Escalated', icon: 'keyboard_double_arrow_up', tone: 'warn', hint: 'moved up a level, new deadline' },
    { key: 'unverified', label: 'Needs confirmation', icon: 'help', tone: 'info', hint: 'waiting for a 2nd report' },
    { key: 'claimed_fixed', label: 'Awaiting repair photo', icon: 'construction', tone: 'good', hint: 'fix claimed, clock stopped' },
  ]

  return (
    <div className="staff-page">
      <header className="page-head">
        <div>
          <h1>Work queue <LiveChip /></h1>
          <p className="small muted">Every pothole still open, deadline first. New reports and changes appear on their own.</p>
        </div>
        {user?.role === 'admin' && (
          <button onClick={escalateNow} title="Move overdue potholes up one level now (also runs every hour)">
            <Icon name="keyboard_double_arrow_up" size={18} /> Escalate overdue now
          </button>
        )}
      </header>
      {error && <div className="card callout bad small">{error}</div>}

      <div className="metric-cards" role="tablist" aria-label="Filter">
        {cards.map((c) => (
          <button key={c.key} role="tab" aria-selected={filter === c.key} className={`metric ${c.tone}${filter === c.key ? ' active' : ''}`} onClick={() => setFilter(c.key)}>
            <span className="metric-label"><Icon name={c.icon} />{c.label}</span>
            <span className="metric-value">{issues ? counts[c.key] : '…'}</span>
            <span className="metric-hint">{c.hint}</span>
          </button>
        ))}
      </div>

      <div className="toolbar">
        <label className="search"><Icon name="search" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search ward, corporation, office, status…" aria-label="Search" /></label>
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort">
          <option value="deadline">Deadline first</option>
          <option value="activity">Latest activity</option>
          <option value="severity">Most severe</option>
          <option value="reports">Most reports</option>
        </select>
        <span className="small faint">{rows.length} shown</span>
      </div>

      <div className="table-wrap">
        <table className="grid">
          <thead>
            <tr><th style={{ width: 72 }}>Photo</th><th>Status</th><th>Location</th><th>Deadline</th><th className="num">Reports</th><th>Last activity</th></tr>
          </thead>
          <tbody>
            {!issues && [0, 1, 2, 3].map((i) => <tr key={i}><td colSpan={6}><div className="skeleton" style={{ height: 40 }} /></td></tr>)}
            {rows.map((i) => (
              <tr key={i.id} tabIndex={0} className={`clickable${open?.kind === 'issue' && open.id === i.id ? ' selected' : ''}`}
                  onClick={() => setOpen({ kind: 'issue', id: i.id })} onKeyDown={(e) => e.key === 'Enter' && setOpen({ kind: 'issue', id: i.id })}>
                <td><Thumb reportId={i.latest_report_id} /></td>
                <td><div className="stack" style={{ gap: 4 }}><StatusPill status={i.status} /><SeverityBadge severity={i.severity} /></div></td>
                <td>
                  <div className="cell-main">{wardLabel(i)}</div>
                  <div className="cell-sub">{i.corporation ? `${i.corporation} · ` : ''}{i.authority_name ?? 'no office'}</div>
                </td>
                <td><DeadlineBar opened={i.opened_at} due={i.due_at} overdue={i.overdue} status={i.status} /></td>
                <td className="num"><strong>{i.report_count}</strong></td>
                <td title={when(i.last_activity_at)}>{ago(i.last_activity_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {issues && rows.length === 0 && <Empty icon="task_alt" title="Nothing here">{query || filter !== 'all' ? 'Try clearing the search or filter.' : 'No open potholes.'}</Empty>}
      </div>

      {open?.kind === 'issue' && (
        <IssueDrawer id={open.id} onClose={() => setOpen(null)} onChanged={load} onOpenReport={(id) => setOpen({ kind: 'report', id })} notify={notify} />
      )}
      {open?.kind === 'report' && (
        <ReportDrawer id={open.id} onClose={() => setOpen(null)} onOpenIssue={(id) => setOpen({ kind: 'issue', id })} onChanged={load} notify={notify} />
      )}
      <Toast toast={toast} />
    </div>
  )
}
