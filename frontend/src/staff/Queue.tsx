import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { admin, staff, type IssueRow } from '../api/client'
import Thumb from '../components/Thumb'
import { DeadlineBar, Empty, Icon, LiveChip, SeverityBadge, StatusPill, Toast, useToast } from '../components/ui'
import { useStaff } from '../lib/auth'
import { ago, directionsUrl, when, wardLabel } from '../lib/format'
import { notifyLocalChange, useLive } from '../lib/live'
import { useCompact } from '../lib/useMedia'
import { IssueDrawer, ReportDrawer } from './Drawers'

const SEVERITY_RANK: Record<string, number> = { critical: 4, high: 3, medium: 2, low: 1 }
type Filter = 'all' | 'overdue' | 'escalated' | 'unverified' | 'claimed_fixed'
type Sort = 'deadline' | 'nearest' | 'activity' | 'severity' | 'reports'
type Here = { lat: number; lng: number }
export type Open = { kind: 'issue' | 'report'; id: string } | null

export function matches(q: string, ...fields: (string | number | null | undefined)[]) {
  if (!q) return true
  const hay = fields.filter((f) => f != null).join(' ').toLowerCase()
  return q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))
}

const isEscalated = (i: IssueRow) => i.escalation_level > 0 && i.status !== 'claimed_fixed'

/** Straight-line distance in metres (haversine). */
function metres(a: Here, b: Here): number {
  const r = Math.PI / 180
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2
    + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}
