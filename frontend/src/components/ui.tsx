import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { deadlineUsed, dueText, severityLabel, STATUS_COLORS, STATUS_ICON, statusLabel, when } from '../lib/format'
import { t, tk } from '../lib/i18n'
import { useLiveStatus } from '../lib/live'

/** Material Symbols icon. */
export function Icon({ name, fill = false, size, className = '' }: { name: string; fill?: boolean; size?: number; className?: string }) {
  return (
    <span className={`ms${fill ? ' fill' : ''} ${className}`} style={size ? { fontSize: size } : undefined} aria-hidden="true">
      {name}
    </span>
  )
}

const STATUS_TONE: Record<string, string> = {
  unverified: 'muted', open: 'bad', reopened: 'bad', escalated: 'orange', acknowledged: 'warn',
  claimed_fixed: 'info', verified_fixed: 'good', dismissed: 'muted',
}

/** Issue status: icon + text + tint (never colour alone). */
export function StatusPill({ status }: { status: string }) {
  return (
    <span className={`pill pill-${STATUS_TONE[status] ?? 'muted'}`}>
      <Icon name={STATUS_ICON[status] ?? 'circle'} fill />
      {statusLabel(status)}
    </span>
  )
}

const SEVERITY_BARS: Record<string, number> = { low: 1, medium: 2, high: 3, critical: 4 }

export function SeverityBadge({ severity }: { severity: string | null | undefined }) {
  if (!severity) return <span className="sev sev-none" title={t('Severity not scored (older report)')}>{t('Not scored')}</span>
  const n = SEVERITY_BARS[severity] ?? 0
  return (
    <span className={`sev sev-${severity}`} title={`${t('Severity')}: ${severityLabel(severity)}`}>
      <span className="sev-bars" aria-hidden="true">
        {[1, 2, 3, 4].map((i) => <i key={i} className={i <= n ? 'on' : ''} style={{ height: 4 + i * 3 }} />)}
      </span>
      {severityLabel(severity)}
    </span>
  )
}

export const STATE_INFO: Record<string, { label: string; tone: string; icon: string }> = {
  accepted: { label: tk('Accepted'), tone: 'good', icon: 'check_circle' },
  needs_review: { label: tk('Held'), tone: 'warn', icon: 'pause_circle' },
  rejected: { label: tk('Not accepted'), tone: 'bad', icon: 'block' },
  no_damage: { label: tk('No pothole seen'), tone: 'muted', icon: 'help' },
  received: { label: tk('Received'), tone: 'muted', icon: 'schedule' },
}

/** What the system decided about one report. */
export function StatePill({ state }: { state: string }) {
  const s = STATE_INFO[state] ?? { label: state, tone: 'muted', icon: 'circle' }
  return (
    <span className={`pill pill-${s.tone}`}>
      <Icon name={s.icon} fill />
      {t(s.label)}
    </span>
  )
}

/** A 0..1 score as a short bar with its percentage. */
export function Meter({ value, label }: { value: number | null | undefined; label?: string }) {
  if (value == null) return <span className="faint">—</span>
  const pct = Math.round(value * 100)
  const tone = value >= 0.7 ? 'good' : value >= 0.4 ? 'warn' : 'bad'
  return (
    <span className="meter" title={`${label ?? t('Score')} ${pct}%`}>
      <span className="meter-track"><span className={`meter-fill ${tone}`} style={{ width: `${pct}%` }} /></span>
      <span className="meter-num">{pct}%</span>
    </span>
  )
}

const CLOCK_STOPPED: Record<string, string> = {
  claimed_fixed: tk('Clock stopped: fix claimed'),
  verified_fixed: tk('Closed: repair verified'),
  dismissed: tk('Closed: dismissed'),
  unverified: tk('Starts once confirmed'),
}

/** Deadline text + bar. The clock runs only while a pothole is open, acknowledged, escalated or reopened. */
export function DeadlineBar({ opened, due, overdue, status }: { opened: string; due: string | null | undefined; overdue: boolean; status?: string }) {
  if (status && CLOCK_STOPPED[status]) {
    return <span className="deadline"><span className={`deadline-text${status === 'verified_fixed' ? ' good' : ''}`}>{t(CLOCK_STOPPED[status])}</span></span>
  }
  const used = deadlineUsed(opened, due)
  const tone = overdue ? 'bad' : used != null && used > 0.75 ? 'warn' : 'good'
  return (
    <span className="deadline" title={due ? `${t('Deadline')} ${when(due)}` : t('No deadline yet')}>
      <span className={`deadline-text ${overdue ? 'bad' : tone === 'warn' ? 'warn' : ''}`}>{dueText(due)}</span>
      {used != null && (
        <span className="meter-track"><span className={`meter-fill ${tone}`} style={{ width: `${Math.max(4, used * 100)}%` }} /></span>
      )}
    </span>
  )
}

