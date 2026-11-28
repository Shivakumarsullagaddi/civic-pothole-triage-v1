import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { admin, staff, type AuthorityIssue, type Evidence, type Replay, type ReportDetail, type StatusAction } from '../api/client'
import { useAsk } from '../components/Ask'
import BoxedPhotos, { type PhotoFrame } from '../components/BoxedPhotos'
import { forgetPhotos, loadPhoto } from '../components/Thumb'
import { DeadlineBar, Hash, Icon, Meter, SeverityBadge, StatePill, StatusPill, Timeline } from '../components/ui'
import { useStaff } from '../lib/auth'
import { ago, directionsUrl, pct, when, wardLabel } from '../lib/format'
import { notifyLocalChange, useLive } from '../lib/live'
import { useMedia } from '../lib/useMedia'

type Notify = (msg: string, tone?: 'good' | 'bad') => void
type ReportLike = { id: string; frame_count: number; frames: { width: number; height: number; boxes: PhotoFrame['boxes'] }[]; best_frame?: number | null }

/** All photos of one report with their detected boxes. Admins can delete single photos. */
export function ReportPhotos({ report, onChanged, notify }: { report: ReportLike; onChanged?: () => void; notify?: Notify }) {
  const { user } = useStaff()
  const [urls, setUrls] = useState<string[] | null>(null)
  const [original, setOriginal] = useState(false)
  const [dialog, ask] = useAsk()
  useEffect(() => {
    let alive = true
    Promise.all(Array.from({ length: report.frame_count }, (_, i) => loadPhoto(report.id, i, original)))
      .then((list) => alive && setUrls(list))
      .catch(() => alive && setUrls([]))
    return () => {
      alive = false
    }
  }, [report.id, report.frame_count, original])
  if (!urls) return <div className="skeleton" style={{ height: 160 }} />
  if (!urls.length) return <p className="small faint">No photos stored.</p>
  const frames: PhotoFrame[] = urls.map((url, i) => ({
    url, width: report.frames[i]?.width ?? 0, height: report.frames[i]?.height ?? 0, boxes: report.frames[i]?.boxes ?? [],
  }))
  async function deletePhoto(index: number) {
    const ok = await ask({ title: `Delete photo ${index + 1}?`, danger: true, input: 'none', confirm: 'Delete photo',
      message: 'The photo is removed permanently. The evidence record keeps a note that it was deleted, and by whom.' })
    if (ok === null) return
    try {
      await admin.deletePhoto(report.id, index)
      forgetPhotos(report.id)
      notify?.('Photo deleted')
      onChanged?.()
    } catch (e) {
      notify?.(e instanceof Error ? e.message : 'Delete failed', 'bad')
    }
  }
  return (
    <div className="stack" style={{ gap: 8 }}>
      <div className="spread tiny">
        <span className="faint">
          <Icon name={original ? 'visibility' : 'blur_on'} size={14} />{' '}
          {original ? 'Unblurred originals (admin view, logged in the evidence record)' : 'Faces and number plates are blurred automatically. It can miss some.'}
        </span>
        {user?.role === 'admin' && (
          <button className="link-btn tiny" onClick={() => setOriginal((v) => !v)}>
            {original ? 'Back to blurred' : 'Show originals (logged)'}
          </button>
        )}
      </div>
      <BoxedPhotos frames={frames} bestFrame={report.best_frame} onDelete={user?.role === 'admin' && onChanged ? deletePhoto : undefined} />
      {dialog}
    </div>
  )
}

export function Drawer({ title, subtitle, onClose, tabs, tab, setTab, header, footer, children }: {
  title: string
  subtitle?: ReactNode
  onClose: () => void
  tabs: string[]
  tab: string
  setTab: (t: string) => void
  header?: ReactNode
  footer?: ReactNode // phone: actions pinned at the bottom, reachable on every tab
  children: ReactNode
}) {
  const phone = useMedia('(max-width: 599px)')
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={title}>
        <header className="drawer-head">
          <div className="drawer-title-row">
            <div>
              <h2 className="drawer-title">{title}</h2>
              {subtitle && <div className="drawer-sub">{subtitle}</div>}
            </div>
            <button className="icon-btn" onClick={onClose} aria-label={phone ? 'Back' : 'Close (Esc)'} title={phone ? 'Back' : 'Close (Esc)'}>
              <Icon name={phone ? 'arrow_back' : 'close'} />
            </button>
          </div>
          {header}
          <nav className="tabs" role="tablist">
            {tabs.map((t) => (
              <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>
            ))}
          </nav>
        </header>
        <div className="drawer-body">{children}</div>
        {footer && <div className="drawer-dock">{footer}</div>}
      </aside>
    </>
  )
}

