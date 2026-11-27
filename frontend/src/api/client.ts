import type { components } from './schema'
import { citizenToken } from '../lib/firebase'

// Types are generated from the backend's OpenAPI schema (npm run gen:api).
type S = components['schemas']
export type ReportOut = S['ReportOut']
export type IssueDetail = S['IssueDetail']
export type WardOut = S['WardOut']
export type Stats = S['Stats']
export type IssueMRV = S['IssueMRV']
export type Ledger = S['Ledger']
export type LedgerRow = S['LedgerRow']
export type PublicRecord = S['PublicRecord']
export type Versions = S['Versions']
export type AuthorityIssue = S['AuthorityIssue']
export type IssueRow = S['AuthorityIssueRow']
export type ReportRow = S['ReportRow']
export type ReportDetail = S['ReportDetail']
export type Replay = S['Replay']
export type Evidence = S['Evidence']
export type AppealRow = S['AppealRow']
export type User = S['UserOut']
export type UserCreate = S['UserCreate']
export type UserUpdate = S['UserUpdate']
export type Office = S['AuthorityOut']
export type AuthConfig = S['AuthConfig']
export type SwitchState = S['SwitchState']
export type WardHit = S['WardHit']
export type StatusAction = 'acknowledge' | 'claim_fixed' | 'dismiss'

export type WardProps = { ward_no: number; name: string; name_kn: string | null; corporation: string; zone: string | null }
export type IssueProps = Omit<IssueDetail, 'lat' | 'lng' | 'events'>
export type IssueFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Point, IssueProps>

export type Health = {
  status: 'ok' | 'degraded'
  database: { ok: boolean; postgis?: string; error?: string; detail?: string }
  model: { loaded: boolean; mode?: string; file?: string; sha256?: string; error?: string; pothole_classes?: string[] }
  auth?: { firebase: boolean; demo_login: boolean }
  antispoof?: { enabled: boolean; screen_model: { loaded: boolean; file?: string; error?: string } }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let detail = `HTTP ${res.status}`
    try {
      const body = await res.json()
      if (body?.error?.message) detail = body.error.message // Open API v1 error format
      else if (body?.detail) {
        detail = typeof body.detail === 'string'
          ? body.detail
          : Array.isArray(body.detail) ? body.detail.map((d: { msg?: string }) => d.msg).join('; ') : JSON.stringify(body.detail)
      }
    } catch {
      /* keep the status text */
    }
    throw new Error(detail)
  }
  if (res.status === 204) return undefined as T
  return res.json() as Promise<T>
}

const get = <T>(url: string, headers?: Record<string, string>) => fetch(url, { headers }).then((r) => json<T>(r))
const send = <T>(url: string, body?: unknown, method = 'POST') =>
  fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).then((r) => json<T>(r))

/** Authorization header for a citizen signed in with Google (optional). */
async function citizenHeaders(): Promise<Record<string, string>> {
  const t = await citizenToken().catch(() => null)
  return t ? { Authorization: `Bearer ${t}` } : {}
}

// ---- Open API v1 (public data for builders; keys need Google sign-in) ----
export type V1Stats = {
  generated_at: string; reports: number; potholes: number; open: number; overdue: number; escalated: number
  verified_fixed: number; falsely_closed: number; fakes_blocked: number; held_for_confirmation: number
  median_days_to_verified_fix: number | null; training_labels: number; sealed_records: number
  appeals_overturned: number; appeals_upheld: number; by_corporation: { corporation: string; open: number; overdue: number }[]
}
export type V1Fairness = { corporation: string; potholes: number; open: number; overdue: number; verified_fixed: number; median_days_to_verified_fix: number | null }
export type V1Key = {
  id: number; name: string; prefix: string; daily_limit: number; created_at: string; last_used_at: string | null
  revoked: boolean; today: number; last_7_days: { day: string; requests: number }[]; key?: string; note?: string
}
const authed = async <T>(url: string, method = 'GET', body?: unknown) => {
  const headers: Record<string, string> = await citizenHeaders()
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  return fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }).then((r) => json<T>(r))
}
export const v1 = {
  stats: () => get<V1Stats>('/api/v1/stats'),
  fairness: () => get<V1Fairness[]>('/api/v1/stats/fairness'),
  keys: () => authed<V1Key[]>('/api/v1/keys'),
  createKey: (name: string) => authed<V1Key>('/api/v1/keys', 'POST', { name }),
  revokeKey: (id: number) => authed<V1Key>(`/api/v1/keys/${id}`, 'DELETE'),
}

