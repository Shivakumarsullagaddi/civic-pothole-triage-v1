export const STATUS_LABEL: Record<string, string> = {
  unverified: 'Unverified',
  open: 'Open',
  acknowledged: 'Acknowledged',
  escalated: 'Escalated',
  claimed_fixed: 'Claimed fixed',
  verified_fixed: 'Verified fixed',
  reopened: 'Reopened',
  dismissed: 'Dismissed',
}

export const STATUS_ICON: Record<string, string> = {
  unverified: 'help',
  open: 'error',
  acknowledged: 'visibility',
  escalated: 'keyboard_double_arrow_up',
  claimed_fixed: 'construction',
  verified_fixed: 'verified',
  reopened: 'replay',
  dismissed: 'do_not_disturb_on',
}

// Map pin colours (match the pill tints).
export const STATUS_COLORS: Record<string, string> = {
  unverified: '#94a3b8',
  open: '#dc2626',
  reopened: '#dc2626',
  escalated: '#c2410c',
  acknowledged: '#f59e0b',
  claimed_fixed: '#2563eb',
  verified_fixed: '#0f766e',
  dismissed: '#64748b',
}

export const SEVERITY_LABEL: Record<string, string> = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low' }

export function when(ts: string | null | undefined): string {
  if (!ts) return '—'
  return new Date(ts).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function day(ts: string | null | undefined): string {
  return ts ? new Date(ts).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
}

/** "due in 2 days" / "overdue by 5 h" */
export function dueText(due: string | null | undefined): string {
  if (!due) return 'No deadline'
  const hours = (new Date(due).getTime() - Date.now()) / 3_600_000
  const span = (h: number) => (Math.abs(h) >= 48 ? `${Math.round(Math.abs(h) / 24)} days` : `${Math.max(1, Math.round(Math.abs(h)))} h`)
  return hours >= 0 ? `Due in ${span(hours)}` : `Overdue by ${span(hours)}`
}

/** "just now", "5 min ago", "3 h ago", "2 days ago" */
export function ago(ts: string | null | undefined): string {
  if (!ts) return '—'
  const s = (Date.now() - new Date(ts).getTime()) / 1000
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400 * 2) return `${Math.round(s / 3600)} h ago`
  return `${Math.round(s / 86400)} days ago`
}

/** 0..1 share of the deadline window already used (1 = due or overdue). */
export function deadlineUsed(opened: string, due: string | null | undefined): number | null {
  if (!due) return null
  const a = new Date(opened).getTime(), b = new Date(due).getTime()
  if (b <= a) return 1
  return Math.min(1, Math.max(0, (Date.now() - a) / (b - a)))
}

export function pct(v: number | null | undefined): string {
  return v == null ? '—' : `${Math.round(v * 100)}%`
}

export function wardLabel(o: { ward_no?: number | null; ward_name?: string | null }): string {
  return o.ward_name ? `Ward ${o.ward_no} · ${o.ward_name}` : 'Outside GBA wards'
}