const ACTIONS: { action: StatusAction; label: string; icon: string; from: string[]; kind: string }[] = [
  { action: 'acknowledge', label: 'Acknowledge', icon: 'visibility', from: ['open', 'escalated', 'reopened'], kind: '' },
  { action: 'claim_fixed', label: 'Mark fixed', icon: 'construction', from: ['open', 'acknowledged', 'escalated', 'reopened'], kind: 'btn-primary' },
  { action: 'dismiss', label: 'Dismiss as not a pothole', icon: 'do_not_disturb_on', from: ['unverified', 'open'], kind: 'btn-danger' },
]

export function IssueDrawer({ id, onClose, onChanged, onOpenReport, notify, onNext }: {
  id: string; onClose: () => void; onChanged: () => void; onOpenReport: (reportId: string) => void; notify: Notify
  onNext?: () => void
}) {
  const { user, demo } = useStaff()
  const [item, setItem] = useState<AuthorityIssue | null>(null)
  const [tab, setTab] = useState('Overview')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [dialog, ask] = useAsk()
  const phone = useMedia('(max-width: 599px)')

  const load = useCallback(() => {
    staff.issue(id).then(setItem).catch((e: Error) => notify(e.message, 'bad'))
  }, [id, notify, user?.id, user?.role]) // another account (e.g. Demo admin) may act: fetch again
  useEffect(load, [load])
  useLive(load)

  async function run(action: StatusAction, label: string, noteText = note) {
    setBusy(true)
    try {
      await staff.act(id, action, noteText.trim() || null)
      setNote('')
      notify(`${label}: done`)
      load()
      onChanged()
      notifyLocalChange()
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Action failed', 'bad')
    } finally {
      setBusy(false)
    }
  }

  const viewOnly = item ? (item as { can_act?: boolean }).can_act === false : false
  const available = item && !viewOnly ? ACTIONS.filter((a) => a.from.includes(item.status)) : []
  // Phone dock: the forward actions. Dismissing needs a written reason, so it stays in Overview.
  const docked = available.filter((a) => a.action !== 'dismiss')
  async function dockAction(a: (typeof ACTIONS)[number]) {
    if (a.action !== 'claim_fixed') return run(a.action, a.label)
    const text = await ask({
      title: 'Mark this pothole fixed?', icon: 'construction', input: 'text', confirm: 'Mark fixed',
      message: 'The deadline clock stops. It closes only when a new citizen photo shows the pothole is gone.',
      label: 'Note for the record (optional)', picks: ['Patched with cold mix', 'Patched with hot mix', 'Road resurfaced'], initial: note,
    })
    if (text !== null) run(a.action, a.label, text)
  }
  const photosTab = `Photos${item ? ` (${item.reports.length})` : ''}`

  return (
    <Drawer
      title={item ? `Pothole · ${wardLabel(item)}` : 'Loading…'}
      subtitle={item && <>{item.corporation ? `${item.corporation} City Corporation · ` : ''}opened {ago(item.opened_at)}</>}
      onClose={onClose}
      tabs={['Overview', photosTab, 'History']}
      footer={phone && item ? (
        <>
          <a className="btn dock-icon" href={directionsUrl(item.lat, item.lng)} target="_blank" rel="noreferrer" aria-label="Directions" title="Directions">
            <Icon name="directions" size={20} />
          </a>
          {docked.map((a) => (
            <button key={a.action} className={a.kind || 'btn-tonal'} disabled={busy} onClick={() => dockAction(a)}>
              <Icon name={a.icon} size={18} />{a.label}
            </button>
          ))}
        </>
      ) : undefined}
      tab={tab === 'Photos' ? photosTab : tab}
      setTab={(t) => setTab(t.startsWith('Photos') ? 'Photos' : t)}
      header={item && (
        <div className="drawer-pills">
          <StatusPill status={item.status} />
          <SeverityBadge severity={item.severity} />
          {item.overdue && <span className="pill pill-bad"><Icon name="timer_off" />Overdue</span>}
          {item.escalation_level > 0 && <span className="pill pill-orange"><Icon name="keyboard_double_arrow_up" />Level {item.escalation_level}</span>}
          <a className="small" href={`/issue/${item.id}`} target="_blank" rel="noreferrer" style={{ marginLeft: 'auto' }}>Public record ↗</a>
          {onNext && <button className="btn-sm" onClick={onNext}>Next pothole <Icon name="arrow_forward" size={16} /></button>}
        </div>
      )}
    >
      {item && viewOnly && (
        <div className="card callout warn small" role="status">
          <strong>View only.</strong> This pothole belongs to {item.authority_name ?? 'another office'}; you are signed in for {user?.authority_name ?? 'a different office'}.
          Its own ward office, an office above it, or an admin can act on it.
          {user?.is_demo && <div style={{ marginTop: 8 }}><button className="btn-sm" onClick={() => demo('admin')}><Icon name="admin_panel_settings" size={16} />Switch to Demo admin to act</button></div>}
        </div>
      )}
      {!item ? <div className="skeleton" style={{ height: 240 }} /> : tab === 'Overview' ? (
        <>
          {!viewOnly && (
          <section className="card stack">
            <h3 style={{ margin: 0 }}>Take action</h3>
            {available.length === 0 ? (
              <p className="small muted">No actions while the pothole is {item.status.replace(/_/g, ' ')}.
                {item.status === 'claimed_fixed' && ' It closes when a citizen photo confirms the repair.'}</p>
            ) : (
              <>
                <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2}
                          placeholder="Note for the record (required to dismiss), e.g. crew assigned, patched with cold mix" />
                <div className="row">
                  {available.filter((a) => !phone || a.action === 'dismiss').map((a) => (
                    <button key={a.action} className={a.kind} disabled={busy || (a.action === 'dismiss' && !note.trim())}
                            title={a.action === 'dismiss' && !note.trim() ? 'Write why in the note first' : undefined}
                            onClick={() => run(a.action, a.label)}>
                      <Icon name={a.icon} size={18} />{a.label}
                    </button>
                  ))}
                </div>
                <p className="tiny faint">Your action and note go into the history. The public record shows "responsible office", not your name.</p>
              </>
            )}
          </section>
          )}
          <section className="card facts">
            <div><span>Deadline</span><DeadlineBar opened={item.opened_at} due={item.due_at} overdue={item.overdue} status={item.status} /></div>
            <div><span>Responsible office</span><strong className="small">{item.authority_name ?? 'None assigned'}</strong></div>
            <div><span>Reports</span><strong>{item.report_count}</strong></div>
            <div><span>Opened</span><span className="small">{when(item.opened_at)}</span></div>
            <div><span>Location</span>
              <a className="small" href={`https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lng}#map=19/${item.lat}/${item.lng}`} target="_blank" rel="noreferrer">
                {item.lat.toFixed(5)}, {item.lng.toFixed(5)} ↗</a></div>
          </section>
          <section className="card">
            <h3>Reports</h3>
            <div className="stack" style={{ gap: 6 }}>
              {[...item.reports].reverse().map((r) => (
                <button key={r.id} className="btn-ghost" style={{ justifyContent: 'flex-start', flexWrap: 'wrap', borderRadius: 10, whiteSpace: 'normal' }} onClick={() => onOpenReport(r.id)}>
                  <StatePill state={r.state} />
                  <Meter value={r.trust_score} label="Trust" />
                  <span className="small muted">{r.capture_source} · …{r.device_hint}</span>
                  <span className="small faint" style={{ marginLeft: 'auto' }}>{ago(r.received_at)}</span>
                </button>
              ))}
            </div>
          </section>
        </>
      ) : tab === 'Photos' ? (
        [...item.reports].reverse().map((r) => (
          <section key={r.id} className="card">
            <div className="spread" style={{ marginBottom: 10 }}>
              <div className="row"><StatePill state={r.state} /><span className="small faint">{when(r.received_at)}</span></div>
              <button className="link-btn small" onClick={() => onOpenReport(r.id)}>Report details →</button>
            </div>
            <ReportPhotos report={r} notify={notify} onChanged={() => { load(); onChanged() }} />
          </section>
        ))
      ) : (
        <section className="card"><Timeline events={item.events} /></section>
      )}
      {dialog}
    </Drawer>
  )
}