export type TimelineEvent = { type: string; to_status?: string | null; note?: string | null; at: string; actor?: string }

const EVENT_LABEL: Record<string, string> = {
  created: tk('Reported and routed'),
  report_added: tk('Another report'),
  appeal_accepted: tk('Appeal accepted by staff'),
  status_changed: tk('Status changed'),
  escalated: tk('Escalated'),
  routed: tk('Routed'),
}

/** Public screens show report ids as #1a2b3c4d instead of the full 36-character id. */
const shortIds = (s: string) => s.replace(/\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, '#$1')

export function Timeline({ events, showActor = true }: { events: TimelineEvent[]; showActor?: boolean }) {
  if (!events.length) return <p className="faint small">{t('No history yet.')}</p>
  return (
    <ol className="timeline">
      {[...events].reverse().map((e, i) => (
        <li key={i}>
          <span className="tl-dot" style={e.to_status ? { background: STATUS_COLORS[e.to_status] } : undefined} />
          <div>
            <div className="tl-head">
              <strong>{EVENT_LABEL[e.type] ? t(EVENT_LABEL[e.type]) : e.type}</strong>
              {e.to_status && <StatusPill status={e.to_status} />}
              <span className="tl-time">{when(e.at)}</span>
            </div>
            {e.note && <div className="tl-note">{showActor ? e.note : shortIds(e.note)}</div>}
            {showActor && e.actor && e.actor !== 'system' && <div className="tiny faint">{t('by {actor}', { actor: e.actor })}</div>}
          </div>
        </li>
      ))}
    </ol>
  )
}

/** "Live" when the update stream is connected. */
export function LiveChip({ hideUntilLive = false }: { hideUntilLive?: boolean }) {
  const on = useLiveStatus()
  if (hideUntilLive && !on) return null
  return (
    <span className={`live${on ? ' on' : ''}`} title={on ? t('Updates appear automatically') : t('Reconnecting to live updates')}>
      <span className="live-dot" />
      {on ? t('Live') : t('Connecting')}
    </span>
  )
}

/** A shortened hash with the full value on hover and click-to-copy. */
export function Hash({ value, n = 12 }: { value: string | null | undefined; n?: number }) {
  const [copied, setCopied] = useState(false)
  if (!value) return <span className="faint">—</span>
  return (
    <button
      type="button"
      className="link-btn hash"
      title={`${value}\n(click to copy)`}
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }).catch(() => {})
      }}
    >
      {copied ? t('copied ✓') : `${value.slice(0, n)}…`}
    </button>
  )
}

export function Empty({ icon = 'inbox', title, children }: { icon?: string; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon name={icon} />
      <strong>{title}</strong>
      {children && <div className="small">{children}</div>}
    </div>
  )
}

export type ToastMsg = { msg: string; tone: 'good' | 'bad'; key: number } | null

/** Small toast helper: const [toast, notify] = useToast(); ... <Toast toast={toast} /> */
export function useToast(): [ToastMsg, (msg: string, tone?: 'good' | 'bad') => void] {
  const [toast, setToast] = useState<ToastMsg>(null)
  const notify = useCallback((msg: string, tone: 'good' | 'bad' = 'good') => setToast({ msg, tone, key: Date.now() }), [])
  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3800)
    return () => clearTimeout(timer)
  }, [toast])
  return [toast, notify]
}

export function Toast({ toast }: { toast: ToastMsg }) {
  if (!toast) return null
  return (
    <div key={toast.key} className={`toast ${toast.tone}`} role="status">
      <Icon name={toast.tone === 'good' ? 'check_circle' : 'error'} fill />
      {toast.msg}
    </div>
  )
}

export type MrvState = 'done' | 'active' | 'bad' | 'todo'

/** Measure -> Report -> Verify, each with a state and one line of plain text. */
export function MrvChain({ measure, report, verify }: {
  measure: [MrvState, string]
  report: [MrvState, string]
  verify: [MrvState, string]
}) {
  const steps: [string, string, [MrvState, string]][] = [
    [t('Measure'), 'straighten', measure],
    [t('Report'), 'campaign', report],
    [t('Verify'), 'verified_user', verify],
  ]
  return (
    <div className="mrv-chain" aria-label="Measure, Report, Verify">
      {steps.map(([title, icon, [state, text]]) => (
        <div key={title} className={`mrv-step ${state}`}>
          <span className="mrv-head">
            <Icon name={state === 'done' ? 'check_circle' : state === 'bad' ? 'cancel' : icon} fill={state === 'done'} size={18} />
            {title}
          </span>
          <span className="mrv-text">{text}</span>
        </div>
      ))}
    </div>
  )
}