const distText = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`)

const CAN_ACK = ['open', 'escalated', 'reopened']
const directions = (i: { lat: number; lng: number }) => directionsUrl(i.lat, i.lng)

function IssueCard({ i, here, selected, busy, onOpen, onAck }: {
  i: IssueRow; here: Here | null; selected: boolean; busy: boolean; onOpen: () => void; onAck: () => void
}) {
  return (
    <article className={`w-card${i.overdue ? ' overdue' : ''}${selected ? ' selected' : ''}`}>
    <button className="w-main" onClick={onOpen} aria-label={`Open pothole: ${wardLabel(i)}`}>
      <Thumb reportId={i.latest_report_id} size={64} />
      <span className="w-body">
        <span className="w-title">{wardLabel(i)}</span>
        <span className="w-sub">{i.corporation ? `${i.corporation} · ` : ''}{i.authority_name ?? 'no office'}</span>
        <span className="w-pills"><StatusPill status={i.status} />{i.severity && <SeverityBadge severity={i.severity} />}</span>
        <DeadlineBar opened={i.opened_at} due={i.due_at} overdue={i.overdue} status={i.status} />
        <span className="w-foot">
          <span><Icon name="photo_camera" />{i.report_count} {i.report_count === 1 ? 'report' : 'reports'}</span>
          <span title={when(i.last_activity_at)}><Icon name="schedule" />{ago(i.last_activity_at)}</span>
          {here && <span><Icon name="near_me" />{distText(metres(here, i))}</span>}
        </span>
      </span>
    </button>
    <div className="w-actions">
      <a className="btn btn-sm" href={directions(i)} target="_blank" rel="noreferrer"><Icon name="directions" size={18} />Directions</a>
      {CAN_ACK.includes(i.status) && (
        <button className="btn-sm btn-tonal" disabled={busy} onClick={onAck} title="Tell the citizen the office has seen it (shown on the public record)">
          <Icon name="visibility" size={18} />{busy ? 'Saving…' : 'Acknowledge'}
        </button>
      )}
    </div>
    </article>
  )
}

export default function Queue() {
  const { user } = useStaff()
  const [issues, setIssues] = useState<IssueRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('all')
  const [sort, setSort] = useState<Sort>('deadline')
  const [query, setQuery] = useState('')
  const [params, setParams] = useSearchParams()
  const linked = params.get('open')?.startsWith('pothole:') ? params.get('open')!.slice(8) : null
  const [open, setOpenState] = useState<Open>(linked ? { kind: 'issue', id: linked } : null)
  // The open pothole is part of the URL, so a link (e.g. from a citizen's e-mail) opens it directly.
  const setOpen = useCallback((o: Open) => {
    setOpenState(o)
    setParams(o?.kind === 'issue' ? { open: `pothole:${o.id}` } : {}, { replace: true })
  }, [setParams])
  const [toast, notify] = useToast()
  const [here, setHere] = useState<Here | null>(null)
  const [acking, setAcking] = useState<string | null>(null)
  const office = user?.authority_name ?? null
  const [mine, setMine] = useState(true) // officers start with their own office's potholes

  async function acknowledge(i: IssueRow) {
    setAcking(i.id)
    try {
      await staff.act(i.id, 'acknowledge', null)
      notify(`Acknowledged: ${wardLabel(i)}`)
      load()
      notifyLocalChange()
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Could not acknowledge', 'bad')
    } finally {
      setAcking(null)
    }
  }
  const compact = useCompact()

  function chooseSort(next: Sort) {
    if (next !== 'nearest' || here) return setSort(next)
    if (!('geolocation' in navigator)) return notify('This device cannot share its location', 'bad')
    setSort('nearest')
    navigator.geolocation.getCurrentPosition(
      (p) => setHere({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => { setSort('deadline'); notify('Location not shared, so the queue stays deadline first', 'bad') },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
    )
  }

  const load = useCallback(() => {
    staff.issues().then((i) => { setIssues(i); setError(null) }).catch((e: Error) => setError(e.message))
  }, [])
  useEffect(load, [load])
  useLive(load)

  const counts = useMemo(() => {
    const l = (issues ?? []).filter((i) => !(office && mine) || i.authority_name === office)
    return {
      all: l.length,
      overdue: l.filter((i) => i.overdue).length,
      escalated: l.filter(isEscalated).length,
      unverified: l.filter((i) => i.status === 'unverified').length,
      claimed_fixed: l.filter((i) => i.status === 'claimed_fixed').length,
    }
  }, [issues, office, mine])

  const rows = useMemo(() => {
    const list = (issues ?? []).filter((i) => {
      if (office && mine && i.authority_name !== office) return false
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
      sort === 'deadline' || (sort === 'nearest' && !here) ? tier(a) - tier(b) || t(a.due_at) - t(b.due_at)
        : sort === 'nearest' ? metres(here!, a) - metres(here!, b)
        : sort === 'activity' ? t(b.last_activity_at) - t(a.last_activity_at)
          : sort === 'severity' ? (SEVERITY_RANK[b.severity ?? ''] ?? 0) - (SEVERITY_RANK[a.severity ?? ''] ?? 0)
            : b.report_count - a.report_count)
  }, [issues, filter, query, sort, here, office, mine])

  async function escalateNow() {
    try {
      const r = await admin.escalate()
      notify(`${r.overdue} overdue · ${r.moved_up} moved up · ${r.at_top} already at the top`)
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Escalation failed', 'bad')
    }
  }

  const cards: { key: Filter; label: string; icon: string; tone: string; hint: string }[] = [
    { key: 'all', label: 'All active', icon: 'inbox', tone: '', hint: 'open, waiting or awaiting a repair photo' },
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
          {office && (
            <div className="office-scope">
              <span className="pill pill-info"><Icon name="account_balance" />{office}</span>
              <div className="seg" role="tablist" aria-label="Which potholes">
                <button role="tab" aria-selected={mine} className={mine ? 'active' : ''} onClick={() => setMine(true)}>My office</button>
                <button role="tab" aria-selected={!mine} className={!mine ? 'active' : ''} onClick={() => setMine(false)}>All wards</button>
              </div>
            </div>
          )}
        </div>
        {user?.role === 'admin' && (
          <button onClick={escalateNow} title="Move overdue potholes up one level now (also runs every hour)">
            <Icon name="keyboard_double_arrow_up" size={18} /> Escalate overdue now
          </button>
        )}
      </header>
      {error && <div className="card callout bad small">{error}</div>}

      <div className="metric-cards fade-x" role="tablist" aria-label="Filter">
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
        <select value={sort} onChange={(e) => chooseSort(e.target.value as Sort)} aria-label="Sort">
          <option value="deadline">Deadline first</option>
          <option value="nearest">Nearest first</option>
          <option value="activity">Latest activity</option>
          <option value="severity">Most severe</option>
          <option value="reports">Most reports</option>
        </select>
        <button className={`btn-sm${sort === 'nearest' ? ' btn-tonal' : ''}`} aria-pressed={sort === 'nearest'}
                onClick={() => chooseSort(sort === 'nearest' ? 'deadline' : 'nearest')} title="Sort by distance from you (asks for your location once)">
          <Icon name="near_me" size={18} />Nearest
        </button>
        <span className="small faint">{rows.length} shown</span>
      </div>

      {compact ? (
        <div className="w-list">
          {!issues && [0, 1, 2].map((k) => <div key={k} className="skeleton" style={{ height: 132, borderRadius: 14 }} />)}
          {rows.map((i) => (
            <IssueCard key={i.id} i={i} here={sort === 'nearest' ? here : null} selected={open?.kind === 'issue' && open.id === i.id}
                       busy={acking === i.id} onOpen={() => setOpen({ kind: 'issue', id: i.id })} onAck={() => acknowledge(i)} />
          ))}
          {issues && rows.length === 0 && <div className="card"><Empty icon="task_alt" title="Nothing here">{query || filter !== 'all' ? 'Try clearing the search or filter.' : 'No open potholes.'}</Empty></div>}
        </div>
      ) : (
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
                  <div className="cell-sub">{i.corporation ? `${i.corporation} · ` : ''}{i.authority_name ?? 'no office'}{sort === 'nearest' && here ? ` · ${distText(metres(here, i))} away` : ''}</div>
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
      )}

      {open?.kind === 'issue' && (
        <IssueDrawer id={open.id} onClose={() => setOpen(null)} onChanged={load} onOpenReport={(id) => setOpen({ kind: 'report', id })} notify={notify}
                     onNext={(() => {
                       const k = rows.findIndex((r) => r.id === open.id)
                       const n = rows[k + 1] ?? (k === -1 ? rows[0] : undefined)
                       return n ? () => setOpen({ kind: 'issue', id: n.id }) : undefined
                     })()} />
      )}
      {open?.kind === 'report' && (
        <ReportDrawer id={open.id} onClose={() => setOpen(null)} onOpenIssue={(id) => setOpen({ kind: 'issue', id })} onChanged={load} notify={notify} />
      )}
      <Toast toast={toast} />
    </div>
  )
}
