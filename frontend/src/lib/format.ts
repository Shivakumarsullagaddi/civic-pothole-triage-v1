import { locale, t, tk } from './i18n'

export const STATUS_LABEL: Record<string, string> = {
  unverified: tk('Unverified'),
  open: tk('Open'),
  acknowledged: tk('Acknowledged'),
  escalated: tk('Escalated'),
  claimed_fixed: tk('Claimed fixed'),
  verified_fixed: tk('Verified fixed'),
  reopened: tk('Reopened'),
  dismissed: tk('Dismissed'),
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

export const SEVERITY_LABEL: Record<string, string> = { critical: tk('Critical'), high: tk('High'), medium: tk('Medium'), low: tk('Low') }

/** Translated label from one of the maps above (the English value is the translation key). */
export const statusLabel = (s: string): string => t(STATUS_LABEL[s] ?? s)
export const severityLabel = (s: string): string => t(SEVERITY_LABEL[s] ?? s)

export function when(ts: string | null | undefined): string {
  if (!ts) return '—'
  return new Date(ts).toLocaleString(locale(), { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function day(ts: string | null | undefined): string {
  return ts ? new Date(ts).toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—'
}

/** "due in 2 days" / "overdue by 5 h" */
export function dueText(due: string | null | undefined): string {
  if (!due) return t('No deadline')
  const hours = (new Date(due).getTime() - Date.now()) / 3_600_000
  const span = (h: number) => (Math.abs(h) >= 48 ? t('{n} days', { n: Math.round(Math.abs(h) / 24) }) : t('{n} h', { n: Math.max(1, Math.round(Math.abs(h))) }))
  return hours >= 0 ? t('Due in {span}', { span: span(hours) }) : t('Overdue by {span}', { span: span(hours) })
}

/** "just now", "5 min ago", "3 h ago", "2 days ago" */
export function ago(ts: string | null | undefined): string {
  if (!ts) return '—'
  const s = (Date.now() - new Date(ts).getTime()) / 1000
  if (s < 60) return t('just now')
  if (s < 3600) return t('{n} min ago', { n: Math.round(s / 60) })
  if (s < 86400 * 2) return t('{n} h ago', { n: Math.round(s / 3600) })
  return t('{n} days ago', { n: Math.round(s / 86400) })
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
  return o.ward_name ? `${t('Ward {n}', { n: o.ward_no ?? '' })} · ${o.ward_name}` : t('Outside GBA wards')
}