function Check({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <div className="check-row">
      <Icon name={ok ? 'check_circle' : 'cancel'} fill className={ok ? 'good' : 'bad'} />
      <span>{children}</span>
    </div>
  )
}

function EvidenceTab({ id }: { id: string }) {
  const [ev, setEv] = useState<Evidence | null>(null)
  const [replay, setReplay] = useState<Replay | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [raw, setRaw] = useState(false)
  useEffect(() => {
    staff.evidence(id).then(setEv).catch((e: Error) => setError(e.message))
  }, [id])

  if (error) return <div className="card callout bad small">{error}</div>
  if (!ev) return <div className="skeleton" style={{ height: 200 }} />
  const e = (ev.evidence ?? {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const m = e.measure ?? {}
  return (
    <>
      <section className="card stack">
        <div className="spread">
          <h3 style={{ margin: 0 }}>MRV evidence record</h3>
          <span className={`pill ${ev.record_intact ? 'pill-good' : 'pill-bad'}`}>
            <Icon name={ev.record_intact ? 'verified' : 'warning'} fill />{ev.record_intact ? 'Seal intact' : 'Seal broken'}
          </span>
        </div>
        <div className="facts">
          <div><span>Record SHA-256</span><Hash value={e.record_sha256} n={16} /></div>
          <div><span>Model</span><span className="small">{m.model?.file ?? '—'} {m.model?.sha256 ? <Hash value={m.model.sha256} /> : <span className="faint">(hash not recorded)</span>}</span></div>
          <div><span>Rules version</span><span className="mono small">{e.decision?.rules_version ?? 'not versioned (older report)'}</span></div>
          <div><span>Ward data</span><span className="mono small">{e.report?.ward_data_version}</span></div>
          <div><span>Decision</span><StatePill state={e.decision?.state ?? 'received'} /></div>
          <div><span>Median confidence</span><span className="small">{pct(m.detections?.burst_score)}</span></div>
        </div>
        <div>
          <div className="section-title" style={{ marginBottom: 6 }}>Input frames</div>
          {(m.inputs ?? []).map((i: { frame: number; sha256: string; bytes: number }) => (
            <div key={i.frame} className="spread small"><span>Frame {i.frame + 1} · {(i.bytes / 1024).toFixed(0)} KB</span><Hash value={i.sha256} n={20} /></div>
          ))}
        </div>
        {(e.amendments ?? []).length > 0 && (
          <div>
            <div className="section-title" style={{ marginBottom: 6 }}>Amendments (chained)</div>
            <ul className="reasons small">
              {e.amendments.map((a: { kind: string; at: string; actor: string }, k: number) => (
                <li key={k}>{when(a.at)} · {a.kind.replace(/_/g, ' ')} · {a.actor}</li>
              ))}
            </ul>
          </div>
        )}
        {e.backfilled && <p className="tiny warn">This record was created after the fact for a report made before MRV records existed. Frame hashes are real; the model hash and rules were not recorded then.</p>}
      </section>

      <section className="card stack">
        <div className="spread">
          <div><h3 style={{ margin: 0 }}>Replay</h3><p className="small muted">Run the stored original frames through the model again and compare.</p></div>
          <button className="btn-primary" disabled={busy} onClick={async () => {
            setBusy(true)
            try { setReplay(await staff.replay(id)) } catch (err) { setError(err instanceof Error ? err.message : 'Replay failed') } finally { setBusy(false) }
          }}>{busy ? <span className="spinner" style={{ borderTopColor: '#fff' }} /> : <Icon name="replay" />} Replay</button>
        </div>
        {replay && (
          <div className="replay-result">
            <div className={`card callout ${replay.identical ? 'good' : (replay as { not_scored?: boolean }).not_scored ? 'info' : 'warn'}`}>
              <strong>{replay.identical ? 'Identical result: the decision is reproducible.'
                : (replay as { not_scored?: boolean }).not_scored ? 'Not scored by the model: nothing to replay.' : 'The result differs from the stored one.'}</strong>
              {replay.note && <p className="small">{replay.note}</p>}
            </div>
            <Check ok={replay.inputs_intact}>Stored photos match the hashes in the record</Check>
            <Check ok={replay.record_intact}>Evidence record seal intact</Check>
            {!(replay as { not_scored?: boolean }).not_scored && (
              <Check ok={replay.model_matches}>Same model file as when it was decided{!replay.model_matches && ' (or not recorded)'}</Check>
            )}
            {replay.frames.map((f) => (
              <Check key={f.frame} ok={f.same}>Frame {f.frame + 1}: {f.stored_boxes} → {f.replay_boxes} {f.replay_boxes === 1 ? 'box' : 'boxes'} · {f.ms} ms</Check>
            ))}
            <p className="small muted">Median confidence: stored {pct(replay.stored_burst_score)} → replay {pct(replay.replay_burst_score)}</p>
          </div>
        )}
      </section>

      <section className="card">
        <button className="btn-sm" onClick={() => setRaw((v) => !v)}><Icon name="data_object" size={16} />{raw ? 'Hide' : 'Show'} full record (JSON)</button>
        {raw && <pre className="evidence-json" style={{ marginTop: 10 }}>{JSON.stringify(ev.evidence, null, 2)}</pre>}
      </section>
    </>
  )
}

export function ReportDrawer({ id, onClose, onOpenIssue, onChanged, notify, initialTab = 'Photos' }: {
  id: string; onClose: () => void; onOpenIssue: (issueId: string) => void; onChanged?: () => void; notify: Notify; initialTab?: string
}) {
  const { user } = useStaff()
  const [dialog, ask] = useAsk()
  const [r, setR] = useState<ReportDetail | null>(null)
  const [tab, setTab] = useState(initialTab)
  const load = useCallback(() => {
    staff.report(id).then(setR).catch((e: Error) => notify(e.message, 'bad'))
  }, [id, notify])
  useEffect(() => {
    setR(null)
    load()
  }, [load])

  async function deleteReport() {
    const reason = await ask({
      title: 'Delete this whole report?', danger: true, input: 'text', label: 'Reason (shown on the public ledger)', minLength: 5,
      message: 'Its photos are removed permanently. The public ledger keeps a "deleted" note with this reason and the '
        + 'final evidence hash. If it is the only report of its pothole, the pothole is removed too.',
      picks: ['Duplicate test photo', 'Not a road photo', 'Contains personal information'],
      confirm: 'Delete report',
    })
    if (reason === null) return
    try {
      const res = await admin.deleteReport(id, reason.trim())
      forgetPhotos(id)
      notify(res.issue_deleted ? 'Report and its pothole deleted' : 'Report deleted')
      onChanged?.()
      onClose()
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Delete failed', 'bad')
    }
  }

  const repair = r?.repair_check as { outcome?: string; detail?: string } | null | undefined
  return (
    <Drawer
      title={r ? `Report · ${r.ward_name ?? 'outside GBA wards'}` : 'Loading…'}
      subtitle={r && <>{when(r.received_at)} · {r.capture_source === 'camera' ? 'live camera' : 'gallery upload'} · device …{r.device_hint}</>}
      onClose={onClose}
      tabs={['Photos', 'Analysis', 'MRV evidence']}
      tab={tab}
      setTab={setTab}
      header={r && (
        <div className="drawer-pills">
          <StatePill state={r.state} />
          <Meter value={r.trust_score} label="Trust" />
          <SeverityBadge severity={r.severity} />
          {r.issue_id && <button className="link-btn small" onClick={() => onOpenIssue(r.issue_id!)}>Open pothole ({r.issue_status?.replace(/_/g, ' ')}) →</button>}
          {user?.role === 'admin' && <button className="btn-sm btn-danger" style={{ marginLeft: 'auto' }} onClick={deleteReport}><Icon name="delete" size={16} />Delete</button>}
        </div>
      )}
    >
      {!r ? <div className="skeleton" style={{ height: 240 }} /> : tab === 'Photos' ? (
        <section className="card"><ReportPhotos report={r} notify={notify} onChanged={() => { load(); onChanged?.() }} /></section>
      ) : tab === 'Analysis' ? (
        <>
          {r.reject_reason && <section className="card callout bad"><h3>Not accepted</h3><p className="small">{r.reject_reason}</p></section>}
          {repair?.outcome && (
            <section className={`card callout ${repair.outcome === 'verified_fixed' ? 'good' : repair.outcome === 'reopened' ? 'bad' : 'warn'}`}>
              <h3>Repair check: {repair.outcome.replace(/_/g, ' ')}</h3><p className="small">{repair.detail}</p>
            </section>
          )}
          <section className="card">
            <h3>Photo checks</h3>
            {r.reasons.length === 0 ? <p className="small good">All anti-spoofing checks passed.</p> : <ul className="reasons">{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
          </section>
          <section className="card">
            <h3>Detection</h3>
            {r.severity_reasons.length ? <ul className="reasons">{r.severity_reasons.map((x) => <li key={x}>{x.replace(/\s*->\s*/g, ': ')}</li>)}</ul> : <p className="small faint">No detection result stored.</p>}
          </section>
          <section className="card facts">
            <div><span>Routed to</span><strong className="small">{r.authority_name ?? 'No office'}</strong></div>
            <div><span>Corporation</span><strong className="small">{r.corporation ?? '—'}</strong></div>
            <div><span>Location</span>
              <a className="small" href={`https://www.openstreetmap.org/?mlat=${r.lat}&mlon=${r.lng}#map=19/${r.lat}/${r.lng}`} target="_blank" rel="noreferrer">{r.lat.toFixed(5)}, {r.lng.toFixed(5)} ↗</a></div>
          </section>
        </>
      ) : <EvidenceTab id={r.id} />}
      {dialog}
    </Drawer>
  )
}