// ---- Public / citizen ----
export const api = {
  health: () => get<Health>('/health'),
  stats: () => get<Stats>('/api/stats'),
  issues: () => get<IssueFeatureCollection>('/api/issues.geojson'),
  issue: (id: string) => get<IssueDetail>(`/api/issues/${id}`),
  issueMrv: (id: string) => get<IssueMRV>(`/api/issues/${id}/mrv`),
  ledger: (limit = 60) => get<Ledger>(`/api/ledger?limit=${limit}`),
  versions: () => get<Versions>('/api/mrv/versions'),
  antispoof: () => get<SwitchState>('/api/settings/antispoof'),
  wards: () => get<GeoJSON.FeatureCollection<GeoJSON.Geometry, WardProps>>('/api/wards.geojson'),
  wardSearch: (q: string) => get<WardHit[]>(`/api/wards/search?q=${encodeURIComponent(q)}`),
  wardAt: (lat: number, lng: number) =>
    fetch(`/api/wards/lookup?lat=${lat}&lng=${lng}`).then((r) => (r.status === 404 ? null : json<WardOut>(r))),
  createReport: async (form: FormData) =>
    fetch('/api/reports', { method: 'POST', body: form, headers: await citizenHeaders() }).then((r) => json<ReportOut>(r)),
  myReports: async (deviceId: string) =>
    get<ReportOut[]>(`/api/my/reports?device_id=${encodeURIComponent(deviceId)}`, await citizenHeaders()),
  appeal: async (reportId: string, deviceId: string, note: string) =>
    fetch(`/api/reports/${reportId}/appeal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await citizenHeaders()) },
      body: JSON.stringify({ device_id: deviceId, note }),
    }).then((r) => json<ReportOut>(r)),
}

// ---- Staff sign-in ----
export const auth = {
  config: () => get<AuthConfig>('/api/auth/config'),
  me: () => get<User | null>('/api/auth/me'),
  firebase: (idToken: string) => send<User>('/api/auth/firebase', { id_token: idToken }),
  demo: (role: 'admin' | 'officer') => send<User>('/api/auth/demo', { role }),
  logout: () => fetch('/api/auth/logout', { method: 'POST' }),
}

// ---- Staff (session cookie) ----
export const staff = {
  issues: () => get<IssueRow[]>('/api/authority/issues'),
  reports: (limit = 200) => get<ReportRow[]>(`/api/authority/reports?limit=${limit}`),
  report: (id: string) => get<ReportDetail>(`/api/authority/reports/${id}`),
  issue: (id: string) => get<AuthorityIssue>(`/api/authority/issues/${id}`),
  /** Blurred viewing copy (faces + plates); `original` is admin-only and logged. */
  photo: async (reportId: string, index: number, original = false): Promise<string> => {
    const r = await fetch(`/api/authority/reports/${reportId}/frames/${index}${original ? '?original=true' : ''}`)
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    return URL.createObjectURL(await r.blob())
  },
  act: (id: string, action: StatusAction, note: string | null) => send<IssueDetail>(`/api/issues/${id}/status`, { action, note }),
  evidence: (id: string) => get<Evidence>(`/api/authority/reports/${id}/evidence`),
  replay: (id: string) => send<Replay>(`/api/authority/reports/${id}/replay`),
  appeals: () => get<AppealRow[]>('/api/authority/appeals'),
  labels: () => get<S['LabelSummary']>('/api/authority/labels'),
  decide: (id: string, decision: 'overturn' | 'uphold', reason: string) =>
    send<AppealRow>(`/api/authority/reports/${id}/appeal`, { decision, reason }),
}

export const admin = {
  users: () => get<User[]>('/api/admin/users'),
  create: (body: UserCreate) => send<User>('/api/admin/users', body),
  update: (id: number, body: UserUpdate) => send<User>(`/api/admin/users/${id}`, body, 'PATCH'),
  linkFirebase: (id: number, password: string) => send<User>(`/api/admin/users/${id}/firebase`, { password }),
  sendReset: (id: number) => send<void>(`/api/admin/users/${id}/reset`),
  offices: (q: string) => get<Office[]>(`/api/admin/authorities?q=${encodeURIComponent(q)}`),
  setAntispoof: (enabled: boolean, reason: string) =>
    send<SwitchState>('/api/admin/settings/antispoof', { enabled, reason }, 'PUT'),
  escalate: () => send<{ overdue: number; moved_up: number; at_top: number }>('/api/admin/escalate'),
  deletePhoto: (reportId: string, index: number) =>
    send<{ remaining_photos: number }>(`/api/admin/reports/${reportId}/frames/${index}`, undefined, 'DELETE'),
  deleteReport: (reportId: string, reason: string) =>
    send<{ issue_deleted: boolean }>(`/api/admin/reports/${reportId}?reason=${encodeURIComponent(reason)}`, undefined, 'DELETE'),
}
